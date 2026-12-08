-- Explicit ordinary-service receivable ledger. No data migration or historical invoice reinterpretation.
begin;
create table private.cryo_service_receivables (
 id bigint generated always as identity primary key,
 booking_id bigint not null unique references public.bookings(id) on delete restrict,
 booking_ref text not null,
 customer_label text not null,
 booking_date date not null,
 opened_on date not null,
 amount bigint not null check (amount between 1 and 2147483647),
 payer_type text not null default 'person' check(payer_type in ('person','organization')),
 payer_label text, invoice_ref text,
 check((payer_type='person' and payer_label is null and invoice_ref is null)
    or (payer_type='organization' and payer_label is not null and invoice_ref is not null))
);
create unique index cryo_org_invoice_reference_once on private.cryo_service_receivables(lower(payer_label),lower(invoice_ref))
where payer_type='organization';
create table private.cryo_receivable_events (
 id bigint generated always as identity primary key,
 receivable_id bigint not null references private.cryo_service_receivables(id) on delete restrict,
 request_id uuid not null unique,
 action text not null check (action in ('open','collect','refund')),
 event_date date not null,
 recorded_at timestamptz not null default clock_timestamp(),
 recorded_by uuid not null,
 staff_id bigint references public.staff(id) on delete restrict,
 collection_id bigint references private.cryo_receivable_events(id) on delete restrict,
 cash bigint not null check (cash between 0 and 2147483647),
 khan bigint not null check (khan between 0 and 2147483647),
 golomt bigint not null check (golomt between 0 and 2147483647),
 amount bigint not null check (amount between 1 and 2147483647),
 balance_after bigint not null check (balance_after >= 0),
 reason text,
 request_payload jsonb not null,
 check (
  (action='open' and collection_id is null and cash+khan+golomt=0 and reason is null)
  or (action='collect' and collection_id is null and cash+khan+golomt=amount and reason is null)
  or (action='refund' and collection_id is not null and cash+khan+golomt=amount and length(trim(reason)) between 1 and 300)
 )
);
create unique index cryo_receivable_one_open on private.cryo_receivable_events(receivable_id) where action='open';
create index cryo_receivable_events_claim_day on private.cryo_receivable_events(receivable_id,event_date,id);
create index cryo_receivable_events_day on private.cryo_receivable_events(event_date);
create index cryo_receivable_events_source on private.cryo_receivable_events(collection_id) where collection_id is not null;
alter table private.cryo_service_receivables enable row level security;
alter table private.cryo_receivable_events enable row level security;
revoke all on private.cryo_service_receivables, private.cryo_receivable_events from public, anon, authenticated;

create function private.cryo_receivable_immutable() returns trigger
language plpgsql set search_path='' as $$
begin raise exception 'Авлагын бүртгэлийг засах, устгах боломжгүй' using errcode='55000'; end;
$$;
revoke all on function private.cryo_receivable_immutable() from public,anon,authenticated;
create trigger cryo_claim_immutable before update or delete or truncate on private.cryo_service_receivables
for each statement execute function private.cryo_receivable_immutable();
create trigger cryo_event_immutable before update or delete or truncate on private.cryo_receivable_events
for each statement execute function private.cryo_receivable_immutable();

-- Closing a standard booking through the legacy checkout and opening a new
-- receivable are mutually exclusive, including direct writes to linked sales.
create function private.cryo_guard_receivable_sale() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.booking_id is null then return new; end if;
 perform 1 from public.bookings where id=new.booking_id for update;
 if exists(select 1 from private.cryo_service_receivables r where r.booking_id=new.booking_id) then
  raise exception 'Энэ захиалгын төлбөрийг авлагын бүртгэлээс хийнэ үү' using errcode='23514';
 end if;
 return new;
end;
$$;
revoke all on function private.cryo_guard_receivable_sale() from public,anon,authenticated;
create trigger cryo_guard_receivable_sale before insert or update of booking_id on public.sales
for each row execute function private.cryo_guard_receivable_sale();

