// Run using @electric-sql/pglite 0.6.4 in an isolated test environment.
// Minimal schema mirrors the production fields used by the actual SQL migration.
// No network, credentials, or real customer records.
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const db = new PGlite();
const fixture = `
create role anon; create role authenticated;
create schema auth; create schema private;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.staff(id bigint primary key,name text,active boolean);
create table public.customers(id bigint primary key,full_name text,phone text);
create table public.packages(id bigint primary key,name text,price bigint,active boolean,archived_at timestamptz,service_units jsonb);
create table public.customer_package_contracts(id bigint generated always as identity primary key,customer_id bigint references public.customers(id),customer_label text,package_id bigint references public.packages(id),package_label text,purchased_on date,total_units integer,status text,source_key text unique,service_units jsonb,created_by uuid,agreed_price bigint,opening_paid bigint default 0,notes text);
create table public.sales(id bigint generated always as identity primary key,sale_date date,customer_id bigint,customer_name text,phone text,services text,staff_id bigint,therapist text,golomt bigint default 0,khan bigint default 0,cash bigint default 0,invoice bigint default 0,barter bigint default 0,refund bigint default 0,internal_amount bigint default 0,gift_card bigint default 0,total bigint generated always as(golomt+khan+cash+invoice+barter-refund) stored,source text,source_key text unique,created_by uuid,note text,package_contract_id bigint references public.customer_package_contracts(id),quoted_price bigint,archived_at timestamptz);
create table public.gift_cards(id bigint primary key,code text,recipient_name text,recipient_phone text,amount bigint,payment_method text,archived_at timestamptz);
create table public.gift_card_uses(id bigint generated always as identity primary key,card_id bigint references public.gift_cards(id),used_on date,amount bigint check(amount>0),service text,note text,staff_id bigint,request_id uuid unique,created_by uuid,extra_amount bigint default 0,extra_method text,sale_id bigint references public.sales(id));
create table public.package_account_events(id bigint generated always as identity primary key,request_id uuid unique,contract_id bigint references public.customer_package_contracts(id),action text,detail jsonb,created_by uuid);
-- Minimal authorization fixture; deploy uses actual private.require_cryo_staff.
create function private.require_cryo_staff(emp bigint) returns void language plpgsql as $$begin
 if auth.uid() is distinct from '00000000-0000-0000-0000-000000000001'::uuid or emp is distinct from 7 then raise exception 'staff required' using errcode='42501'; end if; end$$;
grant usage on schema private,auth to authenticated;
insert into staff values(7,'QA',true);
insert into customers values(1,'QA Recipient','99112233'),(2,'Other','88112233');
insert into packages values(10,'DISCOVER CRYO',483750,true,null,'[{"service_id":1,"units":1},{"service_id":2,"units":1}]'),(11,'Lower',100000,true,null,'[{"service_id":1,"units":2}]'),(12,'Inactive',50000,false,null,'[{"service_id":1,"units":1}]'),(13,'No units',50000,true,null,'[]');
insert into gift_cards values(1,'QA-1','QA Recipient','99112233',300000,'cash',null),(2,'QA-2','QA Recipient','99112233',600000,'promo',null),(3,'QA-3','QA Recipient','99112233',300000,'cash',now()),(4,'QA-4','QA Recipient',null,100000,'cash',null);
`;
try{
 await db.exec(fixture);
 await db.exec(await readFile(new URL('../supabase/migrations/20261228211400_gift_card_package_upgrade.sql',import.meta.url),'utf8'));
 await db.exec("select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);set role authenticated;");
 const request=(extra={})=>({request_id:crypto.randomUUID(),staff_id:7,card_id:1,customer_id:1,package_id:10,expected_price:483750,expected_credit:300000,expected_extra:183750,extra_method:'golomt',...extra});
 const call=async p=>(await db.query('select public.upgrade_gift_card_package($1::jsonb) as r',[JSON.stringify(p)])).rows[0].r;
 const reject=(p,re)=>assert.rejects(call(p),re);
 await reject(request({customer_id:2}),/утас зөрж/);
 await reject(request({expected_price:480000}),/өөрчлөгдлөө/);
 await reject(request({extra_method:null}),/хэлбэр/);
 await reject(request({card_id:3}),/Идэвхтэй/);
 await reject(request({package_id:12}),/идэвхтэй/);
 await reject(request({package_id:13}),/Оролтын тоо/);
 await reject(request({staff_id:8}),/staff required/);
 const p=request(); const r=await call(p);
 assert.equal(Number(r.credit),300000);assert.equal(Number(r.extra),183750);assert.equal(Number(r.balance),0);
 assert.equal(Number(r.sale.total),183750);assert.equal(Number(r.sale.gift_card),300000);
 assert.equal(Number(r.contract.opening_paid)+Number(r.sale.total),483750);assert.equal(r.contract.status,'active');assert.equal(Number(r.contract.total_units),2);
 assert.deepEqual(await call(p),r);
 await reject(request({request_id:p.request_id,customer_id:2}),/өөр үйлдэл/);
 await reject(request(),/үлдэгдэл дууссан/);
 const covered=await call(request({card_id:2,expected_credit:483750,expected_extra:0,extra_method:null}));
 assert.equal(Number(covered.sale.total),0);assert.equal(Number(covered.balance),116250);
 const partial=await call(request({card_id:4,package_id:11,expected_price:100000,expected_credit:100000,expected_extra:0,extra_method:null}));
 assert.equal(Number(partial.sale.total),0);
 await db.exec('reset role;');
 assert.equal((await db.query('select count(*)::int n from customer_package_contracts')).rows[0].n,3);
 assert.equal((await db.query('select sum(total)::int n from sales')).rows[0].n,183750);
 assert.equal((await db.query('select sum(amount)::int n from gift_card_uses')).rows[0].n,883750);
 await assert.rejects(db.query('delete from gift_card_uses where id=$1',[r.use.id]),/тусад нь буцаах/);
 await assert.rejects(db.query('update sales set archived_at=now() where id=$1',[r.sale.id]),/тусад нь өөрчлөх/);
 console.log('PASS: atomic gift conversion, credit/difference, zero cash covered card, unused remainder, recipient, negative cases, idempotency, linked reversal guards.');
}finally{await db.close();}
