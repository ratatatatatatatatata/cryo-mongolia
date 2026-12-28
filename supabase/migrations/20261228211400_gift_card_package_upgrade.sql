-- Gift card redemption for a fully paid package: gift credit is not new revenue.
-- Keep the gift transaction, package contract, difference and event in one transaction.
alter table public.gift_card_uses
 add column if not exists package_contract_id bigint references public.customer_package_contracts(id) on delete restrict;
create unique index if not exists gift_card_uses_package_contract_idx
 on public.gift_card_uses(package_contract_id) where package_contract_id is not null;

create or replace function private.upgrade_gift_card_package(p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 employee bigint:=nullif(p->>'staff_id','')::bigint; req uuid:=nullif(p->>'request_id','')::uuid;
 card public.gift_cards%rowtype; pkg public.packages%rowtype; cust public.customers%rowtype;
 u public.gift_card_uses%rowtype; c public.customer_package_contracts%rowtype;
 s public.sales%rowtype; prior_event public.package_account_events%rowtype;
 spent bigint; credit bigint; extra bigint; units integer; method text:=nullif(p->>'extra_method','');
 day date:=(now() at time zone 'Asia/Ulaanbaatar')::date; result jsonb;
 card_phone text; note_text text:=nullif(btrim(p->>'note'),'');
begin
 perform private.require_cryo_staff(employee);
 if req is null then raise exception 'Бүртгэлийн дугаар шаардлагатай'; end if;
 perform pg_advisory_xact_lock(hashtextextended('gift-package:'||req::text,0));
 select * into prior_event from public.package_account_events where request_id=req;
 if found then
  if prior_event.created_by<>auth.uid() or prior_event.action<>'gift_upgrade'
   or prior_event.detail->>'card_id' is distinct from p->>'card_id'
   or prior_event.detail#>>'{contract,package_id}' is distinct from p->>'package_id'
   or prior_event.detail#>>'{contract,customer_id}' is distinct from p->>'customer_id'
   then raise exception 'Энэ бүртгэлийн дугаар өөр үйлдэлтэй холбоотой' using errcode='42501'; end if;
  return prior_event.detail;
 end if;
 select * into card from public.gift_cards where id=(p->>'card_id')::bigint for update;
 if not found or card.archived_at is not null then raise exception 'Идэвхтэй Gift card олдсонгүй'; end if;
 select * into pkg from public.packages where id=(p->>'package_id')::bigint and active and archived_at is null for share;
 if not found or pkg.price is null or pkg.price<=0 or jsonb_typeof(pkg.service_units) is distinct from 'array'
  then raise exception 'Үнэ болон оролттой идэвхтэй багц сонгоно уу'; end if;
 select coalesce(sum((x->>'units')::int),0) into units from jsonb_array_elements(pkg.service_units) x;
 if units<=0 then raise exception 'Оролтын тоо тохируулсан багц сонгоно уу'; end if;
 select * into cust from public.customers where id=(p->>'customer_id')::bigint;
 if not found then raise exception 'Gift card авсан үйлчлүүлэгчээ сонгоно уу'; end if;
 card_phone:=regexp_replace(coalesce(card.recipient_phone,''),'[^0-9]','','g');
 if length(card_phone)=8 and card_phone<>'00000000' then
  if cust.phone is distinct from card_phone then raise exception 'Gift card авсан хүний утас зөрж байна'; end if;
 elsif lower(btrim(regexp_replace(cust.full_name,'\s+',' ','g'))) is distinct from lower(btrim(regexp_replace(card.recipient_name,'\s+',' ','g'))) then
  raise exception 'Gift card авсан хүний нэр зөрж байна';
 end if;
 select coalesce(sum(amount),0) into spent from public.gift_card_uses where card_id=card.id;
 if card.amount-spent<=0 then raise exception 'Gift card-ын үлдэгдэл дууссан'; end if;
 credit:=least(card.amount-spent,pkg.price); extra:=pkg.price-credit;
 if (p->>'expected_credit')::numeric is distinct from credit::numeric or
    (p->>'expected_price')::numeric is distinct from pkg.price::numeric or
    (p->>'expected_extra')::numeric is distinct from extra::numeric
    then raise exception 'Үнэ эсвэл картын үлдэгдэл өөрчлөгдлөө. Дахин ачаалж шалгана уу'; end if;
 if extra>0 and (method is null or method not in ('golomt','khan','cash','barter')) then
  raise exception 'Зөрүү төлөх хэлбэрээ сонгоно уу'; end if;
 if extra=0 then method:=null; end if;
 -- opening_paid is the already-settled credit, not an additional sale; package
 -- checkout and existing balance/change calculations therefore retain the credit.
 insert into public.customer_package_contracts(customer_id,customer_label,package_id,package_label,purchased_on,total_units,status,source_key,service_units,created_by,agreed_price,opening_paid,notes)
 values(cust.id,cust.full_name,pkg.id,pkg.name,day,units,'active','gift-card-package:'||req,pkg.service_units,auth.uid(),pkg.price,credit,
  left('Gift card '||card.code||' — суутгал '||credit||'₮, зөрүү '||extra||'₮. '||coalesce(note_text,''),1000))
 returning * into c;
 insert into public.sales(sale_date,customer_id,customer_name,phone,services,staff_id,therapist,golomt,khan,cash,barter,gift_card,source,source_key,created_by,note,package_contract_id,quoted_price)
 values(day,cust.id,cust.full_name,cust.phone,'Багц: '||pkg.name,employee,(select name from public.staff where id=employee),
  case when method='golomt' then extra else 0 end,case when method='khan' then extra else 0 end,
  case when method='cash' then extra else 0 end,case when method='barter' then extra else 0 end,
  credit,'manual','gift-card-package-payment:'||req,auth.uid(),
  'Gift card '||card.code||' суутгал '||credit||'₮ · зөрүү '||extra||'₮',c.id,pkg.price) returning * into s;
 insert into public.gift_card_uses(card_id,used_on,amount,service,note,staff_id,request_id,created_by,extra_amount,extra_method,sale_id,package_contract_id)
 values(card.id,day,credit,'Багц: '||pkg.name,note_text,employee,req,auth.uid(),extra,method,s.id,c.id) returning * into u;
 result:=jsonb_build_object('card_id',card.id,'use',to_jsonb(u),'contract',to_jsonb(c),'sale',to_jsonb(s),
    'credit',credit,'extra',extra,'balance',card.amount-spent-credit,'package_balance',0);
 insert into public.package_account_events(request_id,contract_id,action,detail,created_by)
 values(req,c.id,'gift_upgrade',result,auth.uid());
 return result;
end $$;
revoke all on function private.upgrade_gift_card_package(jsonb) from public,anon;
grant execute on function private.upgrade_gift_card_package(jsonb) to authenticated;
create or replace function public.upgrade_gift_card_package(p jsonb) returns jsonb
language sql security invoker set search_path='' as $$select private.upgrade_gift_card_package(p)$$;
revoke all on function public.upgrade_gift_card_package(jsonb) from public,anon;
grant execute on function public.upgrade_gift_card_package(jsonb) to authenticated;

-- A standalone "undo gift usage" must not restore the card while leaving a
-- fully paid package and its rights active. Reversal needs its own accounting workflow.
create or replace function private.protect_gift_package_use() returns trigger
language plpgsql set search_path='' as $$
begin
 if old.package_contract_id is not null then raise exception 'Багцад шилжүүлсэн Gift card-ыг тусад нь буцаах боломжгүй'; end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function private.protect_gift_package_use() from public,anon,authenticated;
drop trigger if exists protect_gift_package_use on public.gift_card_uses;
create trigger protect_gift_package_use before delete or update on public.gift_card_uses
for each row execute function private.protect_gift_package_use();
-- Protect the linked payment from independent archiving/edits that would
-- desynchronize package payment calculation and card history.
create or replace function private.protect_gift_package_sale() returns trigger
language plpgsql set search_path='' as $$
begin
 if exists(select 1 from public.gift_card_uses where package_contract_id is not null and sale_id=old.id) then
  raise exception 'Gift card-аар авсан багцын төлбөрийг тусад нь өөрчлөх боломжгүй';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function private.protect_gift_package_sale() from public,anon,authenticated;
drop trigger if exists protect_gift_package_sale on public.sales;
create trigger protect_gift_package_sale before delete or update of archived_at,package_contract_id,golomt,khan,cash,invoice,barter,refund,gift_card,internal_amount on public.sales
for each row execute function private.protect_gift_package_sale();
