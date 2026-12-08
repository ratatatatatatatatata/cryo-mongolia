-- Grouped same-day ordinary checkout: one immutable settlement batch over the existing append-only ledger.
begin;
create table private.cryo_receivable_group_requests (
 request_id uuid primary key,
 recorded_by uuid not null,
 staff_id bigint references public.staff(id) on delete restrict,
 booking_group text not null,
 event_date date not null,
 request_payload jsonb not null,
 result jsonb not null
);
alter table private.cryo_receivable_group_requests enable row level security;
revoke all on private.cryo_receivable_group_requests from public,anon,authenticated;
create trigger cryo_receivable_group_immutable before update or delete or truncate on private.cryo_receivable_group_requests
for each statement execute function private.cryo_receivable_immutable();

create function private.cryo_receivable_group(p_event jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 v_request uuid; v_staff bigint; v_actor uuid:=auth.uid();
 v_ids bigint[]; v_member_ids bigint[];
 v_anchor public.bookings%rowtype; v_old private.cryo_receivable_group_requests%rowtype;
 v_today date; v_phone text; v_name text; v_walk boolean;
 v_key text; v_val numeric; v_c bigint:=0; v_k bigint:=0; v_g bigint:=0;
 v_cash_left bigint; v_khan_left bigint; v_golomt_left bigint;
 v_total bigint; v_paid bigint; v_count integer;
 v_part bigint; v_slice_c bigint; v_slice_k bigint; v_slice_g bigint; v_slice_sum bigint;
 v_parts jsonb:='[]'::jsonb; v_normal jsonb; v_part_result jsonb; v_result jsonb;
 b record;
begin
 if jsonb_typeof(p_event) is distinct from 'object'
  or exists(select 1 from jsonb_object_keys(p_event) k where k<>all(array['request_id','staff_id','booking_ids','cash','khan','golomt']))
  then raise exception 'Нэгтгэсэн төлбөрийн хүсэлт буруу'; end if;
 v_staff:=nullif(p_event->>'staff_id','')::bigint;
 perform private.require_cryo_staff(v_staff);
 v_request:=nullif(p_event->>'request_id','')::uuid;
 if v_request is null then raise exception 'Хүсэлтийн дугаар шаардлагатай'; end if;
 if jsonb_typeof(p_event->'booking_ids') is distinct from 'array' then raise exception 'Захиалгын дугаарууд шаардлагатай'; end if;
 if jsonb_array_length(p_event->'booking_ids') not between 2 and 30 then
  raise exception 'Нэг ирэлтийн 2–30 цагийг сонгоно уу'; end if;
 if exists(select 1 from jsonb_array_elements(p_event->'booking_ids') x
  where jsonb_typeof(x)<>'number' or (x#>>'{}')!~'^[1-9][0-9]{0,18}$') then
  raise exception 'Захиалгын дугаарууд эерэг бүхэл тоо байна'; end if;
 select array_agg(n order by n),count(distinct n)::integer into v_ids,v_count
  from (select (x#>>'{}')::bigint n from jsonb_array_elements(p_event->'booking_ids') x) ids;
 if v_count<>cardinality(v_ids) then raise exception 'Давхар захиалга сонгосон байна'; end if;
 foreach v_key in array array['cash','khan','golomt'] loop
  if p_event ? v_key and jsonb_typeof(p_event->v_key) is distinct from 'number' then raise exception 'Төлбөрийн дүн бүхэл тоо байна'; end if;
  v_val:=coalesce((p_event->>v_key)::numeric,0);
  if v_val<>trunc(v_val) or v_val<0 or v_val>2147483647 then raise exception 'Төлбөрийн дүн буруу'; end if;
  if v_key='cash' then v_c:=v_val; elsif v_key='khan' then v_k:=v_val; else v_g:=v_val; end if;
 end loop;
 v_paid:=v_c+v_k+v_g;
 v_normal:=jsonb_build_object('booking_ids',v_ids,'staff_id',v_staff,'cash',v_c,'khan',v_k,'golomt',v_g);

 perform pg_advisory_xact_lock(hashtextextended(v_request::text,894099102311::bigint));
 select * into v_old from private.cryo_receivable_group_requests r where r.request_id=v_request;
 if found then
  if v_old.recorded_by is distinct from v_actor or v_old.request_payload is distinct from v_normal then
   raise exception 'Энэ хүсэлтийн дугаарыг өөр төлбөрт ашигласан' using errcode='23505'; end if;
  return v_old.result;
 end if;

 -- Match legacy pay_bookings row lock order; child single-booking RPCs re-lock these same rows.
 perform 1 from public.bookings x where x.id=any(v_ids) order by x.id for update;
 select * into v_anchor from public.bookings x where x.id=v_ids[1];
 if not found then raise exception 'Захиалга олдсонгүй'; end if;
 v_today:=(clock_timestamp() at time zone 'Asia/Ulaanbaatar')::date;
 v_phone:=private.normalize_mn_phone(v_anchor.phone);
 v_walk:=nullif(btrim(v_anchor.phone),'') is null and v_anchor.staff_id is not null and v_anchor.user_id is null;
 v_name:=lower(btrim(regexp_replace(normalize(v_anchor.customer_name,NFKC),'[[:space:]]+',' ','g')));
 if nullif(btrim(v_anchor.booking_group),'') is null or v_anchor.booked_date is distinct from v_today
  or (v_phone is null and not v_walk) or nullif(v_name,'') is null then
  raise exception 'Нэг үйлчлүүлэгчийн өнөөдрийн баталгаатай бүлэг шаардлагатай';
 end if;

 select array_agg(x.id order by x.id) into v_member_ids from public.bookings x
  where x.booking_group=v_anchor.booking_group and x.booked_date=v_today and x.status is distinct from 'cancelled';
 if v_member_ids is distinct from v_ids then raise exception 'Нэг ирэлтийн бүх хүчинтэй цагийг хамтад нь сонгоно уу'; end if;
 if exists(select 1 from public.bookings x where x.id=any(v_ids)
  and (x.status is distinct from 'done' or x.payment_status is distinct from 'pending'
   or x.booking_kind is distinct from 'standard' or x.package_contract_id is not null
   or x.team_id is not null or coalesce(x.deposit,0)<>0 or x.user_id is distinct from v_anchor.user_id
   or x.booked_date is distinct from v_today or (x.starts_at at time zone 'Asia/Ulaanbaatar')::date is distinct from v_today
   or private.normalize_mn_phone(x.phone) is distinct from v_phone
   or (v_walk and (nullif(btrim(x.phone),'') is not null or x.staff_id is null or x.user_id is not null))
   or lower(btrim(regexp_replace(normalize(x.customer_name,NFKC),'[[:space:]]+',' ','g'))) is distinct from v_name))
  then raise exception 'Бүлгийн бүх цаг нэг хүний, дууссан, төлөлтгүй энгийн үйлчилгээ байна'; end if;

 -- Freeze service price rows for the duration of validation/allocation.
 perform 1 from public.services s where s.id in(select x.service_id from public.bookings x where x.id=any(v_ids))
  order by s.id for share;
 if exists(select 1 from public.bookings x left join public.services s on s.id=x.service_id and s.active
  where x.id=any(v_ids) and (s.price is null or s.price not between 1 and 2147483647 or coalesce(x.amount,0) not in (0,s.price)))
  then raise exception 'Захиалгын баталгаатай үнэ олдсонгүй эсвэл өөрчлөгдсөн байна'; end if;
 select sum(s.price) into v_total from public.bookings x join public.services s on s.id=x.service_id where x.id=any(v_ids);
 if v_paid>v_total then raise exception 'Төлбөр нийт дүнгээс их байна'; end if;

 v_cash_left:=v_c; v_khan_left:=v_k; v_golomt_left:=v_g;
 for b in select x.id,s.price from public.bookings x join public.services s on s.id=x.service_id
  where x.id=any(v_ids) order by x.id loop
  v_part:=b.price;
  v_slice_c:=least(v_part,v_cash_left);v_part:=v_part-v_slice_c;v_cash_left:=v_cash_left-v_slice_c;
  v_slice_k:=least(v_part,v_khan_left);v_part:=v_part-v_slice_k;v_khan_left:=v_khan_left-v_slice_k;
  v_slice_g:=least(v_part,v_golomt_left);v_golomt_left:=v_golomt_left-v_slice_g;
  v_slice_sum:=v_slice_c+v_slice_k+v_slice_g;
  if v_slice_sum=0 then
   v_part_result:=private.cryo_receivable_event(jsonb_build_object('action','open',
    'request_id',gen_random_uuid(),'staff_id',v_staff,'booking_id',b.id));
  else
   v_part_result:=private.cryo_receivable_event(jsonb_build_object('action','open_collect',
    'request_id',gen_random_uuid(),'staff_id',v_staff,'booking_id',b.id,
    'cash',v_slice_c,'khan',v_slice_k,'golomt',v_slice_g));
  end if;
  if (v_part_result->>'event_date')::date is distinct from v_today then raise exception 'Огноо солигдсон байна. Дахин оролдоно уу'; end if;
  if (v_part_result->>'open_balance')::bigint is distinct from (b.price-v_slice_sum) then raise exception 'Тооцооны дүн зөрүүтэй'; end if;
  v_parts:=v_parts||jsonb_build_array(jsonb_build_object('booking_id',b.id,'receivable_id',v_part_result->'receivable_id',
   'event_id',v_part_result->'event_id','amount',b.price,'collected_amount',v_slice_sum,'open_balance',v_part_result->'open_balance',
   'collection_id',case when v_slice_sum>0 then v_part_result->'event_id' end,
   'cash',v_slice_c,'khan',v_slice_k,'golomt',v_slice_g));
 end loop;
 if v_cash_left+v_khan_left+v_golomt_left<>0 then raise exception 'Төлбөрийн дүн бүрэн хуваарилагдаагүй'; end if;
 v_result:=jsonb_build_object('request_id',v_request,'booking_group',v_anchor.booking_group,'event_date',v_today,'booking_ids',v_ids,
  'total_amount',v_total,'collected_amount',v_paid,'open_balance',v_total-v_paid,
  'cash',v_c,'khan',v_k,'golomt',v_g,'settlement_count',1,'settlements',v_parts);
 insert into private.cryo_receivable_group_requests(request_id,recorded_by,staff_id,booking_group,event_date,request_payload,result)
  values(v_request,v_actor,v_staff,v_anchor.booking_group,v_today,v_normal,v_result);
 return v_result;
end;
$$;
revoke all on function private.cryo_receivable_group(jsonb) from public,anon,authenticated;
grant execute on function private.cryo_receivable_group(jsonb) to authenticated;
create function public.cryo_receivable_group(p_event jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select private.cryo_receivable_group(p_event) $$;
revoke all on function public.cryo_receivable_group(jsonb) from public,anon,authenticated;
grant execute on function public.cryo_receivable_group(jsonb) to authenticated;
commit;
