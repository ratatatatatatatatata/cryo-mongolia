-- Анхны захиалгад 100 000₮, дараагийн захиалгууд үнэгүй.
--
-- A customer's first website booking costs a flat 100 000₮ by QPay (not a
-- price per device). When that payment lands the system remembers the
-- customer (by phone). Every booking they make after that is confirmed at once
-- with nothing to pay, and in the «Үйлчилгээ, багц, төлбөр» form their
-- services are 0₮. A free visit is still written to sales with 0₮, so visit
-- history and device counts stay right.
--
-- customer_memberships   one active row per customer: who paid the 100 000₮
-- web_booking_hold()     first booking → 100 000₮ QPay; paid before → free, confirmed
-- web_booking_paid()     the first 100 000₮ makes the customer «paid once»
-- order_create()         a paid-once customer's services are 0₮
-- membership_cancel()    admin only: undo it (e.g. after a refund)
--
-- At the desk the free price applies to one person paying for themself
-- (people = 1, payer = person); a group or an organisation is priced as usual.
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
  qpay          bigint not null default 0 check (qpay >= 0),
  web_ref       text,
  sale_id       bigint references public.sales(id) on delete set null,
  status        text not null default 'active' check (status in ('active', 'cancelled')),
  cancelled_at  timestamptz,
  cancel_reason text check (char_length(cancel_reason) <= 500),
  staff_id      bigint references public.staff(id) on delete set null,
  staff_name    text,
  note          text check (char_length(note) <= 500),
  created_by    uuid references auth.users(id) on delete set null default auth.uid(),
  created_at    timestamptz not null default now(),
  constraint customer_memberships_paid check (cash + khan + golomt + invoice + barter + qpay = fee)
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
    'note', concat_ws(' · ', '100 000₮ төлсөн — үнэгүй', nullif(btrim(p->>'note'), '')));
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
  if member and amt <> 0 then raise exception '100 000₮ өмнө төлсөн тул төлбөр авахгүй'; end if;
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
    concat_ws(' · ', o.ref, case when member then '100 000₮ төлсөн — үнэгүй' end, case when o.discount_amount > 0 then 'хөнгөлөлт ' || o.discount_amount || '₮: ' || o.discount_reason end, nullif(btrim(p_note), '')),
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
revoke all on function private.membership_cancel(bigint, text), private.membership_apply(jsonb) from public, anon;
grant execute on function private.membership_cancel(bigint, text), private.membership_apply(jsonb) to authenticated;

create or replace function public.membership_cancel(p_id bigint, p_reason text) returns jsonb language sql security invoker set search_path = '' as $$ select private.membership_cancel(p_id, p_reason) $$;
create or replace function public.membership_fee() returns bigint language sql security invoker set search_path = '' as $$ select private.membership_fee() $$;
create or replace function public.order_create(p jsonb) returns jsonb language sql security invoker set search_path = '' as $$ select private.order_create(private.membership_apply(p)) $$;
revoke all on function public.membership_cancel(bigint, text), public.membership_fee(), public.order_create(jsonb) from public, anon;
grant execute on function public.membership_cancel(bigint, text), public.membership_fee(), public.order_create(jsonb) to authenticated;

-- Website: the first booking costs 100 000₮ by QPay, later ones are free.
create or replace function private.paid_once_by_phone(p_phone text) returns public.customer_memberships
language sql stable security definer set search_path = '' as $$
  select m.* from public.customer_memberships m join public.customers c on c.id = m.customer_id
  where c.phone = private.normalize_mn_phone(p_phone) and m.status = 'active' limit 1
$$;

create or replace function private.web_booking_hold(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cat public.web_booking_categories%rowtype; svc public.services%rowtype;
  v_name text := btrim(regexp_replace(coalesce(p->>'name', ''), '\s+', ' ', 'g'));
  v_phone text := private.normalize_mn_phone(p->>'phone');
  v_start timestamptz := (p->>'starts_at')::timestamptz;
  v_ref text := 'WEB-' || to_char(now() at time zone 'Asia/Ulaanbaatar', 'YYMMDD') || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 6));
  fee bigint := private.membership_fee();
  m public.customer_memberships%rowtype;
  b public.bookings%rowtype;
