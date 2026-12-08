-- Front-desk handoff: intake does not create revenue, deplete a package,
-- or replace the original booking registrar.
alter table public.bookings add column arrived_at timestamptz, add column arrived_staff_id bigint references public.staff(id);
alter table public.bookings add constraint cryo_arrival_fields_together check ((arrived_at is null)=(arrived_staff_id is null));
create table private.cryo_arrival_marks(
 booking_id bigint primary key references public.bookings(id) on delete restrict,
 arrived_at timestamptz not null, staff_id bigint not null references public.staff(id)
);
revoke all on private.cryo_arrival_marks from public,anon,authenticated;
create function private.cryo_guard_arrival() returns trigger
language plpgsql security definer set search_path to ''
as $fn$
begin
 if tg_op='UPDATE' and new.arrived_at is not distinct from old.arrived_at
   and new.arrived_staff_id is not distinct from old.arrived_staff_id then return new; end if;
 if tg_op='INSERT' and new.arrived_at is null and new.arrived_staff_id is null then return new; end if;
 if not exists(select 1 from private.cryo_arrival_marks a where a.booking_id=new.id
       and a.arrived_at=new.arrived_at and a.staff_id=new.arrived_staff_id) then
    raise exception 'Ирэлтийг зөвхөн хүлээн авах үйлдлээр тэмдэглэнэ' using errcode='42501';
 end if;
 return new;
end $fn$;
create trigger cryo_guard_arrival before insert or update of arrived_at,arrived_staff_id on public.bookings
for each row execute function private.cryo_guard_arrival();
revoke all on function private.cryo_guard_arrival() from public,anon,authenticated;


create function private.cryo_arrive_visit(p_ids bigint[],p_actor bigint)
returns jsonb language plpgsql security definer set search_path to ''
as $fn$
declare d date:=(now() at time zone 'Asia/Ulaanbaatar')::date; a public.bookings%rowtype; b public.bookings%rowtype; n int; result jsonb;
begin
 perform private.require_cryo_staff(p_actor);
 if p_actor is null or p_ids is null or cardinality(p_ids) not between 1 and 20
    or (select count(distinct i) from unnest(p_ids) i)<>cardinality(p_ids) then raise exception 'Бүртгэх ажилтан, нэг ирэлтийн үйлчилгээг сонгоно уу';end if;
 perform 1 from public.bookings where id=any(p_ids) order by id for update;
 select count(*) into n from public.bookings where id=any(p_ids);
 if n<>cardinality(p_ids) then raise exception 'Захиалга олдсонгүй';end if;
 select * into a from public.bookings where id=p_ids[1];
 for b in select * from public.bookings where id=any(p_ids) loop
   if b.booked_date is distinct from d or (b.status not in ('pending','confirmed') and not (b.status='done' and b.arrived_at is not null)) then
     raise exception 'Зөвхөн өнөөдрийн идэвхтэй захиалгыг хүлээн авна';
   end if;
   if cardinality(p_ids)>1 and (nullif(a.booking_group,'') is null or b.booking_group is distinct from a.booking_group
     or b.team_id is distinct from a.team_id or b.user_id is distinct from a.user_id
     or lower(btrim(b.customer_name)) is distinct from lower(btrim(a.customer_name))
     or private.normalize_mn_phone(b.phone) is distinct from private.normalize_mn_phone(a.phone)) then
     raise exception 'Нэг үйлчлүүлэгчийн нэг ирэлтийг сонгоно уу';
   end if;
 end loop;
 insert into private.cryo_arrival_marks(booking_id,arrived_at,staff_id)
   select id,now(),p_actor from public.bookings where id=any(p_ids) and arrived_at is null and status in ('pending','confirmed');
 update public.bookings x set status='confirmed',arrived_at=m.arrived_at,arrived_staff_id=m.staff_id
   from private.cryo_arrival_marks m where m.booking_id=x.id and x.id=any(p_ids)
     and x.arrived_at is null and x.status in ('pending','confirmed');
 select jsonb_agg(to_jsonb(x) order by x.id) into result from public.bookings x where x.id=any(p_ids);
 return jsonb_build_object('bookings',result);
end $fn$;
create function public.cryo_arrive_visit(p_ids bigint[],p_actor bigint)
returns jsonb language sql set search_path to ''
as $fn$ select private.cryo_arrive_visit(p_ids,p_actor) $fn$;
revoke all on function public.cryo_arrive_visit(bigint[],bigint),private.cryo_arrive_visit(bigint[],bigint) from public,anon;
grant execute on function public.cryo_arrive_visit(bigint[],bigint),private.cryo_arrive_visit(bigint[],bigint) to authenticated;

-- Customer-facing status is based only on the caller's own new auditable
-- receipts. Legacy invoices are not silently interpreted as cash.
create function private.cryo_my_visit_money(p_ids bigint[]) returns jsonb
language plpgsql stable security definer set search_path to ''
as $fn$
declare me uuid:=auth.uid(); result jsonb;
begin
 if me is null or p_ids is null or cardinality(p_ids) > 100 then raise exception 'Захиалгаа нэвтэрч шалгана уу' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('booking_id',b.id,'amount',r.amount,'open_amount',x.balance_after,'payer_type',r.payer_type) order by b.id),'[]'::jsonb) into result
 from public.bookings b join private.cryo_service_receivables r on r.booking_id=b.id
 join lateral (select e.balance_after from private.cryo_receivable_events e where e.receivable_id=r.id order by e.id desc limit 1) x on true
 where b.user_id=me and b.id=any(p_ids);
 return result;
end $fn$;
create function public.cryo_my_visit_money(p_ids bigint[]) returns jsonb
language sql stable set search_path to '' as $fn$ select private.cryo_my_visit_money(p_ids) $fn$;
revoke all on function private.cryo_my_visit_money(bigint[]),public.cryo_my_visit_money(bigint[]) from public,anon;
grant execute on function private.cryo_my_visit_money(bigint[]),public.cryo_my_visit_money(bigint[]) to authenticated;
