-- New package service completion must carry its atomic redemption.
-- Existing historical done rows are not backfilled or modified.
-- Both legacy RPCs and direct booking updates are covered by this guard.
create or replace function private.cryo_require_package_completion_redemption()
returns trigger language plpgsql security definer set search_path=''
as $fn$
begin
  if new.booking_kind='package' and new.status='done' then
    if tg_op='UPDATE' then
      if old.booking_kind='package' and old.status='done' then return new; end if;
    end if;
    if tg_op='INSERT' or not exists (
      select 1 from private.cryo_visit_redemption_authorizations a
      join public.package_redemptions r on r.completed_booking_id=a.booking_id
        and r.contract_id=a.contract_id and r.service_id=a.service_id and r.used_on=a.used_on and r.units=1
      where a.booking_id=new.id and a.contract_id=new.package_contract_id
        and a.service_id=new.service_id and a.used_on=(new.starts_at at time zone 'Asia/Ulaanbaatar')::date
    ) then
      raise exception 'Багцын эрхийг хасахын тулд Өнөөдрийн үйлчилгээ дуусгах хэсгээс баталгаажуулна уу';
    end if;
  end if;
  return new;
end;
$fn$;
revoke all on function private.cryo_require_package_completion_redemption() from public,anon,authenticated;
drop trigger if exists cryo_require_package_completion_redemption on public.bookings;
create trigger cryo_require_package_completion_redemption
before insert or update of status,booking_kind on public.bookings
for each row execute function private.cryo_require_package_completion_redemption();
