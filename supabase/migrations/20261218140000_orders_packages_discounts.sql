-- Үйлчилгээ, багц, үнэ, хөнгөлөлт, төлбөрийг нэг дор бүртгэх.
--
-- One reception form now covers what used to take the package template form,
-- the package sale form and the sales form:
--   · pick any services, any quantity, any unit price, for one or more people
--   · either a package (the customer gets a balance of uses) or a one-off visit
--   · start from a ready package or build one for this customer
--   · change the total, give a discount in % or ₮ with a reason
--   · take all of it now, part of it, or a deposit; pay the rest later
--
-- orders           one row per sale composed at the desk, with the agreed money
-- order_lines      the services, quantities and unit prices on it
-- order_payments   every payment against it (each one is also a sales row, so
--                  the daily sales, shift close and reports keep working)
-- A package order also opens a customer_package_contracts row, so uses are
-- tracked where they always were.
--
-- Written only through order_create() and order_pay(). Safe to run once;
-- re-running fails on "already exists" without changing anything.

create table if not exists public.orders (
  id               bigint generated always as identity primary key,
  ref              text not null unique,
  request_id       uuid not null unique,
  kind             text not null check (kind in ('package', 'single')),
  customer_id      bigint references public.customers(id) on delete set null,
  customer_name    text not null check (char_length(btrim(customer_name)) between 1 and 200),
  phone            text,
  people           integer not null default 1 check (people between 1 and 500),
  package_id       bigint references public.packages(id) on delete set null,
  package_name     text,
  contract_id      bigint references public.customer_package_contracts(id) on delete set null,
  subtotal         bigint not null check (subtotal >= 0),
  total_override   bigint check (total_override >= 0),
  discount_type    text check (discount_type in ('percent', 'amount')),
  discount_value   numeric(12,2) not null default 0 check (discount_value >= 0),
  discount_amount  bigint not null default 0 check (discount_amount >= 0),
  discount_reason  text check (char_length(discount_reason) <= 500),
  total            bigint not null check (total >= 0),
  sale_date        date not null,
  status           text not null default 'open' check (status in ('open', 'paid', 'cancelled')),
  payer_type       text not null default 'person' check (payer_type in ('person', 'organization')),
  organization     text check (char_length(organization) <= 200),
  note             text check (char_length(note) <= 1000),
  staff_id         bigint references public.staff(id) on delete set null,
  staff_name       text,
  created_by       uuid references auth.users(id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  constraint orders_discount_reason check (discount_amount = 0 or nullif(btrim(discount_reason), '') is not null),
  constraint orders_package_has_contract check (kind <> 'package' or contract_id is not null)
);
create index if not exists orders_customer_idx on public.orders (customer_id);
create index if not exists orders_phone_idx on public.orders (phone);
create index if not exists orders_status_idx on public.orders (status, sale_date desc);

create table if not exists public.order_lines (
  id           bigint generated always as identity primary key,
  order_id     bigint not null references public.orders(id) on delete cascade,
  service_id   bigint references public.services(id) on delete set null,
  service_name text not null,
  units        integer not null check (units between 1 and 1000),
  unit_price   bigint not null check (unit_price between 0 and 100000000),
  line_total   bigint not null check (line_total >= 0)
);
create index if not exists order_lines_order_idx on public.order_lines (order_id);

create table if not exists public.order_payments (
  id          bigint generated always as identity primary key,
  order_id    bigint not null references public.orders(id) on delete restrict,
  request_id  uuid not null unique,
  paid_on     date not null,
  amount      bigint not null check (amount > 0),
  cash        bigint not null default 0 check (cash >= 0),
  khan        bigint not null default 0 check (khan >= 0),
  golomt      bigint not null default 0 check (golomt >= 0),
  invoice     bigint not null default 0 check (invoice >= 0),
  barter      bigint not null default 0 check (barter >= 0),
  sale_id     bigint references public.sales(id) on delete set null,
  staff_id    bigint references public.staff(id) on delete set null,
  staff_name  text,
  note        text check (char_length(note) <= 500),
  created_by  uuid references auth.users(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  constraint order_payments_sum check (cash + khan + golomt + invoice + barter = amount)
);
create index if not exists order_payments_order_idx on public.order_payments (order_id);

alter table public.orders enable row level security;
alter table public.order_lines enable row level security;
alter table public.order_payments enable row level security;
create policy "employees read orders" on public.orders for select to authenticated using (public.is_cryo_employee());
create policy "employees read order lines" on public.order_lines for select to authenticated using (public.is_cryo_employee());
create policy "employees read order payments" on public.order_payments for select to authenticated using (public.is_cryo_employee());
revoke insert, update, delete on public.orders, public.order_lines, public.order_payments from anon, authenticated;
revoke all on public.orders, public.order_lines, public.order_payments from anon;

/* paid so far and what is left, per order */
create or replace view public.order_balances with (security_invoker = true) as
select o.id as order_id, o.total,
       coalesce(sum(p.amount), 0)::bigint as paid,
       (o.total - coalesce(sum(p.amount), 0))::bigint as balance
from public.orders o left join public.order_payments p on p.order_id = o.id
group by o.id, o.total;
grant select on public.order_balances to authenticated;

-- one payment: a sales row plus an order_payments row, inside the caller's transaction
create or replace function private.order_record_payment(o public.orders, pay jsonb, req uuid, day date, employee bigint, p_note text)
returns public.order_payments language plpgsql security definer set search_path = '' as $$
declare
  m text; v bigint; amt bigint := 0; parts jsonb := '{}'; s public.sales%rowtype; r public.order_payments%rowtype;
  services_text text; first_payment boolean;
begin
  if jsonb_typeof(coalesce(pay, '{}'::jsonb)) <> 'object' then raise exception 'Төлбөрийн мэдээлэл буруу'; end if;
  foreach m in array array['cash','khan','golomt','invoice','barter'] loop
    if pay ? m and nullif(pay->>m, '') is not null then
      if (pay->>m)::numeric <> trunc((pay->>m)::numeric) or (pay->>m)::numeric < 0 then raise exception 'Төлбөрийн дүн бүхэл, эерэг тоо байна'; end if;
      v := (pay->>m)::bigint;
    else v := 0; end if;
    parts := parts || jsonb_build_object(m, v);
    amt := amt + v;
  end loop;
  if amt = 0 then return null; end if;
  select not exists (select 1 from public.order_payments where order_id = o.id) into first_payment;
  select string_agg(l.service_name || ' ×' || l.units, ', ' order by l.id) into services_text from public.order_lines l where l.order_id = o.id;

  insert into public.sales (sale_date, customer_id, customer_name, phone, services, staff_id, therapist,
    golomt, khan, cash, invoice, barter, source, source_key, created_by, note, package_contract_id, quoted_price,
    cryo_cabin, oxy_pro, led_pro, x_cryo, zerobody, normatec, oxygen)
  select day, o.customer_id, o.customer_name, o.phone,
    case when o.kind = 'package' then 'Багц: ' || coalesce(o.package_name, '') else services_text end,
    employee, (select name from public.staff where id = employee),
    (parts->>'golomt')::bigint, (parts->>'khan')::bigint, (parts->>'cash')::bigint, (parts->>'invoice')::bigint, (parts->>'barter')::bigint,
    'manual', 'order-payment:' || req, auth.uid(),
    concat_ws(' · ', o.ref, case when o.discount_amount > 0 then 'хөнгөлөлт ' || o.discount_amount || '₮: ' || o.discount_reason end, nullif(btrim(p_note), '')),
    o.contract_id, o.total,
    -- device counts go with the first payment of a one-off visit (a package counts when it is used)
    coalesce(sum(l.units) filter (where first_payment and o.kind = 'single' and sv.slug = 'cryocabin'), 0) * o.people,
    coalesce(sum(l.units) filter (where first_payment and o.kind = 'single' and sv.slug = 'oxypro'), 0) * o.people,
    coalesce(sum(l.units) filter (where first_payment and o.kind = 'single' and sv.slug = 'ledpro'), 0) * o.people,
    coalesce(sum(l.units) filter (where first_payment and o.kind = 'single' and sv.slug = 'xcryo'), 0) * o.people,
    coalesce(sum(l.units) filter (where first_payment and o.kind = 'single' and sv.slug = 'zerobody'), 0) * o.people,
    coalesce(sum(l.units) filter (where first_payment and o.kind = 'single' and sv.slug = 'normatec'), 0) * o.people,
    coalesce(sum(l.units) filter (where first_payment and o.kind = 'single' and sv.slug = 'oxygen'), 0) * o.people
  from public.order_lines l left join public.services sv on sv.id = l.service_id
  where l.order_id = o.id
  returning * into s;

  insert into public.order_payments (order_id, request_id, paid_on, amount, cash, khan, golomt, invoice, barter, sale_id, staff_id, staff_name, note)
  values (o.id, req, day, amt, (parts->>'cash')::bigint, (parts->>'khan')::bigint, (parts->>'golomt')::bigint,
          (parts->>'invoice')::bigint, (parts->>'barter')::bigint, s.id, employee, (select name from public.staff where id = employee), nullif(btrim(p_note), ''))
  returning * into r;
  return r;
end $$;
revoke all on function private.order_record_payment(public.orders, jsonb, uuid, date, bigint, text) from public, anon, authenticated;

create or replace function private.order_create(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  req uuid := (p->>'request_id')::uuid;
  employee bigint := nullif(p->>'staff_id', '')::bigint;
  day date := coalesce(nullif(p->>'sale_date', '')::date, (now() at time zone 'Asia/Ulaanbaatar')::date);
  v_kind text := coalesce(p->>'kind', 'single');
  v_people int := coalesce(nullif(p->>'people', '')::int, 1);
  v_name text := btrim(regexp_replace(coalesce(p->>'customer_name', ''), '\s+', ' ', 'g'));
  v_phone text := private.normalize_mn_phone(p->>'phone');
  cust public.customers%rowtype; pkg public.packages%rowtype; c public.customer_package_contracts%rowtype;
  o public.orders%rowtype; pay public.order_payments%rowtype; svc public.services%rowtype;
  line jsonb; lines jsonb := '[]'; units jsonb := '[]'; n int; price bigint;
  subtotal bigint := 0; base bigint; d_type text := nullif(p->>'discount_type', ''); d_value numeric := coalesce(nullif(p->>'discount_value', '')::numeric, 0);
  d_amount bigint := 0; final bigint; label text; total_units int := 0;
begin
  perform private.require_cryo_staff(employee);
  if req is null then raise exception 'Бүртгэлийн дугаар шаардлагатай'; end if;
  perform pg_advisory_xact_lock(hashtextextended('order:' || req::text, 0));
  select * into o from public.orders where request_id = req;
  if found then return private.order_json(o.id); end if;

  if v_kind not in ('package', 'single') then raise exception 'Төрлөө сонгоно уу'; end if;
  if v_people not between 1 and 500 then raise exception 'Хүний тоо 1–500 байна'; end if;
  if nullif(p->>'customer_id', '') is not null then
    select * into cust from public.customers where id = (p->>'customer_id')::bigint;
    if not found then raise exception 'Үйлчлүүлэгч олдсонгүй'; end if;
  elsif v_phone is not null then
    if v_name = '' or char_length(v_name) > 160 then raise exception 'Үйлчлүүлэгчийн нэрийг оруулна уу'; end if;
    insert into public.customers (full_name, phone, source, notes) values (v_name, v_phone, 'manual', 'Борлуулалтаас бүртгэсэн')
      on conflict (phone) do nothing;
    select * into cust from public.customers where phone = v_phone;
  end if;
  if cust.id is null and (v_name = '' or v_kind = 'package') then raise exception 'Үйлчлүүлэгчийн нэр, утсыг оруулна уу'; end if;
  if nullif(p->>'package_id', '') is not null then
    select * into pkg from public.packages where id = (p->>'package_id')::bigint and archived_at is null;
    if not found then raise exception 'Бэлэн багц олдсонгүй'; end if;
  end if;

  if jsonb_typeof(p->'lines') is distinct from 'array' or jsonb_array_length(p->'lines') = 0 then raise exception 'Нэг ч үйлчилгээ сонгоогүй байна'; end if;
  for line in select value from jsonb_array_elements(p->'lines') loop
    select * into svc from public.services where id = (line->>'service_id')::bigint and category is distinct from 'legacy-import';
    if not found then raise exception 'Үйлчилгээ олдсонгүй'; end if;
    if exists (select 1 from jsonb_array_elements(lines) x where (x->>'service_id')::bigint = svc.id) then raise exception '«%» давхар сонгогдсон байна', svc.name; end if;
    if (line->>'units')::numeric <> trunc((line->>'units')::numeric) or (line->>'units')::int not between 1 and 1000 then raise exception '«%»-ийн тоо 1–1000 бүхэл байна', svc.name; end if;
    n := (line->>'units')::int;
    price := coalesce(nullif(line->>'unit_price', '')::numeric, svc.price)::bigint;
    if price < 0 or price > 100000000 then raise exception '«%»-ийн нэгж үнэ буруу', svc.name; end if;
    lines := lines || jsonb_build_array(jsonb_build_object('service_id', svc.id, 'service_name', svc.name, 'units', n, 'unit_price', price, 'line_total', price * n * v_people));
    units := units || jsonb_build_array(jsonb_build_object('service_id', svc.id, 'service_name', svc.name, 'units', n * v_people));
    subtotal := subtotal + price * n * v_people;
    total_units := total_units + n * v_people;
  end loop;

  base := coalesce(nullif(p->>'total_override', '')::numeric, subtotal)::bigint;
  if base < 0 then raise exception 'Нийт дүн буруу'; end if;
  if d_type = 'percent' then
    if d_value > 100 then raise exception 'Хөнгөлөлт 100%%-иас их байж болохгүй'; end if;
    d_amount := round(base * d_value / 100);
  elsif d_type = 'amount' then
    d_amount := round(d_value);
  end if;
  if d_amount > base then raise exception 'Хөнгөлөлт нийт дүнгээс их байна'; end if;
  final := base - d_amount;
  if (d_amount > 0 or base < subtotal) and nullif(btrim(p->>'discount_reason'), '') is null then
    raise exception 'Хөнгөлөлт, үнийн өөрчлөлтийн шалтгааныг бичнэ үү';
  end if;

  label := coalesce(nullif(btrim(p->>'package_name'), ''), pkg.name,
    (select string_agg(x->>'service_name' || ' ' || (x->>'units'), ' + ') from jsonb_array_elements(units) x));
  if v_kind = 'package' then
    insert into public.customer_package_contracts (customer_id, customer_label, package_id, package_label, purchased_on, total_units,
      status, source_key, service_units, created_by, agreed_price, notes)
    values (cust.id, cust.full_name, pkg.id, label, day, total_units, 'active', 'order:' || req, units, auth.uid(), final,
      nullif(concat_ws(' · ', case when v_people > 1 then v_people || ' хүний багц' end, nullif(btrim(p->>'note'), '')), ''))
    returning * into c;
  end if;

  insert into public.orders (ref, request_id, kind, customer_id, customer_name, phone, people, package_id, package_name, contract_id,
    subtotal, total_override, discount_type, discount_value, discount_amount, discount_reason, total, sale_date, status,
    payer_type, organization, note, staff_id, staff_name)
  values ('ORD-' || to_char(now() at time zone 'Asia/Ulaanbaatar', 'YYMMDD') || '-' || upper(substr(replace(req::text, '-', ''), 1, 5)),
    req, v_kind, cust.id, coalesce(cust.full_name, v_name), coalesce(cust.phone, v_phone), v_people, pkg.id,
    case when v_kind = 'package' then label end, c.id,
    subtotal, nullif(p->>'total_override', '')::numeric::bigint, case when d_amount > 0 then d_type end, d_value, d_amount,
    nullif(btrim(p->>'discount_reason'), ''), final, day, case when final = 0 then 'paid' else 'open' end,
    case when p->>'payer_type' = 'organization' then 'organization' else 'person' end, nullif(btrim(p->>'organization'), ''),
    nullif(btrim(p->>'note'), ''), employee, (select name from public.staff where id = employee))
  returning * into o;
  insert into public.order_lines (order_id, service_id, service_name, units, unit_price, line_total)
  select o.id, (x->>'service_id')::bigint, x->>'service_name', (x->>'units')::int, (x->>'unit_price')::bigint, (x->>'line_total')::bigint
  from jsonb_array_elements(lines) x;

  if coalesce(p->'payment', '{}'::jsonb) <> '{}'::jsonb then
    pay := private.order_record_payment(o, p->'payment', req, day, employee, null);
    if pay.id is not null and pay.amount > final then raise exception 'Төлж буй дүн нийт дүнгээс их байна'; end if;
    if pay.id is not null and pay.amount = final then update public.orders set status = 'paid' where id = o.id; end if;
  end if;
  return private.order_json(o.id);
end $$;

create or replace function private.order_pay(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  req uuid := (p->>'request_id')::uuid; employee bigint := nullif(p->>'staff_id', '')::bigint;
  day date := coalesce(nullif(p->>'paid_on', '')::date, (now() at time zone 'Asia/Ulaanbaatar')::date);
  o public.orders%rowtype; pay public.order_payments%rowtype; left_ bigint;
begin
  perform private.require_cryo_staff(employee);
  if req is null then raise exception 'Бүртгэлийн дугаар шаардлагатай'; end if;
  perform pg_advisory_xact_lock(hashtextextended('order-pay:' || req::text, 0));
  select * into pay from public.order_payments where request_id = req;
  if found then return private.order_json(pay.order_id); end if;
  select * into o from public.orders where id = (p->>'order_id')::bigint for update;
  if not found then raise exception 'Бүртгэл олдсонгүй'; end if;
  if o.status = 'cancelled' then raise exception 'Цуцалсан бүртгэлд төлбөр авахгүй'; end if;
  select o.total - coalesce(sum(amount), 0) into left_ from public.order_payments where order_id = o.id;
  pay := private.order_record_payment(o, p->'payment', req, day, employee, p->>'note');
  if pay.id is null then raise exception 'Төлөх дүнгээ оруулна уу'; end if;
  if pay.amount > left_ then raise exception 'Үлдэгдэл %₮-өөс их төлж болохгүй', left_; end if;
  if pay.amount = left_ then update public.orders set status = 'paid' where id = o.id; end if;
  return private.order_json(o.id);
end $$;

create or replace function private.order_json(p_id bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(o) || jsonb_build_object(
    'lines', coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.order_lines l where l.order_id = o.id), '[]'),
    'payments', coalesce((select jsonb_agg(to_jsonb(x) order by x.id) from public.order_payments x where x.order_id = o.id), '[]'),
    'paid', coalesce((select sum(amount) from public.order_payments x where x.order_id = o.id), 0),
    'balance', o.total - coalesce((select sum(amount) from public.order_payments x where x.order_id = o.id), 0))
  from public.orders o where o.id = p_id
$$;

revoke all on function private.order_create(jsonb), private.order_pay(jsonb), private.order_json(bigint) from public, anon;
grant execute on function private.order_create(jsonb), private.order_pay(jsonb), private.order_json(bigint) to authenticated;

create or replace function public.order_create(p jsonb) returns jsonb language sql security invoker set search_path = '' as $$ select private.order_create(p) $$;
create or replace function public.order_pay(p jsonb) returns jsonb language sql security invoker set search_path = '' as $$ select private.order_pay(p) $$;
revoke all on function public.order_create(jsonb), public.order_pay(jsonb) from public, anon;
grant execute on function public.order_create(jsonb), public.order_pay(jsonb) to authenticated;