begin
  perform private.web_booking_expire();
  select * into cat from public.web_booking_categories where key = p->>'category' and active;
  if not found then raise exception 'Үйлчилгээний төрлөө сонгоно уу' using errcode = 'P0001'; end if;
  select * into svc from public.services where slug = cat.service_slug and active;
  if not found then raise exception 'Энэ үйлчилгээг одоогоор вэбээр захиалах боломжгүй' using errcode = 'P0001'; end if;
  if v_name = '' or char_length(v_name) > 120 then raise exception 'Нэрээ оруулна уу' using errcode = 'P0001'; end if;
  if v_phone is null then raise exception 'Утасны дугаараа 8 оронтойгоор оруулна уу' using errcode = 'P0001'; end if;
  if v_start is null or v_start < now() + interval '10 minutes' then raise exception 'Ирээдүйн цаг сонгоно уу' using errcode = 'P0001'; end if;
  if v_start > now() + interval '90 days' then raise exception '90 хоногоос хойших цаг захиалах боломжгүй' using errcode = 'P0001'; end if;
  if exists (select 1 from public.web_booking_payments where phone = v_phone and status = 'pending') then
    raise exception 'Энэ дугаараар төлбөр хүлээгдэж буй захиалга байна. Түүнийгээ төлөх эсвэл 15 минут хүлээнэ үү.' using errcode = 'P0001';
  end if;
  perform set_config('cryo.booking_source', 'web', true);
  m := private.paid_once_by_phone(v_phone);
  if m.id is not null then
    -- paid the 100 000₮ before: confirmed at once, nothing to pay
    insert into public.bookings (ref, booking_group, customer_name, phone, service_id, starts_at, status, booking_kind,
      amount, deposit, source, note)
    values (v_ref, v_ref, v_name, v_phone, svc.id, v_start, 'confirmed', 'standard', 0, 0, 'web',
      'Вэб: ' || cat.label || ' · ' || to_char(m.paid_on, 'YYYY-MM-DD') || '-нд 100 000₮ төлсөн тул үнэгүй')
    returning * into b;   -- a taken time fails here with 23P01
    return jsonb_build_object('ref', v_ref, 'amount', 0, 'free', true, 'status', 'paid', 'booking_status', b.status,
      'label', cat.label, 'booked_date', b.booked_date, 'booked_time', b.booked_time);
  end if;
  insert into public.bookings (ref, booking_group, customer_name, phone, service_id, starts_at, status, booking_kind,
    amount, deposit, source, note)
  values (v_ref, v_ref, v_name, v_phone, svc.id, v_start, 'pending', 'standard', 0, 0, 'web',
    'Вэб: ' || cat.label || ' · QPay урьдчилгаа хүлээгдэж байна')
  returning * into b;
  insert into public.web_booking_payments (ref, booking_id, category, customer_name, phone, amount)
  values (v_ref, b.id, cat.key, v_name, v_phone, fee);
  return jsonb_build_object('ref', v_ref, 'amount', fee, 'free', false, 'label', cat.label,
    'booked_date', b.booked_date, 'booked_time', b.booked_time, 'expires_at', now() + interval '15 minutes');
end $$;

-- QPay paid. Same as 20261218190000 (a late payment is always recorded), and
-- the payer is remembered as «paid once», so their next bookings are free.
create or replace function private.web_booking_paid(p_ref text, p_paid_amount integer, p_payment_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w public.web_booking_payments%rowtype; b public.bookings%rowtype; cust public.customers%rowtype;
begin
  select * into w from public.web_booking_payments where ref = p_ref for update;
  if not found then raise exception 'Захиалга олдсонгүй'; end if;
  if w.status <> 'paid' then
    if coalesce(p_paid_amount, 0) < w.amount then raise exception 'Төлсөн дүн хүрэлцэхгүй'; end if;
    update public.web_booking_payments set status = 'paid', paid_amount = p_paid_amount, payment_id = p_payment_id, paid_at = now()
      where id = w.id returning * into w;
    begin
      update public.bookings set status = 'confirmed', deposit = p_paid_amount, bank = 'QPay',
        note = replace(coalesce(note, ''), 'QPay урьдчилгаа хүлээгдэж байна', 'QPay ' || p_paid_amount || '₮ төлсөн · дараагийн захиалгууд үнэгүй')
        where id = w.booking_id returning * into b;
    exception when exclusion_violation then
      update public.bookings set deposit = p_paid_amount, bank = 'QPay',
        note = concat_ws(' · ', nullif(note, ''), 'АНХААР: QPay ' || p_paid_amount || '₮ хугацаа дууссаны дараа төлөгдсөн, цаг өөр хүнд захиалагдсан. Үйлчлүүлэгчтэй холбогдож өөр цаг товлох эсвэл буцаан олгох.')
        where id = w.booking_id returning * into b;
    end;
    -- remember the payer
    insert into public.customers (full_name, phone, source, notes) values (w.customer_name, w.phone, 'manual', 'Вэб захиалгаас бүртгэсэн')
      on conflict (phone) do nothing;
    select * into cust from public.customers where phone = w.phone;
    if cust.id is not null and (private.active_membership(cust.id)).id is null then
      insert into public.customer_memberships (request_id, customer_id, customer_name, phone, fee, paid_on, qpay, web_ref, note)
      values (gen_random_uuid(), cust.id, cust.full_name, cust.phone, p_paid_amount, (now() at time zone 'Asia/Ulaanbaatar')::date,
        p_paid_amount, w.ref, 'Анхны вэб захиалга, QPay');
    end if;
  else
    select * into b from public.bookings where id = w.booking_id;
  end if;
  return jsonb_build_object('ref', w.ref, 'status', w.status, 'booking_status', b.status,
    'booked_date', b.booked_date, 'booked_time', b.booked_time, 'amount', w.paid_amount);
end $$;
revoke all on function private.paid_once_by_phone(text) from public, anon, authenticated;
revoke all on function private.web_booking_hold(jsonb), private.web_booking_paid(text, integer, text) from public, anon, authenticated;
grant execute on function private.web_booking_hold(jsonb), private.web_booking_paid(text, integer, text) to service_role;

commit;
