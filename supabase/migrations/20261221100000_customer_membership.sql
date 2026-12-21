-- Нэг удаагийн 100 000₮ гишүүнчлэл.
--
-- A customer pays 100 000₮ once at the desk. The system remembers that
-- customer as a member, and from then on every service picked for them in the
-- «Үйлчилгээ, багц, төлбөр» form costs 0₮. The free visit is still written to
-- the sales list (with 0₮), so visit history and device counts stay right.
--
-- customer_memberships   one active row per customer, with the 100 000₮ sale
-- membership_join()      takes the 100 000₮ and makes the customer a member
-- membership_cancel()    admin only: ends a membership (e.g. refunded)
-- order_create()         now prices a member's services at 0₮
--
-- The free price applies to one person paying for themself (people = 1,
-- payer = person). A group or an organisation order is priced as before.
-- Run after 20261218190000. Safe to run once.
begin;

create or replace function private.membership_fee() returns bigint
language sql immutable set search_path = '' as $$ select 100000::bigint $$;

create table if not exists public.customer_memberships (
  id            bigint generated always as identity primary key,
  request_id    uuid not null unique,
  customer_id   bigint not null references public.customers(id) on delete cascade,
  customer_name text not null,
  phone         text,
  fee           bigint not null check (fee >= 0),
  paid_on       date not null,
  cash          bigint not null default 0 check (cash >= 0),
  khan          bigint not null default 0 check (khan >= 0),
  golomt        bigint not null default 0 check (golomt >= 0),
  invoice       bigint not null default 0 check (invoice >= 0),
  barter        bigint not null default 0 check (barter >= 0),
  sale_id       bigint references public.sales(id) on delete set null,
  status        text not null default 'active' check (status in ('active', 'cancelled')),
  cancelled_at  timestamptz,
  cancel_reason text check (char_length(cancel_reason) <= 500),
  staff_id      bigint references public.staff(id) on delete set null,
  staff_name    text,
  note          text check (char_length(note) <= 500),
  created_by    uuid references auth.users(id) on delete set null default auth.uid(),
  created_at    timestamptz not null default now(),
  constraint customer_memberships_paid check (cash + khan + golomt + invoice + barter = fee)
);
create unique index if not exists customer_memberships_one_active on public.customer_memberships (customer_id) where status = 'active';

alter table public.customer_memberships enable row level security;
create policy "employees read memberships" on public.customer_memberships for select to authenticated using (public.is_cryo_employee());
revoke insert, update, delete on public.customer_memberships from anon, authenticated;
revoke all on public.customer_memberships from anon;
grant select on public.customer_memberships to authenticated;

create or replace function private.active_membership(p_customer_id bigint) returns public.customer_memberships
language sql stable security definer set search_path = '' as $$
  select * from public.customer_memberships where customer_id = p_customer_id and status = 'active' limit 1
$$;

