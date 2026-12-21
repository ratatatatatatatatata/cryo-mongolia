-- Вэбээр цаг захиалах: 3 сонголт, нэр + утас, QPay-аар 100,000₮ урьдчилгаа.
--
-- The customer no longer signs in and no longer picks a device. They pick one
-- of three kinds of visit, a day and a time, type a name and phone, and pay a
-- deposit by QPay. While the QPay invoice is open the time is held (15 min);
-- once QPay reports the payment the booking is confirmed and the deposit is
-- written on it, so the desk sees «Баталгаажсан · Урьдчилгаа 100,000₮ QPay».
-- What exactly is done is decided at the centre and entered in the ERP.
--
-- All writes go through the web-booking Edge Function with the service role;
-- the functions below are not callable from the browser.
-- Requires 20261218120000_booking_source_registrar.sql first.

-- One calendar for website equipment visits: staff move the visit onto real
-- devices when the customer arrives. Massage and beauty use their own calendars.
insert into public.services (slug, name, category, duration, duration_minutes, price, sort, active)
values ('web-devices', 'Тоног төхөөрөмжийн үйлчилгээ (вэб)', 'web', '60 мин', 60, 0, 0, true)
on conflict (slug) do nothing;

create table if not exists public.web_booking_categories (
  key          text primary key,
  label        text not null,
  description  text,
  service_slug text not null references public.services(slug),
  deposit      integer not null default 100000 check (deposit >= 0),
  sort         integer not null default 0,
  active       boolean not null default true
);
insert into public.web_booking_categories (key, label, description, service_slug, deposit, sort) values
  ('devices', 'Тоног төхөөрөмжийн үйлчилгээ', 'Cryo, Red light, хүчилтөрөгч, Normatec г.м. Ирсний дараа тохируулна.', 'web-devices', 100000, 1),
  ('massage', 'Бариа засал', 'Бариа, массажийн төрлийг газар дээр нь сонгоно.', 'massage', 100000, 2),
  ('beauty',  'Гоо сайхны үйлчилгээ', 'Нүүр арчилгаа, вакс г.м. Ирсний дараа тохируулна.', 'facial', 100000, 3)
on conflict (key) do nothing;
alter table public.web_booking_categories enable row level security;
drop policy if exists "anyone reads web booking categories" on public.web_booking_categories;
drop policy if exists "admins write web booking categories" on public.web_booking_categories;
create policy "anyone reads web booking categories" on public.web_booking_categories for select to anon, authenticated using (active or public.is_admin());
create policy "admins write web booking categories" on public.web_booking_categories for all to authenticated using (public.is_admin()) with check (public.is_admin());

create table if not exists public.web_booking_payments (
  id            bigint generated always as identity primary key,
  ref           text not null unique,
  booking_id    bigint references public.bookings(id) on delete set null,
  category      text not null references public.web_booking_categories(key),
  customer_name text not null,
  phone         text not null,
  amount        integer not null check (amount > 0),
  status        text not null default 'pending' check (status in ('pending', 'paid', 'expired', 'failed')),
  invoice_id    text unique,
  qr_text       text,
  short_url     text,
  paid_amount   integer,
  payment_id    text,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default now() + interval '15 minutes',
  paid_at       timestamptz
);
create index if not exists web_booking_payments_pending_idx on public.web_booking_payments (expires_at) where status = 'pending';
alter table public.web_booking_payments enable row level security;
drop policy if exists "employees read web payments" on public.web_booking_payments;
create policy "employees read web payments" on public.web_booking_payments for select to authenticated using (public.is_cryo_employee());
revoke all on public.web_booking_payments from anon;
revoke insert, update, delete on public.web_booking_payments from authenticated;

-- Free the times of holds whose QPay invoice was never paid.
create or replace function private.web_booking_expire() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  with gone as (
    update public.web_booking_payments set status = 'expired'
    where status = 'pending' and expires_at < now() returning booking_id)
  update public.bookings b set status = 'cancelled',
    note = concat_ws(' · ', nullif(b.note, ''), 'QPay урьдчилгаа 15 минутад төлөгдөөгүй тул автоматаар цуцлагдсан')
  from gone where b.id = gone.booking_id and b.status = 'pending';
  get diagnostics n = row_count;
  return n;
end $$;

-- Hold a time for a website customer while they pay.
create or replace function private.web_booking_hold(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cat public.web_booking_categories%rowtype; svc public.services%rowtype;
  v_name text := btrim(regexp_replace(coalesce(p->>'name', ''), '\s+', ' ', 'g'));
  v_phone text := private.normalize_mn_phone(p->>'phone');
  v_start timestamptz := (p->>'starts_at')::timestamptz;
  v_ref text := 'WEB-' || to_char(now() at time zone 'Asia/Ulaanbaatar', 'YYMMDD') || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 6));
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
  -- one open hold per phone at a time
  if exists (select 1 from public.web_booking_payments where phone = v_phone and status = 'pending') then
    raise exception 'Энэ дугаараар төлбөр хүлээгдэж буй захиалга байна. Түүнийгээ төлөх эсвэл 15 минут хүлээнэ үү.' using errcode = 'P0001';
  end if;
  perform set_config('cryo.booking_source', 'web', true);
  insert into public.bookings (ref, booking_group, customer_name, phone, service_id, starts_at, status, booking_kind,
    amount, deposit, source, note)
  values (v_ref, v_ref, v_name, v_phone, svc.id, v_start, 'pending', 'standard', 0, 0, 'web',
    'Вэб: ' || cat.label || ' · QPay урьдчилгаа хүлээгдэж байна')
  returning * into b;   -- a taken time fails here with 23P01
  insert into public.web_booking_payments (ref, booking_id, category, customer_name, phone, amount)
  values (v_ref, b.id, cat.key, v_name, v_phone, cat.deposit);
  return jsonb_build_object('ref', v_ref, 'amount', cat.deposit, 'label', cat.label,
    'booked_date', b.booked_date, 'booked_time', b.booked_time, 'expires_at', now() + interval '15 minutes');
