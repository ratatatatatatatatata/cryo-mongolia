/* Local PostgreSQL/WASM regression. Uses synthetic schema and real shipped
 * functions/triggers. Install @electric-sql/pglite into an isolated directory
 * and set CRYO_PGLITE_MODULE to the module path; never connects to production. */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const { PGlite } = await import(process.env.CRYO_PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const migration = async name => readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8');
const older = await migration('20261014080215_custom_packages_and_booking_sales.sql');
const provider = await migration('20261020120223_booking_service_provider.sql');
const fragment=(s,start,end)=>s.slice(s.indexOf(start),s.indexOf(end,s.indexOf(start)));
const run=sql=>db.exec(sql);
const read=async sql=>(await db.query(sql)).rows;
const bad=async(sql,match)=>assert.rejects(()=>run(sql),match);
try{
await run(`
create schema auth; create schema private;
create role anon; create role authenticated;
create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000007'::uuid$$;
create function public.is_admin() returns boolean language sql as $$select true$$;
create function public.is_cryo_employee() returns boolean language sql as $$select true$$;
create function private.require_cryo_staff(bigint) returns void language sql as $$select$$;
create function private.normalize_mn_phone(text) returns text language sql as $$select regexp_replace($1,'[^0-9]','','g')$$;
create table public.staff(id bigint primary key,active boolean);
create table public.customers(id bigint primary key,phone text,full_name text);
create table public.services(id bigint primary key,name text);
create table public.customer_package_contracts(id bigint primary key,customer_id bigint,package_label text,status text,expires_on date,purchased_on date,total_units int,service_units jsonb);
create table public.bookings(id bigint primary key,booked_date date,status text,booking_kind text,package_contract_id bigint,service_id bigint,starts_at timestamptz,booking_group text,team_id bigint,phone text,customer_name text,performed_by bigint,performed_at timestamptz,payment_status text,staff_id bigint,package text);
create table public.sales(id bigint generated always as identity primary key,booking_id bigint);
create table public.package_redemptions(id bigint generated always as identity primary key,contract_id bigint references public.customer_package_contracts(id),used_on date,units int,service_id bigint,service_label text,staff_id bigint,created_by uuid);
insert into staff values(1,true),(2,true);
insert into customers values(1,'99112233','QA owner'),(2,'88112233','QA other');
insert into services values(1,'CryoCabin'),(2,'OxyPro');
insert into customer_package_contracts values
(100,1,'Discovery','active',null,null,3,'[{"service_id":1,"units":2},{"service_id":2,"units":1}]'),
(200,1,'Test limited','active',null,null,1,'[{"service_id":1,"units":1},{"service_id":2,"units":1}]'),
(300,1,'Manual','active',null,null,2,'[{"service_id":1,"units":2}]');
insert into bookings(id,booked_date,status,booking_kind,package_contract_id,service_id,starts_at,booking_group,phone,customer_name,payment_status)
select id,(now() at time zone 'Asia/Ulaanbaatar')::date,st,kind,cid,svc,now(),grp,phone,name,'pending'
from (values
(10,'done','package',100,1,'historical','99112233','QA owner'),
(11,'confirmed','package',100,1,'group','99112233','QA owner'),
(12,'confirmed','package',100,2,'group','99112233','QA owner'),
(13,'confirmed','package',100,2,'exceeded','99112233','QA owner'),
(14,'confirmed','standard',null,1,'ordinary','99112233','QA owner'),
(15,'confirmed','package',null,1,'unresolved','99112233','QA owner'),
(16,'confirmed','package',100,1,'wrong','88112233','QA other'),
(17,'confirmed','package',200,1,'limited','99112233','QA owner'),
(18,'confirmed','package',200,2,'limited','99112233','QA owner'),
(19,'confirmed','package',300,1,'manual','99112233','QA owner')
)v(id,st,kind,cid,svc,grp,phone,name);
`);
await run(fragment(older,'create or replace function private.set_booking_status','create or replace function private.sell_customer_package'));
await run(fragment(provider,'create function private.record_booking_provider','revoke all on function private.record_booking_provider'));
await run(older.slice(older.indexOf('create or replace function private.check_package_service_units')));
await run(await migration('20261207164500_cryo_today_visit_completion.sql'));
await run(await migration('20261228131500_guard_package_completion.sql'));
// No backfill or historical alteration on migration.
assert.equal((await read('select count(*)::int n from package_redemptions'))[0].n,0);
assert.equal((await read('select status from bookings where id=10'))[0].status,'done');
// Legacy status, provider, direct set and direct insert cannot bypass ledger.
await bad("select public.set_booking_status(11,'done',1)",/Өнөөдрийн үйлчилгээ дуусгах/);
await bad("select private.record_booking_provider(11,1)",/Өнөөдрийн үйлчилгээ дуусгах/);
await bad("update bookings set status='done' where id=11",/Өнөөдрийн үйлчилгээ дуусгах/);
await bad("insert into bookings(id,status,booking_kind) values(20,'done','package')",/Өнөөдрийн үйлчилгээ дуусгах/);
// Normal bookings not blocked or charged package rights.
await run("select public.set_booking_status(14,'done',1)");
assert.equal((await read('select status from bookings where id=14'))[0].status,'done');
assert.equal((await read('select count(*)::int n from package_redemptions'))[0].n,0);
// Group completion deducts one per specific service, retry safe and no sale.
await run("select public.complete_cryo_visit(array[11,12]::bigint[],1,1)");
assert.deepEqual((await read('select service_id::int service,units,completed_booking_id::int booking from package_redemptions order by completed_booking_id')),[{service:1,units:1,booking:11},{service:2,units:1,booking:12}]);
await run("select public.complete_cryo_visit(array[11,12]::bigint[],1,1)");
assert.equal((await read('select count(*)::int n from package_redemptions'))[0].n,2);
await bad("select public.complete_cryo_visit(array[13]::bigint[],1,1)",/эрх хүрэлцэхгүй/);
assert.equal((await read('select status from bookings where id=13'))[0].status,'confirmed');
// Unlinked valid owner can use selected contract; wrong identity cannot.
await bad("select public.complete_cryo_visit(array[15]::bigint[],1,1)",/Баталгаатай багцтай холбоогүй/);
await bad("select public.complete_cryo_visit(array[16]::bigint[],1,1)",/нэр, утас/);
await run("select public.complete_cryo_visit(array[15]::bigint[],1,1,100)");
assert.equal((await read('select package_contract_id::int c from bookings where id=15'))[0].c,100);
// All-or-nothing for grouped visits with insufficient total.
await bad("select public.complete_cryo_visit(array[17,18]::bigint[],1,1)",/нийт үлдэгдэл хүрэхгүй/);
assert.equal((await read("select count(*)::int n from package_redemptions where contract_id=200"))[0].n,0);
assert.equal((await read("select count(*)::int n from bookings where id in (17,18) and status='confirmed'"))[0].n,2);
// Manual and auto cannot double consume same-day same-device.
await run("insert into package_redemptions(contract_id,used_on,units,service_id) values(300,(now() at time zone 'Asia/Ulaanbaatar')::date,1,1)");
await bad("select public.complete_cryo_visit(array[19]::bigint[],1,1)",/Давхар хасахгүйн тулд/);
await bad("insert into package_redemptions(contract_id,used_on,units,service_id) values(100,(now() at time zone 'Asia/Ulaanbaatar')::date,1,1)",/эрх хүрэлцэхгүй|Дахин үйлчлүүлсэн/);
assert.equal((await read('select count(*)::int n from sales'))[0].n,0);
console.log('PASS: synthetic PostgreSQL: historical preservation, legacy status/provider/direct bypasses, normal booking, atomic grouped device deductions, idempotent retry, exhausted balance, unlinked/identity checks, grouped rollback, manual duplicate prevention, no sales writes');
}finally{await db.close();}
