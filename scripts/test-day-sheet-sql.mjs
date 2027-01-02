/* Applies setup.sql and every migration to an in-memory PostgreSQL and checks
 * «Өдрийн бүртгэл» as the shared staff login, row level security included.
 * Invented data only; never connects to a hosted project.
 *   CRYO_PGLITE_MODULE=/path/to/@electric-sql/pglite node scripts/test-day-sheet-sql.mjs */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.CRYO_PGLITE_MODULE || '@electric-sql/pglite';
const pick = async name => (await import(path.isAbsolute(base) ? path.join(base, 'dist', name ? `contrib/${name}.js` : 'index.js') : name ? `${base}/contrib/${name}` : base))[name || 'PGlite'];
const db = new (await pick())({ extensions: { btree_gist: await pick('btree_gist'), pgcrypto: await pick('pgcrypto') } });
await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create role supabase_admin;
create schema auth; create schema extensions; create schema cron; create publication supabase_realtime;
create table auth.users(id uuid primary key default gen_random_uuid(),email text,raw_user_meta_data jsonb default '{}',raw_app_meta_data jsonb default '{}',email_confirmed_at timestamptz,created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table cron.job(jobid bigint generated always as identity,jobname text,schedule text,command text);
create function cron.schedule(a text,b text,c text) returns bigint language sql as $$insert into cron.job(jobname,schedule,command) values(a,b,c) returning jobid$$;
create function cron.unschedule(a bigint) returns boolean language sql as $$delete from cron.job where jobid=a; select true$$;
create function cron.alter_job(job_id bigint,schedule text default null,command text default null,database text default null,username text default null,active boolean default null) returns void language sql as $$select$$;
grant usage on schema public,auth to anon,authenticated,service_role;
alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
alter default privileges in schema public grant all on functions to anon,authenticated,service_role;`);
const dir = path.join(root, 'supabase/migrations');
for (const file of [path.join(root, 'supabase/setup.sql'), ...fs.readdirSync(dir).sort().map(name => path.join(dir, name))]) {
  await db.exec(fs.readFileSync(file, 'utf8').replace(/create extension if not exists (pg_cron|supabase_vault|pg_net)[^;]*;/gi, ''))
    .catch(error => { throw new Error(path.basename(file) + ': ' + error.message); });
}
const q = async (sql, args) => (await db.query(sql, args)).rows;
const UID = '00000000-0000-0000-0000-0000000000a1', OTHER = '00000000-0000-0000-0000-0000000000b2';
await q(`insert into auth.users(id,email) values($1,'cryomongolia@gmail.com'),($2,'guest@example.test')`, [UID, OTHER]);
await db.exec(`insert into public.profiles(id,email,role) values('${UID}','cryomongolia@gmail.com','staff'),('${OTHER}','guest@example.test','customer') on conflict(id) do update set role=excluded.role;
 insert into public.staff(name,active) values('Туршилт А',true),('Туршилт Б',true),('Гарсан',false);`);
const staff = Object.fromEntries((await q('select id,name from public.staff')).map(r => [r.name, Number(r.id)]));
const svc = Object.fromEntries((await q('select id,slug,price from public.services')).map(r => [r.slug, { id: Number(r.id), price: Number(r.price) }]));
const as = async (uid, sql, args) => { await db.exec(`select set_config('request.jwt.claim.sub','${uid}',false); set role authenticated;`); try { return await q(sql, args); } finally { await db.exec('reset role'); } };
const today = (await q(`select ((now() at time zone 'Asia/Ulaanbaatar')::date)::text d`))[0].d;
let n = 0;
const book = async (slug, hour, name = 'Туршилт Хүн', phone = '99000001', day = today, extra = {}) => Number((await as(UID,
  `insert into public.bookings(ref,customer_name,phone,service_id,starts_at,status,booking_kind,staff_id,amount,deposit) values($1,$2,$3,$4,$5,'confirmed',$6,$7,0,0) returning id`,
  ['T' + ++n, name, phone, svc[slug].id, `${day}T${String(hour).padStart(2, '0')}:00:00+08:00`, extra.kind || 'standard', staff['Туршилт А']]))[0].id);
const pay = async (lines, sale, uid = UID) => (await as(uid, 'select public.pay_visit($1::jsonb,$2::jsonb) r', [JSON.stringify(lines), JSON.stringify(sale)]))[0].r;
const bad = (promise, match) => assert.rejects(promise, match);

// The reason for this change: the old checkout refuses a discounted total.
const oxy = await book('oxypro', 10), led = await book('ledpro', 10);
const half = Math.round(svc.oxypro.price / 2), due = half + svc.ledpro.price;
await bad(as(UID, 'select public.pay_bookings($1::bigint[],$2::jsonb)', [[oxy, led], JSON.stringify({ staff_id: staff['Туршилт А'], khan: due })]), /Нийт төлбөр/);

// Discount + split payment: money adds up, visit is done, list price kept.
await bad(pay([{ booking_id: oxy, off: 50 }, { booking_id: led }], { staff_id: staff['Туршилт А'], khan: due - 1 }), /Нийт төлбөр/);
const done = await pay([{ booking_id: oxy, off: 50 }, { booking_id: led }], { staff_id: staff['Туршилт А'], khan: 100000, cash: due - 100000, note: 'Лхагва' });
assert.equal(done.already_paid, false);
assert.equal(done.sales.reduce((t, s) => t + s.total, 0), due);
assert.equal(done.sales.reduce((t, s) => t + s.khan, 0), 100000);
assert.equal(done.sales.reduce((t, s) => t + s.quoted_price, 0), svc.oxypro.price + svc.ledpro.price);
assert.match(done.sales.find(s => s.booking_id === oxy).services, /−50%$/);
assert.ok(done.bookings.every(b => b.status === 'done' && b.payment_status === 'paid' && b.performed_by === staff['Туршилт А']));
// Saving twice never charges twice.
assert.equal((await pay([{ booking_id: oxy, off: 50 }, { booking_id: led }], { staff_id: staff['Туршилт А'], khan: due })).already_paid, true);
assert.equal(Number((await q('select count(*) c from public.sales where booking_id=any($1::bigint[])', [[oxy, led]]))[0].c), 2);

// The person who gave the service is the one credited.
const massage = await book('massage', 11);
const worker = await pay([{ booking_id: massage, off: 20 }], { staff_id: staff['Туршилт Б'], golomt: svc.massage.price * 0.8 });
assert.equal(worker.sales[0].therapist, 'Туршилт Б');
assert.equal(worker.sales[0].therapist_amount, svc.massage.price * 0.8);

// An agreed price instead of a percent, never above the list price.
const agreed = await book('normatec', 13);
await bad(pay([{ booking_id: agreed, due: svc.normatec.price + 1 }], { staff_id: staff['Туршилт Б'], khan: svc.normatec.price + 1 }), /үндсэн үнээс их/);
const deal = await pay([{ booking_id: agreed, due: 30000 }], { staff_id: staff['Туршилт Б'], barter: 30000 });
assert.equal(deal.sales[0].barter, 30000);
assert.match(deal.sales[0].services, /=30000₮$/);

// Guards.
const cabin = await book('cryocabin', 12), stranger = await book('xcryo', 12, 'Өөр Хүн', '99000002');
const full = { staff_id: staff['Туршилт А'], cash: svc.cryocabin.price };
await bad(pay([{ booking_id: cabin }, { booking_id: stranger }], { staff_id: staff['Туршилт А'], cash: svc.cryocabin.price + svc.xcryo.price }), /Нэг үйлчлүүлэгчийн/);
await bad(pay([{ booking_id: cabin, off: 95 }], full), /0–90/);
await bad(pay([{ booking_id: cabin, off: -5 }], full), /0–90/);
await bad(pay([{ booking_id: cabin }, { booking_id: cabin }], full), /давхардсан/);
await bad(pay([{ booking_id: cabin }], { ...full, staff_id: staff['Гарсан'] }), /Ажилтны нэрээ/);
await bad(pay([{ booking_id: cabin }], full, OTHER), /Ажилтны эрх/);
await bad(pay([{ booking_id: cabin, off: 10 }], { staff_id: staff['Туршилт А'], internal_amount: 1 }), /хөнгөлөлт/);
const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
await bad(pay([{ booking_id: await book('cryocabin', 12, 'Туршилт Хүн', '99000001', tomorrow) }], full), /зөвхөн өнөөдрийн/);
await bad(pay([{ booking_id: await book('zerobody', 12, 'Туршилт Хүн', '99000001', today, { kind: 'package' }) }], full), /багцын/);
assert.equal((await q('select payment_status from public.bookings where id=$1', [cabin]))[0].payment_status, 'pending');

// A walk-in row: the shared staff login can already write it without any change.
const row = { sale_date: today, customer_name: 'Утасгүй Хүн', services: 'OxyPro ×1 −50%', staff_id: staff['Туршилт Б'], therapist: 'Туршилт Б', khan: 64500, oxy_pro: 1, quoted_price: 129000, source: 'manual', source_key: 'day:test-1' };
const insert = (r, uid = UID) => { const keys = Object.keys(r); return as(uid, `insert into public.sales(${keys}) values(${keys.map((_, i) => '$' + (i + 1))}) returning id,total`, Object.values(r)); };
const [saved] = await insert(row);
assert.equal(Number(saved.total), 64500);
await bad(insert(row), /duplicate key/);
await bad(insert({ ...row, source_key: 'day:test-2' }, OTHER), /row-level security/);
await as(UID, 'update public.sales set khan=0,golomt=64500 where id=$1', [saved.id]);
assert.equal(Number((await q('select golomt from public.sales where id=$1', [saved.id]))[0].golomt), 64500);
await bad(as(UID, 'update public.sales set archived_at=now() where id=$1', [saved.id]), /админы зөвшөөрөл/);
// Correcting a booked visit's bank afterwards, as «Засах» does.
await as(UID, 'update public.sales set golomt=0,khan=golomt,note=$2,staff_id=$3,therapist=$4 where id=$1', [worker.sales[0].id, 'засвар', staff['Туршилт А'], 'Туршилт А']);
const [fixedSale] = await q('select * from public.sales where id=$1', [worker.sales[0].id]);
assert.equal(Number(fixedSale.total), Number(worker.sales[0].total), 'the total is unchanged');
assert.equal(fixedSale.therapist, 'Туршилт А');

// «Багцаас»: the package is charged once however often save is pressed, and not past its limit.
const [contract] = await q(`insert into public.customer_package_contracts(customer_label,package_label,total_units,purchased_on,status,service_units) values('Багцтай Хүн','Туршилт багц',2,$1,'active',$2) returning id`, [today, JSON.stringify([{ service_id: svc.cryocabin.id, units: 2 }])]);
const use = (key, units = 1) => as(UID, 'insert into public.package_redemptions(contract_id,used_on,units,service_id,service_label,staff_id,source_key) values($1,$2,$3,$4,$5,$6,$7) returning id', [contract.id, today, units, svc.cryocabin.id, 'Cryo Cabin', staff['Туршилт А'], key]);
await use('day:test-p:0');
await bad(use('day:test-p:0'), /duplicate key/);
await bad(use('day:test-q:0', 2), /./);
console.log('day sheet SQL: PASS');
await db.close();