create function private.cryo_guard_receivable_booking() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from private.cryo_service_receivables r where r.booking_id=old.id) then
  if new.status is distinct from old.status or new.payment_status is distinct from old.payment_status
   or new.booking_kind is distinct from old.booking_kind or new.package_contract_id is distinct from old.package_contract_id
   or new.service_id is distinct from old.service_id or new.booked_date is distinct from old.booked_date
   or new.starts_at is distinct from old.starts_at or new.deposit is distinct from old.deposit
   or new.team_id is distinct from old.team_id or new.customer_name is distinct from old.customer_name
   or new.phone is distinct from old.phone or new.ref is distinct from old.ref
   or new.amount is distinct from old.amount then
   raise exception 'Авлагатай захиалгын үндсэн мэдээллийг өөрчлөхгүй' using errcode='23514';
  end if;
 end if;
 return new;
end;
$$;
revoke all on function private.cryo_guard_receivable_booking() from public,anon,authenticated;
create trigger z_cryo_guard_receivable_booking after update on public.bookings
for each row execute function private.cryo_guard_receivable_booking();

create function private.cryo_receivable_event_result(e private.cryo_receivable_events) returns jsonb
language sql immutable set search_path='' as $$
 select jsonb_build_object('event_id',e.id,'receivable_id',e.receivable_id,'action',e.request_payload->>'action',
  'amount',e.amount,'open_balance',e.balance_after,'event_date',e.event_date,'collection_id',e.collection_id)
$$;
revoke all on function private.cryo_receivable_event_result(private.cryo_receivable_events) from public,anon,authenticated;