-- Pay 100 000₮ once → member.
create or replace function private.membership_join(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  req uuid := (p->>'request_id')::uuid;
  employee bigint := nullif(p->>'staff_id', '')::bigint;
  day date := (now() at time zone 'Asia/Ulaanbaatar')::date;
  v_name text := btrim(regexp_replace(coalesce(p->>'customer_name', ''), '\s+', ' ', 'g'));
  v_phone text := private.normalize_mn_phone(p->>'phone');
  fee bigint := private.membership_fee();
  cust public.customers%rowtype; m public.customer_memberships%rowtype; s public.sales%rowtype;
  pay jsonb := coalesce(p->'payment', '{}'::jsonb); k text; v bigint; amt bigint := 0; parts jsonb := '{}';
begin
  perform private.require_cryo_staff(employee);
  if req is null then raise exception 'Бүртгэлийн дугаар шаардлагатай'; end if;
  perform pg_advisory_xact_lock(hashtextextended('membership:' || req::text, 0));
  select * into m from public.customer_memberships where request_id = req;
  if found then return to_jsonb(m); end if;

  if nullif(p->>'customer_id', '') is not null then
    select * into cust from public.customers where id = (p->>'customer_id')::bigint;
    if not found then raise exception 'Үйлчлүүлэгч олдсонгүй'; end if;
  elsif v_phone is not null then
    select * into cust from public.customers where phone = v_phone;
    if not found then
      if v_name = '' or char_length(v_name) > 160 then raise exception 'Үйлчлүүлэгчийн нэрийг оруулна уу'; end if;
      insert into public.customers (full_name, phone, source, notes) values (v_name, v_phone, 'manual', 'Гишүүнчлэлээс бүртгэсэн')
        on conflict (phone) do nothing;
      select * into cust from public.customers where phone = v_phone;
    end if;
  else
    raise exception 'Гишүүн болох үйлчлүүлэгчийн нэр, утсыг оруулна уу';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('membership-customer:' || cust.id::text, 0));
  if (private.active_membership(cust.id)).id is not null then raise exception '% аль хэдийн гишүүн байна', cust.full_name; end if;

  if jsonb_typeof(pay) <> 'object' then raise exception 'Төлбөрийн мэдээлэл буруу'; end if;
  foreach k in array array['cash','khan','golomt','invoice','barter'] loop
    if nullif(pay->>k, '') is not null then
      if (pay->>k)::numeric <> trunc((pay->>k)::numeric) or (pay->>k)::numeric < 0 then raise exception 'Төлбөрийн дүн бүхэл, эерэг тоо байна'; end if;
      v := (pay->>k)::bigint;
    else v := 0; end if;
    parts := parts || jsonb_build_object(k, v); amt := amt + v;
  end loop;
  if amt <> fee then raise exception 'Гишүүнчлэлийн төлбөр % ₮ байна (оруулсан нь % ₮)', fee, amt; end if;

  insert into public.sales (sale_date, customer_id, customer_name, phone, services, staff_id, therapist,
    golomt, khan, cash, invoice, barter, source, source_key, created_by, note, quoted_price)
  values (day, cust.id, cust.full_name, cust.phone, 'Гишүүнчлэл (нэг удаагийн төлбөр)', employee,
    (select name from public.staff where id = employee),
    (parts->>'golomt')::bigint, (parts->>'khan')::bigint, (parts->>'cash')::bigint, (parts->>'invoice')::bigint, (parts->>'barter')::bigint,
    'manual', 'membership:' || req, auth.uid(),
    concat_ws(' · ', 'Гишүүн боллоо — цаашид үйлчилгээ үнэгүй', nullif(btrim(p->>'note'), '')), fee)
  returning * into s;

  insert into public.customer_memberships (request_id, customer_id, customer_name, phone, fee, paid_on,
    cash, khan, golomt, invoice, barter, sale_id, staff_id, staff_name, note)
  values (req, cust.id, cust.full_name, cust.phone, fee, day,
    (parts->>'cash')::bigint, (parts->>'khan')::bigint, (parts->>'golomt')::bigint, (parts->>'invoice')::bigint, (parts->>'barter')::bigint,
    s.id, employee, (select name from public.staff where id = employee), nullif(btrim(p->>'note'), ''))
  returning * into m;
  return to_jsonb(m);
end $$;

