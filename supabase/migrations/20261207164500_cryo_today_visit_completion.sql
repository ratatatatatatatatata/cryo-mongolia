-- New flow is opt-in from the Today panel. No backfill or financial writes.
create table if not exists private.cryo_visit_redemption_authorizations (
  booking_id bigint primary key references public.bookings(id) on delete restrict,
  contract_id bigint not null,
  service_id bigint not null,
  used_on date not null
);
revoke all on private.cryo_visit_redemption_authorizations from public, anon, authenticated;
alter table public.package_redemptions add column if not exists completed_booking_id bigint;
create unique index if not exists cryo_redemption_completed_booking_uidx
  on public.package_redemptions(completed_booking_id) where completed_booking_id is not null;

-- A guest can use one named visit only after an administrator checks evidence.
create table private.cryo_guest_package_visits(
 booking_id bigint primary key references public.bookings(id) on delete restrict,
 contract_id bigint not null references public.customer_package_contracts(id) on delete restrict,
 owner_id bigint not null references public.customers(id),
 beneficiary_id bigint not null references public.customers(id),
 visit_day date not null, consent_ref text not null check(length(consent_ref) between 3 and 150),
 authorized_by uuid not null, authorized_at timestamptz not null default now(),
 revoked_by uuid, revoked_at timestamptz,
 check(owner_id<>beneficiary_id),
 check((revoked_by is null)=(revoked_at is null))
);
revoke all on private.cryo_guest_package_visits from public,anon,authenticated;

create function private.cryo_guest_package_visit(p_ids bigint[],p_contract bigint,p_consent_ref text,p_revoke boolean)
returns jsonb language plpgsql security definer set search_path=''
as $fn$
declare c public.customer_package_contracts%rowtype; v public.bookings%rowtype; anchor public.bookings%rowtype;
 d date:=(now() at time zone 'Asia/Ulaanbaatar')::date; v_ref text:=nullif(trim(p_consent_ref),'');
 v_name text; v_phone text; v_beneficiary bigint; v_count int; v_rows int:=0;
 g private.cryo_guest_package_visits%rowtype;
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'Зөвшөөрлийг зөвхөн админ бүртгэнэ' using errcode='42501'; end if;
 if p_ids is null or cardinality(p_ids) not between 1 and 20 or (select count(distinct i) from unnest(p_ids) i)<>cardinality(p_ids)
   or p_contract is null then raise exception 'Захиалга, багцаа сонгоно уу'; end if;
 if not coalesce(p_revoke,false) and (v_ref is null or length(v_ref) not between 3 and 150) then raise exception 'Эзэмшигчийн зөвшөөрлийн баримтын дугаар оруулна уу';end if;
 select * into c from public.customer_package_contracts where id=p_contract for update;
 if not found or c.customer_id is null then raise exception 'Эзэмшигч нь баталгаагүй багц';end if;
 perform 1 from public.bookings where id=any(p_ids) order by id for update;
 select * into anchor from public.bookings where id=p_ids[1];
 for v in select * from public.bookings where id=any(p_ids) order by id loop
   v_rows:=v_rows+1;
   if v.status not in ('confirmed','pending') or v.booked_date is distinct from d or v.team_id is not null
       or v.booking_kind<>'package' or v.payment_status='paid' then raise exception 'Өнөөдрийн дуусаагүй багцын захиалга сонгоно уу';end if;
   if cardinality(p_ids)>1 and (nullif(anchor.booking_group,'') is null or v.booking_group is distinct from anchor.booking_group
       or lower(btrim(v.customer_name)) is distinct from lower(btrim(anchor.customer_name))
       or private.normalize_mn_phone(v.phone) is distinct from private.normalize_mn_phone(anchor.phone)) then
     raise exception 'Нэг хүний нэг ирэлтийн зөвшөөрөл байна'; end if;
   if v.package_contract_id is not null and v.package_contract_id<>p_contract then raise exception 'Захиалга өөр багцтай холбогдсон'; end if;
   select * into g from private.cryo_guest_package_visits where booking_id=v.id;
   if coalesce(p_revoke,false) then
     if not found or g.contract_id<>p_contract then raise exception 'Хамаарах зөвшөөрөл олдсонгүй';end if;
     if g.revoked_at is null then update private.cryo_guest_package_visits set revoked_at=now(),revoked_by=auth.uid() where booking_id=v.id;end if;
     continue;
   end if;
   if c.status<>'active' or c.total_units is null or (c.expires_on is not null and c.expires_on<d)
     or (c.purchased_on is not null and c.purchased_on>d)
     or not exists(select 1 from jsonb_array_elements(c.service_units) j where j->>'service_id'=v.service_id::text) then
     raise exception 'Багц тухайн үйлчилгээний хүчинтэй эрхгүй';end if;
   v_phone:=private.normalize_mn_phone(v.phone);v_name:=lower(btrim(v.customer_name));
   select count(*),min(id) into v_count,v_beneficiary from public.customers where
     private.normalize_mn_phone(phone)=v_phone and lower(btrim(full_name))=v_name;
   if v_phone is null or v_count<>1 or v_beneficiary=c.customer_id then raise exception 'Ашиглах хүний нэр, утсыг давхардалгүй тулгана уу';end if;
   if g.booking_id is not null then
     if g.revoked_at is not null or g.contract_id<>c.id or g.owner_id<>c.customer_id
       or g.beneficiary_id<>v_beneficiary or g.consent_ref<>v_ref then raise exception 'Өмнөх зөвшөөрөл зөрж байна';end if;
   else
     insert into private.cryo_guest_package_visits(booking_id,contract_id,owner_id,beneficiary_id,visit_day,consent_ref,authorized_by)
       values(v.id,c.id,c.customer_id,v_beneficiary,d,v_ref,auth.uid());
   end if;
 end loop;
 if v_rows<>cardinality(p_ids) then raise exception 'Захиалга олдсонгүй';end if;
 return jsonb_build_object('bookings',v_rows,'revoked',coalesce(p_revoke,false));