create function private.cryo_receivable_event(p_event jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 v_actor uuid:=auth.uid(); v_staff bigint; v_request uuid; v_action text; v_today date;
 v_booking public.bookings%rowtype;
 v_claim private.cryo_service_receivables%rowtype;
 v_old private.cryo_receivable_events%rowtype; v_receipt private.cryo_receivable_events%rowtype;
 v_left bigint; v_amount bigint; v_price bigint; v_cash bigint:=0; v_khan bigint:=0; v_golomt bigint:=0;
 v_refund_cash bigint; v_refund_khan bigint; v_refund_golomt bigint;
 v_channel text; v_value numeric; v_reason text; v_payer text; v_invoice text;
begin
 if jsonb_typeof(p_event) is distinct from 'object' then raise exception 'Авлагын хүсэлт буруу'; end if;
 v_staff:=nullif(p_event->>'staff_id','')::bigint;
 perform private.require_cryo_staff(v_staff);
 v_action:=p_event->>'action';
 if v_action is null or v_action not in ('open','open_collect','open_organization','collect','refund') then raise exception 'Авлагын үйлдэл буруу'; end if;
 if v_action='open_organization' then
  if not public.is_admin() then raise exception 'Байгууллагын авлагыг админ баталгаажуулна' using errcode='42501'; end if;
  v_payer:=nullif(regexp_replace(trim(p_event->>'payer_label'),'[[:space:]]+',' ','g'),'');
  v_invoice:=nullif(trim(p_event->>'invoice_ref'),'');
  if v_payer is null or char_length(v_payer)>150 or v_invoice is null or char_length(v_invoice)>100 then
   raise exception 'Байгууллага ба нэхэмжлэхийн баримтын дугаар шаардлагатай';
  end if;
 end if;
 if v_action='refund' and not public.is_admin() then raise exception 'Буцаалт хийх админ эрх шаардлагатай' using errcode='42501'; end if;
 v_request:=nullif(p_event->>'request_id','')::uuid;
 if v_request is null then raise exception 'Хүсэлтийн дугаар шаардлагатай'; end if;
 if exists (
   select 1 from jsonb_object_keys(p_event) as k
   where k <> all (
    case v_action when 'open' then array['action','request_id','staff_id','booking_id']
    when 'open_organization' then array['action','request_id','staff_id','booking_id','payer_label','invoice_ref']
    when 'open_collect' then array['action','request_id','staff_id','booking_id','cash','khan','golomt']
    when 'collect' then array['action','request_id','staff_id','receivable_id','cash','khan','golomt']
    else array['action','request_id','staff_id','collection_id','cash','khan','golomt','reason'] end
   )
 ) then raise exception 'Авлагын хүсэлтийн талбар буруу'; end if;

 -- Serialize duplicate request IDs even across different target bookings.
 perform pg_advisory_xact_lock(hashtextextended(v_request::text,894099102310::bigint));
 select * into v_old from private.cryo_receivable_events where request_id=v_request;
 if found then
  if v_old.recorded_by is distinct from v_actor or v_old.request_payload is distinct from p_event then
   raise exception 'Энэ хүсэлтийн дугаарыг өөр бүртгэлд ашигласан' using errcode='23505';
  end if;
  return private.cryo_receivable_event_result(v_old);
 end if;

 if v_action not in ('open','open_organization') then
  foreach v_channel in array array['cash','khan','golomt'] loop
   if p_event ? v_channel and jsonb_typeof(p_event->v_channel) <> 'number' then raise exception 'Төлбөрийн дүн бүхэл тоо байна'; end if;
   v_value:=coalesce((p_event->>v_channel)::numeric,0);
   if v_value<>trunc(v_value) or v_value<0 or v_value>2147483647 then raise exception 'Төлбөрийн дүн буруу'; end if;
   if v_channel='cash' then v_cash:=v_value; elsif v_channel='khan' then v_khan:=v_value; else v_golomt:=v_value; end if;
  end loop;
  v_amount:=v_cash+v_khan+v_golomt;
  if v_amount not between 1 and 2147483647 then raise exception 'Төлбөрийн дүн буруу'; end if;
 end if;

 if v_action in ('open','open_collect','open_organization') then
  select * into v_booking from public.bookings where id=(p_event->>'booking_id')::bigint for update;
  if not found then raise exception 'Захиалга олдсонгүй'; end if;
  v_today:=(clock_timestamp() at time zone 'Asia/Ulaanbaatar')::date;
  if v_booking.status is distinct from 'done' or v_booking.payment_status is distinct from 'pending'
   or coalesce(v_booking.booking_kind,'standard')<>'standard' or v_booking.package_contract_id is not null
   or v_booking.team_id is not null or coalesce(v_booking.deposit,0)<>0
   or v_booking.booked_date is null or v_booking.booked_date>v_today then raise exception 'Зөвхөн энгийн, төлөлтгүй, дууссан үйлчилгээг авлага болгоно'; end if;
  if exists(select 1 from public.sales s where s.booking_id=v_booking.id)
   or exists(select 1 from private.cryo_service_receivables r where r.booking_id=v_booking.id) then
   raise exception 'Захиалгад төлөлт эсвэл авлага аль хэдийн бүртгэгдсэн' using errcode='23505';
  end if;
  select s.price into v_price from public.services s where s.id=v_booking.service_id and s.active;
  if v_price is null or v_price<1 or v_price>2147483647 then raise exception 'Үйлчилгээний баталгаатай үнэ олдсонгүй'; end if;
  if coalesce(v_booking.amount,0) not in (0,v_price) then raise exception 'Захиалгын үнэ одоогийн үнэтэй зөрж байна'; end if;
  if v_booking.booked_date<v_today
   and (v_action='open_collect' or not public.is_admin() or coalesce(v_booking.amount,0)<>v_price) then
   raise exception 'Өмнөх өдрийн захиалгын үнийг админ баталгаажуулах шаардлагатай';
  end if;
  if v_action='open_collect' and v_amount>v_price then raise exception 'Төлбөр үйлчилгээний үнээс их байна'; end if;
  insert into private.cryo_service_receivables(booking_id,booking_ref,customer_label,booking_date,opened_on,amount,payer_type,payer_label,invoice_ref)
    values(v_booking.id,v_booking.ref,v_booking.customer_name,v_booking.booked_date,v_today,v_price,
      case when v_action='open_organization' then 'organization' else 'person' end,v_payer,v_invoice) returning * into v_claim;
  v_left:=v_price;
 else
  if v_action='collect' then
   select * into v_claim from private.cryo_service_receivables where id=(p_event->>'receivable_id')::bigint for update;
  else
   select * into v_receipt from private.cryo_receivable_events where id=(p_event->>'collection_id')::bigint and action='collect';
   if not found then raise exception 'Эх төлөлтийн баримт олдсонгүй'; end if;
   v_reason:=nullif(trim(p_event->>'reason'),'');
   if v_reason is null or char_length(v_reason)>300 then raise exception 'Буцаалтын шалтгаан бичнэ үү (300 тэмдэгт хүртэл)'; end if;
   select * into v_claim from private.cryo_service_receivables where id=v_receipt.receivable_id for update;
  end if;
  if not found then raise exception 'Авлага олдсонгүй'; end if;
  v_today:=(clock_timestamp() at time zone 'Asia/Ulaanbaatar')::date;
  select v_claim.amount+coalesce(sum(case when e.action='collect' then -e.amount when e.action='refund' then e.amount else 0 end),0)
   into v_left from private.cryo_receivable_events e where e.receivable_id=v_claim.id;
  if v_action='collect' then
   if v_amount>v_left then raise exception 'Төлбөр авлагын үлдэгдлээс их байна'; end if;
   v_left:=v_left-v_amount;
  else
   select coalesce(sum(e.cash),0),coalesce(sum(e.khan),0),coalesce(sum(e.golomt),0)
    into v_refund_cash,v_refund_khan,v_refund_golomt from private.cryo_receivable_events e where e.collection_id=v_receipt.id;
   if v_cash>v_receipt.cash-v_refund_cash or v_khan>v_receipt.khan-v_refund_khan or v_golomt>v_receipt.golomt-v_refund_golomt then
    raise exception 'Буцаалт эх төлөлтийн буцаах боломжтой дүнгээс их байна';
   end if;
   v_left:=v_left+v_amount;
  end if;
  if v_left<0 or v_left>v_claim.amount then raise exception 'Авлагын нийлбэр зөрүүтэй'; end if;
 end if;

 if v_action in ('open','open_organization') then v_amount:=v_price; end if;
 if v_action='open_collect' then
  -- The original client request ID belongs to the collection, so a retry returns its receipt.
  insert into private.cryo_receivable_events(receivable_id,request_id,action,event_date,recorded_by,staff_id,cash,khan,golomt,amount,balance_after,request_payload)
   values(v_claim.id,gen_random_uuid(),'open',v_today,v_actor,v_staff,0,0,0,v_price,v_price,jsonb_build_object('action','open'));
  v_left:=v_price-v_amount;
 end if;
 insert into private.cryo_receivable_events(receivable_id,request_id,action,event_date,recorded_by,staff_id,collection_id,cash,khan,golomt,amount,balance_after,reason,request_payload)
  values(v_claim.id,v_request,case when v_action='open_collect' then 'collect' when v_action='open_organization' then 'open' else v_action end,v_today,v_actor,v_staff,v_receipt.id,v_cash,v_khan,v_golomt,v_amount,v_left,v_reason,p_event) returning * into v_old;
 return private.cryo_receivable_event_result(v_old);
end;
$$;
revoke all on function private.cryo_receivable_event(jsonb) from public,anon,authenticated;
grant execute on function private.cryo_receivable_event(jsonb) to authenticated;
create function public.cryo_receivable_event(p_event jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select private.cryo_receivable_event(p_event) $$;
revoke all on function public.cryo_receivable_event(jsonb) from public,anon,authenticated;
grant execute on function public.cryo_receivable_event(jsonb) to authenticated;

create function private.cryo_receivable_day(p_day date,p_staff_id bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_cash numeric; v_khan numeric; v_golomt numeric; r_cash numeric; r_khan numeric; r_golomt numeric;
 v_opened numeric; v_balance numeric;
begin
 perform private.require_cryo_staff(p_staff_id);
 if p_day is null then raise exception 'Огноо шаардлагатай'; end if;
 select coalesce(sum(cash) filter (where action='collect'),0),
  coalesce(sum(khan) filter (where action='collect'),0),coalesce(sum(golomt) filter (where action='collect'),0),
  coalesce(sum(cash) filter (where action='refund'),0),
  coalesce(sum(khan) filter (where action='refund'),0),coalesce(sum(golomt) filter (where action='refund'),0),
  coalesce(sum(amount) filter (where action='open'),0)
 into v_cash,v_khan,v_golomt,r_cash,r_khan,r_golomt,v_opened
 from private.cryo_receivable_events where event_date=p_day and (p_staff_id is null or staff_id=p_staff_id);
 select coalesce(sum(case when e.action='collect' then -e.amount else e.amount end),0)
 into v_balance from private.cryo_receivable_events e where e.event_date<=p_day
  and (p_staff_id is null or exists(select 1 from private.cryo_receivable_events opened
    where opened.receivable_id=e.receivable_id and opened.action='open' and opened.staff_id=p_staff_id));
 return jsonb_build_object('day',p_day,'cash',v_cash,'khan',v_khan,'golomt',v_golomt,
  'refund_cash',r_cash,'refund_khan',r_khan,'refund_golomt',r_golomt,
  'net_collected',v_cash+v_khan+v_golomt-r_cash-r_khan-r_golomt,'opened_amount',v_opened,'open_amount',v_balance);
end;
$$;
revoke all on function private.cryo_receivable_day(date,bigint) from public,anon,authenticated;
grant execute on function private.cryo_receivable_day(date,bigint) to authenticated;
create function public.cryo_receivable_day(p_day date,p_staff_id bigint) returns jsonb
language sql security invoker set search_path='' as $$ select private.cryo_receivable_day(p_day,p_staff_id) $$;
revoke all on function public.cryo_receivable_day(date,bigint) from public,anon,authenticated;
grant execute on function public.cryo_receivable_day(date,bigint) to authenticated;

create function private.cryo_receivable_list(p_staff_id bigint,p_booking_ids bigint[],p_limit integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_result jsonb;
begin
 perform private.require_cryo_staff(p_staff_id);
 if p_booking_ids is not null and cardinality(p_booking_ids)>100 then raise exception '100 хүртэл захиалга сонгоно уу'; end if;
 if p_limit is null or p_limit not between 1 and 100 then raise exception '1–100 бүртгэл сонгоно уу'; end if;
 select coalesce(jsonb_agg(x.item order by x.is_open desc,x.id desc),'[]'::jsonb) into v_result
 from (
  select ranked.id,ranked.open_amount>0 as is_open,
   jsonb_build_object('receivable_id',ranked.id,'booking_id',ranked.booking_id,'booking_ref',ranked.booking_ref,
    'customer_label',ranked.customer_label,'opened_on',ranked.opened_on,'booking_date',ranked.booking_date,
    'amount',ranked.amount,'open_amount',ranked.open_amount,'payer_type',ranked.payer_type,'payer_label',ranked.payer_label,
    'invoice_ref',case when public.is_admin() then ranked.invoice_ref else null end,'collections',(
     select coalesce(jsonb_agg(sub.item order by sub.id desc),'[]'::jsonb) from (
      select e.id,jsonb_build_object('collection_id',e.id,'event_date',e.event_date,'cash',e.cash,'khan',e.khan,'golomt',e.golomt,
       'refundable_cash',e.cash-coalesce(sum(f.cash),0),'refundable_khan',e.khan-coalesce(sum(f.khan),0),
       'refundable_golomt',e.golomt-coalesce(sum(f.golomt),0)) as item
      from private.cryo_receivable_events e left join private.cryo_receivable_events f on f.collection_id=e.id
      where e.receivable_id=ranked.id and e.action='collect' and (public.is_admin() or e.staff_id=p_staff_id) group by e.id order by e.id desc limit 20
     ) sub
    )) as item
  from (
   select c.*,coalesce(last_event.balance_after,c.amount) as open_amount
   from private.cryo_service_receivables c
   left join lateral (select e.balance_after from private.cryo_receivable_events e where e.receivable_id=c.id order by e.id desc limit 1) last_event on true
   where p_booking_ids is null or c.booking_id=any(p_booking_ids)
   order by (coalesce(last_event.balance_after,c.amount)>0) desc,c.id desc limit p_limit
  ) ranked
 ) x;
 return v_result;
end;
$$;
revoke all on function private.cryo_receivable_list(bigint,bigint[],integer) from public,anon,authenticated;
grant execute on function private.cryo_receivable_list(bigint,bigint[],integer) to authenticated;
create function public.cryo_receivable_list(p_staff_id bigint,p_booking_ids bigint[] default null,p_limit integer default 50) returns jsonb
language sql security invoker set search_path='' as $$ select private.cryo_receivable_list(p_staff_id,p_booking_ids,p_limit) $$;
revoke all on function public.cryo_receivable_list(bigint,bigint[],integer) from public,anon,authenticated;
grant execute on function public.cryo_receivable_list(bigint,bigint[],integer) to authenticated;
commit;