create or replace function private.membership_cancel(p_id bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.customer_memberships%rowtype;
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'Зөвхөн админ гишүүнчлэл цуцална' using errcode = '42501'; end if;
  if nullif(btrim(p_reason), '') is null then raise exception 'Цуцлах шалтгааныг бичнэ үү'; end if;
  update public.customer_memberships set status = 'cancelled', cancelled_at = now(), cancel_reason = btrim(p_reason)
    where id = p_id and status = 'active' returning * into m;
  if not found then raise exception 'Идэвхтэй гишүүнчлэл олдсонгүй'; end if;
  return to_jsonb(m);
end $$;

-- What order_create() is handed for a member: every unit price 0, no
-- override, discount or payment. Anyone else's order passes through as is.
create or replace function private.membership_apply(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare cid bigint; v_phone text; m public.customer_memberships%rowtype;
begin
  p := p #- '{payment,member}';
  if coalesce(nullif(p->>'people', '')::int, 1) <> 1 or p->>'payer_type' = 'organization' then return p; end if;
  if nullif(p->>'customer_id', '') is not null then cid := (p->>'customer_id')::bigint;
  else
    v_phone := private.normalize_mn_phone(p->>'phone');
    if v_phone is not null then select id into cid from public.customers where phone = v_phone; end if;
  end if;
  if cid is null then return p; end if;
  m := private.active_membership(cid);
  if m.id is null then return p; end if;
  return p || jsonb_build_object(
    'lines', case when jsonb_typeof(p->'lines') = 'array'
                  then coalesce((select jsonb_agg(x || '{"unit_price": 0}'::jsonb) from jsonb_array_elements(p->'lines') x), '[]'::jsonb)
                  else p->'lines' end,
    'total_override', null, 'discount_type', null, 'discount_value', 0, 'discount_reason', null,
    'payment', '{"member": true}'::jsonb,
    'note', concat_ws(' · ', 'Гишүүн — үнэгүй', nullif(btrim(p->>'note'), '')));
end $$;

create or replace function private.order_record_payment(o public.orders, pay jsonb, req uuid, day date, employee bigint, p_note text)
returns public.order_payments language plpgsql security definer set search_path = '' as $$
declare
  m text; v bigint; amt bigint := 0; parts jsonb := '{}'; s public.sales%rowtype; r public.order_payments%rowtype;
  services_text text; first_payment boolean;
  member boolean := coalesce((pay->>'member')::boolean, false);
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
  if amt = 0 and not member then return null; end if;
  if member and amt <> 0 then raise exception 'Гишүүний үйлчилгээ үнэгүй тул төлбөр авахгүй'; end if;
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
    concat_ws(' · ', o.ref, case when member then 'Гишүүн — үнэгүй' end, case when o.discount_amount > 0 then 'хөнгөлөлт ' || o.discount_amount || '₮: ' || o.discount_reason end, nullif(btrim(p_note), '')),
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
  -- a member's free visit: the sales row above keeps the visit and device counts, no money moved
  if member then return null; end if;

  insert into public.order_payments (order_id, request_id, paid_on, amount, cash, khan, golomt, invoice, barter, sale_id, staff_id, staff_name, note)
  values (o.id, req, day, amt, (parts->>'cash')::bigint, (parts->>'khan')::bigint, (parts->>'golomt')::bigint,
          (parts->>'invoice')::bigint, (parts->>'barter')::bigint, s.id, employee, (select name from public.staff where id = employee), nullif(btrim(p_note), ''))
  returning * into r;
  return r;
end $$;
revoke all on function private.order_record_payment(public.orders, jsonb, uuid, date, bigint, text) from public, anon, authenticated;

revoke all on function private.membership_fee(), private.active_membership(bigint) from public, anon;
grant execute on function private.membership_fee(), private.active_membership(bigint) to authenticated;
revoke all on function private.membership_join(jsonb), private.membership_cancel(bigint, text), private.membership_apply(jsonb) from public, anon;
grant execute on function private.membership_join(jsonb), private.membership_cancel(bigint, text), private.membership_apply(jsonb) to authenticated;

create or replace function public.membership_join(p jsonb) returns jsonb language sql security invoker set search_path = '' as $$ select private.membership_join(p) $$;
create or replace function public.membership_cancel(p_id bigint, p_reason text) returns jsonb language sql security invoker set search_path = '' as $$ select private.membership_cancel(p_id, p_reason) $$;
create or replace function public.membership_fee() returns bigint language sql security invoker set search_path = '' as $$ select private.membership_fee() $$;
create or replace function public.order_create(p jsonb) returns jsonb language sql security invoker set search_path = '' as $$ select private.order_create(private.membership_apply(p)) $$;
revoke all on function public.membership_join(jsonb), public.membership_cancel(bigint, text), public.membership_fee(), public.order_create(jsonb) from public, anon;
grant execute on function public.membership_join(jsonb), public.membership_cancel(bigint, text), public.membership_fee(), public.order_create(jsonb) to authenticated;

commit;