end $$;

create or replace function private.web_booking_invoice(p_ref text, p_invoice_id text, p_qr_text text, p_short_url text) returns void
language sql security definer set search_path = '' as $$
  update public.web_booking_payments set invoice_id = p_invoice_id, qr_text = p_qr_text, short_url = p_short_url
  where ref = p_ref and status = 'pending'
$$;

-- QPay says it is paid: confirm the booking and write the deposit on it. Safe to repeat.
create or replace function private.web_booking_paid(p_ref text, p_paid_amount integer, p_payment_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w public.web_booking_payments%rowtype; b public.bookings%rowtype;
begin
  select * into w from public.web_booking_payments where ref = p_ref for update;
  if not found then raise exception 'Захиалга олдсонгүй'; end if;
  if w.status <> 'paid' then
    if coalesce(p_paid_amount, 0) < w.amount then raise exception 'Төлсөн дүн хүрэлцэхгүй'; end if;
    update public.web_booking_payments set status = 'paid', paid_amount = p_paid_amount, payment_id = p_payment_id, paid_at = now()
      where id = w.id returning * into w;
    -- paid after the hold ran out: bring the booking back if the time is still free (fails with 23P01 if not)
    update public.bookings set status = 'confirmed', deposit = p_paid_amount, bank = 'QPay',
      note = replace(coalesce(note, ''), 'QPay урьдчилгаа хүлээгдэж байна', 'QPay урьдчилгаа ' || p_paid_amount || '₮ төлсөн')
      where id = w.booking_id returning * into b;
  else
    select * into b from public.bookings where id = w.booking_id;
  end if;
  return jsonb_build_object('ref', w.ref, 'status', w.status, 'booking_status', b.status,
    'booked_date', b.booked_date, 'booked_time', b.booked_time, 'amount', w.paid_amount);
end $$;

create or replace function private.web_booking_get(p_ref text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ref', w.ref, 'status', w.status, 'invoice_id', w.invoice_id, 'amount', w.amount,
    'expires_at', w.expires_at, 'booking_status', b.status, 'booked_date', b.booked_date, 'booked_time', b.booked_time)
  from public.web_booking_payments w left join public.bookings b on b.id = w.booking_id where w.ref = p_ref
$$;

-- QPay could not open an invoice: let the time go at once.
create or replace function private.web_booking_fail(p_ref text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.web_booking_payments set status = 'failed' where ref = p_ref and status = 'pending';
  update public.bookings set status = 'cancelled', note = concat_ws(' · ', nullif(note, ''), 'QPay нэхэмжлэл үүсээгүй')
    where ref = p_ref and status = 'pending';
end $$;

-- Callable by the Edge Function (service role) only.
do $$ declare f text; begin
  foreach f in array array['private.web_booking_expire()', 'private.web_booking_hold(jsonb)',
    'private.web_booking_invoice(text,text,text,text)', 'private.web_booking_paid(text,integer,text)', 'private.web_booking_get(text)', 'private.web_booking_fail(text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
grant usage on schema private to service_role;

create or replace function public.web_booking_hold(p jsonb) returns jsonb language sql security invoker set search_path = '' as $$ select private.web_booking_hold(p) $$;
create or replace function public.web_booking_invoice(p_ref text, p_invoice_id text, p_qr_text text, p_short_url text) returns void language sql security invoker set search_path = '' as $$ select private.web_booking_invoice(p_ref, p_invoice_id, p_qr_text, p_short_url) $$;
create or replace function public.web_booking_paid(p_ref text, p_paid_amount integer, p_payment_id text) returns jsonb language sql security invoker set search_path = '' as $$ select private.web_booking_paid(p_ref, p_paid_amount, p_payment_id) $$;
create or replace function public.web_booking_get(p_ref text) returns jsonb language sql security invoker set search_path = '' as $$ select private.web_booking_get(p_ref) $$;
create or replace function public.web_booking_fail(p_ref text) returns void language sql security invoker set search_path = '' as $$ select private.web_booking_fail(p_ref) $$;
create or replace function public.web_booking_expire() returns integer language sql security invoker set search_path = '' as $$ select private.web_booking_expire() $$;
do $$ declare f text; begin
  foreach f in array array['public.web_booking_hold(jsonb)', 'public.web_booking_invoice(text,text,text,text)',
    'public.web_booking_paid(text,integer,text)', 'public.web_booking_get(text)', 'public.web_booking_expire()', 'public.web_booking_fail(text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
