-- «Өдрийн бүртгэл»: take payment for a booked visit at the price really charged.
--
-- pay_bookings() only accepts the full list price, so a 50% Wednesday or a 30%
-- card offer could not be recorded and staff kept the visit in the Google Sheet.
-- This adds one new function. pay_bookings(), old rows and old screens are untouched.
--
--   p_lines  [{"booking_id": 12, "off": 50}, {"booking_id": 13, "due": 100000}, …]
--            off = whole percent, 0–90; due = an agreed price, used instead of off
--   p_sale   staff_id (who gave the service), customer_name, note,
--            cash, khan, golomt, invoice, barter, gift_card, internal_amount
--
-- The parts must add up to the discounted total. Everything is one transaction:
-- the payment is recorded and the visit is marked done together, or not at all.

create or replace function private.pay_visit(p_lines jsonb, p_sale jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 channels constant text[]:=array['cash','khan','golomt','invoice','barter','gift_card','internal_amount'];
 v_staff bigint:=nullif(p_sale->>'staff_id','')::bigint;
 v_today date:=(now() at time zone 'Asia/Ulaanbaatar')::date;
 v_ids bigint[]; v_off jsonb; v_due_map jsonb; v_channel text; v_part jsonb; v_left jsonb:='{}'; v_result jsonb;
 v_supplied bigint:=0; v_total bigint:=0; v_due bigint; v_take bigint; v_price bigint; v_unpaid int:=0; v_found int:=0;
 v_internal boolean; v_percent int; v_worker boolean;
 a public.bookings%rowtype; b public.bookings%rowtype; s public.sales%rowtype;
 out_bookings jsonb:='[]'; out_sales jsonb:='[]';
begin
 perform private.require_cryo_staff(v_staff);
 if not exists(select 1 from public.staff where id=v_staff and active) then raise exception 'Үйлчилсэн ажилтнаа сонгоно уу'; end if;
 if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 20 then raise exception 'Захиалга сонгоно уу'; end if;
 select array_agg((x->>'booking_id')::bigint),jsonb_object_agg(coalesce(x->>'booking_id',''),coalesce(x->>'off','0')),jsonb_object_agg(coalesce(x->>'booking_id',''),x->>'due') into v_ids,v_off,v_due_map from jsonb_array_elements(p_lines) x;
 if array_position(v_ids,null) is not null or (select count(distinct i) from unnest(v_ids) i)<>cardinality(v_ids) then raise exception 'Захиалга давхардсан байна'; end if;
 if exists(select 1 from jsonb_each_text(v_off) o where o.value !~ '^[0-9]{1,2}$' or o.value::int>90) then raise exception 'Хөнгөлөлт 0–90 хувийн бүхэл тоо байна'; end if;
 if exists(select 1 from jsonb_each_text(v_due_map) d where d.value is not null and d.value !~ '^[1-9][0-9]{0,8}$') then raise exception 'Тохирсон дүн эерэг бүхэл тоо байна'; end if;

 foreach v_channel in array channels loop
  v_take:=coalesce((p_sale->>v_channel)::bigint,0);
  if v_take<0 then raise exception 'Төлөлтийн дүн буруу'; end if;
  v_left:=v_left||jsonb_build_object(v_channel,v_take); v_supplied:=v_supplied+v_take;
 end loop;
 v_internal:=(v_left->>'internal_amount')::bigint>0;
 if v_internal and v_supplied<>(v_left->>'internal_amount')::bigint then raise exception 'Дотоод бүртгэлийг мөнгөн төлбөртэй холихгүй'; end if;
 if v_internal and (exists(select 1 from jsonb_each_text(v_off) o where o.value::int>0) or exists(select 1 from jsonb_each_text(v_due_map) d where d.value is not null)) then raise exception 'Дотоод бүртгэлд хөнгөлөлт тооцохгүй'; end if;

 -- Lock in id order so two desks saving the same visit cannot both be paid.
 perform 1 from public.bookings where id=any(v_ids) order by id for update;
 select * into a from public.bookings where id=v_ids[1];
 for b in select * from public.bookings where id=any(v_ids) order by id loop
  v_found:=v_found+1;
  if b.status='cancelled' then raise exception 'Цуцалсан захиалгад төлбөр бүртгэх боломжгүй'; end if;
  if b.team_id is not null or b.booking_kind='package' then raise exception 'Баг, багцын захиалгыг өөрийн хэсгээс бүртгэнэ үү'; end if;
  if b.booked_date is distinct from v_today and not public.is_admin() then raise exception 'Ажилтан зөвхөн өнөөдрийн захиалгыг бүртгэнэ'; end if;
  -- Same person = same name and same phone (or both without one).
  if lower(btrim(b.customer_name)) is distinct from lower(btrim(a.customer_name))
   or private.normalize_mn_phone(b.phone) is distinct from private.normalize_mn_phone(a.phone) then raise exception 'Нэг үйлчлүүлэгчийн захиалгуудыг л нэг мөрөнд бүртгэнэ'; end if;
  if b.payment_status='paid' then continue; end if;
  select price into v_price from public.services where id=b.service_id and active;
  if v_price is null or v_price<=0 then raise exception 'Үндсэн үнэ олдсонгүй'; end if;
  v_due:=coalesce((v_due_map->>b.id::text)::bigint,round(v_price*(100-(v_off->>b.id::text)::int)/100.0)::bigint);
  if v_due>v_price then raise exception 'Тохирсон дүн үндсэн үнээс их байна'; end if;
  v_total:=v_total+v_due; v_unpaid:=v_unpaid+1;
 end loop;
 if v_found<>cardinality(v_ids) then raise exception 'Захиалга олдсонгүй'; end if;

 -- A repeated save (lost connection, double tap) returns what is already recorded.
 if v_unpaid=0 then
  select jsonb_agg(to_jsonb(x) order by x.id) into out_bookings from public.bookings x where x.id=any(v_ids);
  select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]') into out_sales from public.sales x where x.booking_id=any(v_ids);
  return jsonb_build_object('bookings',out_bookings,'sales',out_sales,'already_paid',true);
 end if;
 if v_unpaid<>cardinality(v_ids) then raise exception 'Зарим үйлчилгээ аль хэдийн төлөгдсөн байна. Хуудсаа шинэчилнэ үү'; end if;
 if v_total<>v_supplied then raise exception 'Нийт төлбөр %₮ байх ёстой. Хуудсаа шинэчилнэ үү.',v_total; end if;

 for b in select * from public.bookings where id=any(v_ids) order by id loop
  v_percent:=(v_off->>b.id::text)::int;
  select price,slug not in ('cryocabin','oxypro','ledpro','xcryo','zerobody','normatec','oxygen') into v_price,v_worker from public.services where id=b.service_id;
  v_due:=coalesce((v_due_map->>b.id::text)::bigint,round(v_price*(100-v_percent)/100.0)::bigint);
  v_take:=v_due;
  v_part:=jsonb_build_object('staff_id',v_staff,'customer_name',b.customer_name,'services',coalesce(b.service,'Үйлчилгээ'),
   'note',nullif(btrim(p_sale->>'note'),''),'is_internal',v_internal,'therapist_amount',case when v_worker then v_due else 0 end);
  foreach v_channel in array channels loop
   v_part:=v_part||jsonb_build_object(v_channel,least(v_take,(v_left->>v_channel)::bigint));
   v_left:=v_left||jsonb_build_object(v_channel,(v_left->>v_channel)::bigint-(v_part->>v_channel)::bigint);
   v_take:=v_take-(v_part->>v_channel)::bigint;
  end loop;
  v_result:=private.pay_booking(b.id,v_part);
  update public.sales set quoted_price=v_price,
   services=case when v_due_map->>b.id::text is not null then services||' ='||v_due||'₮' when v_percent>0 then services||' −'||v_percent||'%' else services end,
   sale_date=case when public.is_admin() then b.booked_date else sale_date end
   where id=(v_result->'sale'->>'id')::bigint returning * into s;
  update public.bookings set status='done',performed_by=v_staff,performed_at=coalesce(performed_at,now())
   where id=b.id returning * into b;
  out_bookings:=out_bookings||jsonb_build_array(to_jsonb(b)); out_sales:=out_sales||jsonb_build_array(to_jsonb(s));
 end loop;
 return jsonb_build_object('bookings',out_bookings,'sales',out_sales,'already_paid',false);
end $$;
revoke all on function private.pay_visit(jsonb,jsonb) from public,anon;
grant execute on function private.pay_visit(jsonb,jsonb) to authenticated;

create or replace function public.pay_visit(p_lines jsonb, p_sale jsonb)
returns jsonb language sql security invoker set search_path='' as $$select private.pay_visit(p_lines,p_sale)$$;
revoke all on function public.pay_visit(jsonb,jsonb) from public,anon;
grant execute on function public.pay_visit(jsonb,jsonb) to authenticated;
