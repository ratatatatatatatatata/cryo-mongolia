-- Захиалга хаанаас ирсэн, хэн бүртгэсэн.
--
-- The desk could not tell a website booking from one a colleague typed in:
-- staff_id is overwritten whenever someone changes the status, so it says
-- who last touched the booking, not who entered it. These columns are set
-- once, by the database, when the row is inserted, and never change after.
--
--   source               web    — the customer booked on the website
--                        staff  — an employee entered it in the ERP
--                        import — loaded from a workbook / older system
--   created_by_staff_id  the employee chosen on the shift picker (staff rows)
--   created_by_name      that employee's name, or the signed-in account's name
--
-- Safe to run more than once.

alter table public.bookings
  add column if not exists source text,
  add column if not exists created_by_staff_id bigint references public.staff(id) on delete set null,
  add column if not exists created_by_name text;

-- Backfill what the rows already tell us.
update public.bookings b set
  source = case
    when b.ref like 'STAFF-%' or b.note like 'Ажилтнаар бүртгэсэн%' then 'staff'
    when b.user_id is not null and not exists (
      select 1 from public.profiles p where p.id = b.user_id and p.role in ('owner','admin','staff')) then 'web'
    when b.user_id is not null then 'staff'
    else 'import' end
where b.source is null;

update public.bookings b set
  created_by_name = nullif(btrim(substring(b.note from 'Ажилтнаар бүртгэсэн:\s*([^.]*)\.')), '')
where b.source = 'staff' and b.created_by_name is null;

update public.bookings b set created_by_staff_id = s.id
from public.staff s
where b.source = 'staff' and b.created_by_staff_id is null and b.created_by_name = s.name;

alter table public.bookings alter column source set default 'web';
alter table public.bookings alter column source set not null;
alter table public.bookings drop constraint if exists bookings_source_check;
alter table public.bookings add constraint bookings_source_check check (source in ('web','staff','import'));

create index if not exists bookings_source_created_idx on public.bookings (source, created_at desc);

-- Stamp every new row. A customer cannot claim to be staff: anyone who is
-- not an employee gets source 'web' and no registrar, whatever they send.
create or replace function private.stamp_booking_source() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_staff public.staff%rowtype; v_profile public.profiles%rowtype;
begin
  -- a server function that writes on a customer's behalf says so for this transaction
  if nullif(current_setting('cryo.booking_source', true), '') = 'web' then
    new.source := 'web'; new.created_by_staff_id := null; new.created_by_name := null;
    return new;
  end if;
  if auth.uid() is not null and public.is_cryo_employee() then
    new.source := case when new.source = 'import' then 'import' else 'staff' end;
    new.created_by_staff_id := coalesce(new.created_by_staff_id, new.staff_id);
    if new.created_by_staff_id is not null then
      select * into v_staff from public.staff where id = new.created_by_staff_id;
    end if;
    select * into v_profile from public.profiles where id = auth.uid();
    new.created_by_name := coalesce(v_staff.name, nullif(btrim(v_profile.full_name), ''), v_profile.email);
  elsif auth.uid() is null and current_user = 'service_role' then
    -- server functions (the website booking + QPay function) say where the row came from
    new.source := coalesce(new.source, 'web');
  elsif auth.uid() is null and current_user in ('postgres', 'supabase_admin') then
    -- SQL editor / server scripts: keep what the script says, default to import.
    new.source := coalesce(nullif(new.source, 'web'), 'import');
  else
    new.source := 'web';
    new.created_by_staff_id := null;
    new.created_by_name := null;
  end if;
  return new;
end $$;
revoke all on function private.stamp_booking_source() from public, anon, authenticated;

drop trigger if exists a_stamp_booking_source on public.bookings;
create trigger a_stamp_booking_source before insert on public.bookings
  for each row execute function private.stamp_booking_source();

-- Once written, where a booking came from does not change.
create or replace function private.keep_booking_source() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.source := old.source;
  new.created_by_staff_id := old.created_by_staff_id;
  new.created_by_name := old.created_by_name;
  return new;
end $$;
revoke all on function private.keep_booking_source() from public, anon, authenticated;

drop trigger if exists a_keep_booking_source on public.bookings;
create trigger a_keep_booking_source before update of source, created_by_staff_id, created_by_name on public.bookings
  for each row execute function private.keep_booking_source();