end $fn$;
create function public.cryo_guest_package_visit(p_ids bigint[],p_contract bigint,p_consent_ref text default null,p_revoke boolean default false)
returns jsonb language sql set search_path='' as $fn$ select private.cryo_guest_package_visit(p_ids,p_contract,p_consent_ref,p_revoke) $fn$;
revoke all on function private.cryo_guest_package_visit(bigint[],bigint,text,boolean),public.cryo_guest_package_visit(bigint[],bigint,text,boolean) from public,anon,authenticated;
grant execute on function private.cryo_guest_package_visit(bigint[],bigint,text,boolean),public.cryo_guest_package_visit(bigint[],bigint,text,boolean) to authenticated;

create or replace function private.complete_cryo_visit(p_ids bigint[], p_actor bigint, p_provider bigint, p_contract bigint default null, p_providers jsonb default null)
returns jsonb language plpgsql security definer set search_path to ''
as $fn$
declare
  b public.bookings%rowtype; a public.bookings%rowtype;
  c public.customer_package_contracts%rowtype;
  v_day date := (now() at time zone 'Asia/Ulaanbaatar')::date;
  result jsonb; v_phone text; v_name text; v_count int;
  v_customer_id bigint; v_provider bigint;
begin
  perform private.require_cryo_staff(p_actor);
  if not exists(select 1 from public.staff where id=p_provider and active) then
    raise exception 'Үйлчилгээ үзүүлсэн ажилтнаа сонгоно уу';
  end if;
  if p_ids is null or cardinality(p_ids) not between 1 and 20
      or (select count(distinct i) from unnest(p_ids) i) <> cardinality(p_ids) then
    raise exception 'Давхцаагүй, тодорхой үйлчилгээ сонгоно уу';
  end if;

  if p_providers is not null then
    if jsonb_typeof(p_providers)<>'object' or octet_length(p_providers::text)>1200 then
      raise exception 'Үйлчилгээ үзүүлсэн ажилтны сонголт буруу';
    end if;
    if exists(select 1 from jsonb_each(p_providers) e
       where not exists(select 1 from unnest(p_ids) i where i::text=e.key)
       or jsonb_typeof(e.value)<>'number' or (e.value#>>'{}') !~ '^[1-9][0-9]{0,17}$') then
      raise exception 'Ажилтны сонголтыг захиалгатай тулгана уу';
    end if;
  end if;

  -- Package operations already serialize contract first, then booking.
  -- Remember the initial links and reject changes after acquiring row locks.
  declare
    v_before jsonb; v_after jsonb;
  begin
    select jsonb_object_agg(id::text, package_contract_id) into v_before from public.bookings where id=any(p_ids);
    perform 1 from public.customer_package_contracts k
      where k.id=p_contract or k.id in (select (value#>>'{}')::bigint from jsonb_each(v_before) where jsonb_typeof(value)='number')
      order by k.id for update;
    perform 1 from public.bookings where id=any(p_ids) order by id for update;
    select count(*), jsonb_object_agg(id::text, package_contract_id) into v_count,v_after from public.bookings where id=any(p_ids);
    if v_count<>cardinality(p_ids) or v_before is distinct from v_after then
      raise exception 'Захиалга өөрчлөгдсөн байна. Хуудсаа шинэчилнэ үү';
    end if;
  end;

  select * into a from public.bookings where id=p_ids[1];
  for b in select * from public.bookings where id=any(p_ids) order by id loop
    v_provider:=coalesce((p_providers->>b.id::text)::bigint,p_provider);
    if not exists(select 1 from public.staff where id=v_provider and active) then raise exception 'Идэвхтэй гүйцэтгэгч сонгоно уу'; end if;
    if b.booked_date is distinct from v_day or b.status not in ('confirmed','done') then
      raise exception 'Зөвхөн өнөөдрийн баталгаажсан захиалгыг энд дуусгана';
    end if;
    if cardinality(p_ids)>1 and (nullif(a.booking_group,'') is null
      or b.booking_group is distinct from a.booking_group or b.team_id is distinct from a.team_id
      or private.normalize_mn_phone(b.phone) is distinct from private.normalize_mn_phone(a.phone)
      or lower(btrim(b.customer_name)) is distinct from lower(btrim(a.customer_name))) then
      raise exception 'Зөвхөн нэг захиалгын багц дахь үйлчилгээг хамт дуусгана';
    end if;
    if b.booking_kind='package' then
      if exists(select 1 from public.package_redemptions r where r.completed_booking_id=b.id) then
        if b.status<>'done' or b.performed_by is distinct from v_provider then
          raise exception 'Өмнө нь бүртгэсэн багц. Засварыг админ хийнэ';
        end if;
        continue;
      end if;
      if b.status='done' or b.performed_at is not null or b.payment_status='paid' then
        raise exception 'Өмнөх бүртгэлд эрхийг автоматаар дахин хасахгүй';
      end if;
      if b.team_id is not null or coalesce(b.package_contract_id,p_contract) is null then
        raise exception 'Баталгаатай багцтай холбоогүй. Гараар тулгаж баталгаажуулна уу';
      end if;
      select * into c from public.customer_package_contracts where id=coalesce(b.package_contract_id,p_contract);
      if not found or c.customer_id is null or c.status<>'active'
        or (c.expires_on is not null and v_day>c.expires_on) or (c.purchased_on is not null and v_day<c.purchased_on)
        or c.total_units is null or jsonb_typeof(c.service_units) is distinct from 'array'
        or not exists(select 1 from jsonb_array_elements(c.service_units) x where (x->>'service_id')::bigint=b.service_id) then
        raise exception 'Багц идэвхгүй, тодорхойгүй эсвэл энэ үйлчилгээнд тохирохгүй';
      end if;
      v_phone:=private.normalize_mn_phone(b.phone);
      v_name:=lower(btrim(b.customer_name));
      select count(*),min(id) into v_count,v_customer_id from public.customers
        where private.normalize_mn_phone(phone)=v_phone and lower(btrim(full_name))=v_name;
      if v_phone is null or v_count<>1 or (
        v_customer_id is distinct from c.customer_id and not exists(
          select 1 from private.cryo_guest_package_visits g
          where g.booking_id=b.id and g.contract_id=c.id and g.owner_id=c.customer_id
            and g.beneficiary_id=v_customer_id and g.visit_day=v_day and g.revoked_at is null)) then
        raise exception 'Үйлчлүүлэгчийн нэр, утас, багцын эзэмшигчийг тулгана уу';
      end if;
      if exists(select 1 from public.package_redemptions r where r.contract_id=c.id and r.used_on=v_day
        and (r.service_id=b.service_id or r.service_id is null) and r.completed_booking_id is null) then
        raise exception 'Өнөөдөр эрх гараар бүртгэсэн байж болзошгүй. Давхар хасахгүйн тулд тулгана уу';
      end if;
      if coalesce((select sum(r.units) from public.package_redemptions r where r.contract_id=c.id),0) >= c.total_units then
        raise exception 'Багцын нийт үлдэгдэл хүрэхгүй байна';
      end if;
      -- Existing trigger also enforces per-device balance on the locked contract.
      insert into private.cryo_visit_redemption_authorizations(booking_id,contract_id,service_id,used_on)
      values(b.id,c.id,b.service_id,v_day);
      insert into public.package_redemptions(contract_id,used_on,units,service_id,service_label,staff_id,created_by,completed_booking_id)
      select c.id,v_day,1,b.service_id,s.name,v_provider,auth.uid(),b.id from public.services s where s.id=b.service_id;
      if not found then raise exception 'Үйлчилгээ олдсонгүй'; end if;
      if b.package_contract_id is null then
        update public.bookings set package_contract_id=c.id,package=c.package_label where id=b.id;
      end if;
    elsif b.status='done' then
      if b.performed_by is distinct from v_provider or b.performed_at is null then
        raise exception 'Үйлчилгээ өмнө нь дууссан. Засварыг дэлгэрэнгүй хэсгээс хийнэ';
      end if;
      continue;
    end if;
    update public.bookings set status='done',performed_by=v_provider,performed_at=now() where id=b.id;
  end loop;
  select jsonb_agg(to_jsonb(x) order by x.id) into result from public.bookings x where x.id=any(p_ids);
  return jsonb_build_object('bookings',result);
end
$fn$;

create or replace function public.complete_cryo_visit(p_ids bigint[], p_actor bigint, p_provider bigint, p_contract bigint default null, p_providers jsonb default null)
returns jsonb language sql set search_path to ''
as $fn$ select private.complete_cryo_visit(p_ids,p_actor,p_provider,p_contract,p_providers) $fn$;
revoke all on function private.complete_cryo_visit(bigint[],bigint,bigint,bigint,jsonb) from public, anon;
revoke all on function public.complete_cryo_visit(bigint[],bigint,bigint,bigint,jsonb) from public, anon;
grant execute on function private.complete_cryo_visit(bigint[],bigint,bigint,bigint,jsonb) to authenticated;
grant execute on function public.complete_cryo_visit(bigint[],bigint,bigint,bigint,jsonb) to authenticated;

-- Return labeled choices only for today's selected same-customer package services.
create or replace function private.cryo_visit_package_options(p_ids bigint[],p_actor bigint)
returns jsonb language plpgsql security definer set search_path to ''
as $fn$
declare a public.bookings%rowtype; day0 date:=(now() at time zone 'Asia/Ulaanbaatar')::date; v_lookup_customer bigint; n int; phone0 text; result jsonb;
begin
  perform private.require_cryo_staff(p_actor);
  if p_ids is null or cardinality(p_ids) not between 1 and 20
    or (select count(distinct i) from unnest(p_ids) i)<>cardinality(p_ids) then raise exception 'Үйлчилгээ сонгоно уу'; end if;
  select * into a from public.bookings where id=p_ids[1];
  phone0:=private.normalize_mn_phone(a.phone);
  if phone0 is null or a.team_id is not null then return jsonb_build_object('options','[]'::jsonb,'reason','identity'); end if;
  select count(*),min(id) into n,v_lookup_customer from public.customers
    where private.normalize_mn_phone(phone)=phone0 and lower(btrim(full_name))=lower(btrim(a.customer_name));
  if n<>1 then return jsonb_build_object('options','[]'::jsonb,'reason','identity'); end if;
  select count(*) into n from public.bookings b where b.id=any(p_ids) and b.booked_date=day0
    and b.status='confirmed' and b.booking_kind='package' and b.package_contract_id is null and b.payment_status<>'paid'
    and b.team_id is null and private.normalize_mn_phone(b.phone)=phone0 and lower(btrim(b.customer_name))=lower(btrim(a.customer_name))
    and (cardinality(p_ids)=1 or (nullif(a.booking_group,'') is not null and b.booking_group=a.booking_group));
  if n<>cardinality(p_ids) then raise exception 'Захиалга өөрчлөгдсөн байна. Хуудсаа шинэчилнэ үү'; end if;
  with requested as (
    select b.service_id,count(*) as needed from public.bookings b where b.id=any(p_ids) group by b.service_id
  ), choices as (
    select c.id,c.package_label,c.expires_on,c.customer_id is distinct from v_lookup_customer as guest_approved,coalesce(available.services,'[]'::jsonb) services
    from public.customer_package_contracts c
    cross join lateral (
      select jsonb_agg(jsonb_build_object('service_id',r.service_id,'label',s.name,'needed',r.needed,'remaining',coalesce(allowed.n,0)-coalesce(spent.n,0)) order by r.service_id) services,
        bool_and(coalesce(allowed.n,0)-coalesce(spent.n,0)>=r.needed and not coalesce(spent.manual_today,false)) ok
      from requested r
      left join public.services s on s.id=r.service_id
      left join lateral (
        select min((item->>'units')::int) n from jsonb_array_elements(c.service_units) item
        where item->>'service_id'=r.service_id::text
      ) allowed on true
      left join lateral (
        select sum(x.units) filter(where x.service_id=r.service_id) n,
          bool_or(x.completed_booking_id is null and x.used_on=day0 and (x.service_id=r.service_id or x.service_id is null)) manual_today
        from public.package_redemptions x where x.contract_id=c.id
      ) spent on true
    ) available
    where (c.customer_id=v_lookup_customer or not exists (
      select 1 from unnest(p_ids) i where not exists (select 1 from private.cryo_guest_package_visits g
        where g.booking_id=i and g.contract_id=c.id and g.owner_id=c.customer_id
          and g.beneficiary_id=v_lookup_customer and g.visit_day=day0 and g.revoked_at is null)))
      and c.status='active' and (c.purchased_on is null or c.purchased_on<=day0)
      and (c.expires_on is null or c.expires_on>=day0) and available.ok
      and c.total_units-coalesce((select sum(x.units) from public.package_redemptions x where x.contract_id=c.id),0)>=cardinality(p_ids)
    order by c.expires_on nulls last,c.id limit 20
  )
  select coalesce(jsonb_agg(to_jsonb(y)),'[]'::jsonb) into result from choices y;
  return jsonb_build_object('options',result,'reason',case when jsonb_array_length(result)=0 then 'contract' else null end);
end $fn$;
create or replace function public.cryo_visit_package_options(p_ids bigint[],p_actor bigint)
returns jsonb language sql set search_path to ''
as $fn$ select private.cryo_visit_package_options(p_ids,p_actor) $fn$;
revoke all on function private.cryo_visit_package_options(bigint[],bigint) from public, anon;
revoke all on function public.cryo_visit_package_options(bigint[],bigint) from public, anon;
grant execute on function private.cryo_visit_package_options(bigint[],bigint) to authenticated;
grant execute on function public.cryo_visit_package_options(bigint[],bigint) to authenticated;

-- Same contract lock serializes the old manual entry and the new completion
-- flow. A second legitimate use on that day should have its own booking.
create or replace function private.cryo_guard_linked_redemption()
returns trigger language plpgsql security definer set search_path to ''
as $fn$
begin
  if tg_op='DELETE' then
    if old.completed_booking_id is not null then raise exception 'Захиалгаар суутгасан эрхийг багцын түүхээс устгахгүй. Админаар тулгана уу'; end if;
    return old;
  end if;
  if tg_op='UPDATE' and old.completed_booking_id is not null then
    raise exception 'Захиалгаар суутгасан эрхийн бичлэгийг шууд өөрчлөхгүй';
  end if;
  if new.completed_booking_id is not null and (tg_op <> 'INSERT' or new.units<>1 or not exists(
    select 1 from private.cryo_visit_redemption_authorizations p where p.booking_id=new.completed_booking_id
      and p.contract_id=new.contract_id and p.service_id=new.service_id and p.used_on=new.used_on)
  ) then raise exception 'Захиалгын эрхийг дуусгах үйлдлээр бүртгэнэ'; end if;
  if new.completed_booking_id is null then
    perform 1 from public.customer_package_contracts where id=new.contract_id for update;
    if exists(select 1 from public.package_redemptions x where x.contract_id=new.contract_id
        and x.used_on=new.used_on and x.completed_booking_id is not null
        and (x.service_id=new.service_id or new.service_id is null)) then
      raise exception 'Өнөөдөр энэ эрхийг захиалгаар бүртгэсэн байна. Дахин үйлчлүүлсэн бол өөрийн захиалгаар дуусгана уу';
    end if;
  end if;
  return new;
end $fn$;
alter table public.package_redemptions add constraint cryo_redemption_completed_booking_fk
  foreign key(completed_booking_id) references public.bookings(id) on delete restrict;
drop trigger if exists cryo_guard_linked_redemption on public.package_redemptions;
create trigger cryo_guard_linked_redemption before insert or update or delete on public.package_redemptions
  for each row execute function private.cryo_guard_linked_redemption();
revoke all on function private.cryo_guard_linked_redemption() from public, anon, authenticated;

create or replace function private.cryo_protect_completed_package_booking()
returns trigger language plpgsql security definer set search_path to ''
as $fn$
begin
  if old.status='done' and (
    new.status is distinct from old.status or new.package_contract_id is distinct from old.package_contract_id or
    new.service_id is distinct from old.service_id or new.starts_at is distinct from old.starts_at or
    new.performed_by is distinct from old.performed_by
  ) and exists(select 1 from private.cryo_visit_redemption_authorizations x where x.booking_id=old.id) then
    raise exception 'Суутгасан багцтай захиалгыг шууд өөрчлөхгүй. Засварын баримтыг админаар тулгана уу';
  end if;
  return new;
end $fn$;
drop trigger if exists cryo_protect_completed_package_booking on public.bookings;
create trigger cryo_protect_completed_package_booking
  before update of status,package_contract_id,service_id,starts_at,performed_by on public.bookings
  for each row execute function private.cryo_protect_completed_package_booking();
revoke all on function private.cryo_protect_completed_package_booking() from public, anon, authenticated;
