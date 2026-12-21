-- Нэг удаагийн 100 000₮ гишүүнчлэл: pay once, then services are 0₮.
-- Run against a database with setup.sql and every migration applied:
--   psql -v ON_ERROR_STOP=1 -f scripts/test-membership.sql   (rolls back)
begin;
insert into auth.users(id, email) values ('00000000-0000-0000-0000-0000000000a1', 'qa-desk@test.mn'), ('00000000-0000-0000-0000-0000000000a2', 'qa-admin@test.mn');
insert into public.profiles(id, email, role) values ('00000000-0000-0000-0000-0000000000a1', 'qa-desk@test.mn', 'staff'), ('00000000-0000-0000-0000-0000000000a2', 'qa-admin@test.mn', 'admin')
  on conflict (id) do update set role = excluded.role;
insert into public.staff(name, active, email) values ('QA Desk', true, 'qa-desk@test.mn');
do $$
declare
  emp bigint := (select id from public.staff where user_id = '00000000-0000-0000-0000-0000000000a1');
  cryo public.services%rowtype; led public.services%rowtype;
  m jsonb; o jsonb; s public.sales%rowtype; failed boolean; req uuid := gen_random_uuid();
begin
  select * into cryo from public.services where slug = 'cryocabin' and price > 0 and category is distinct from 'legacy-import' order by id limit 1;
  select * into led from public.services where id <> cryo.id and price > 0 and category is distinct from 'legacy-import' order by id limit 1;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
  execute 'set local role authenticated';

  -- before paying: normal price
  o := public.order_create(jsonb_build_object('request_id', gen_random_uuid(), 'staff_id', emp, 'customer_name', 'QA Гишүүн', 'phone', '9911 0001',
         'lines', jsonb_build_array(jsonb_build_object('service_id', cryo.id, 'units', 1)), 'payment', jsonb_build_object('cash', cryo.price, 'member', true)));
  if (o->>'total')::bigint <> cryo.price or (o->>'paid')::bigint <> cryo.price then raise exception 'non-member should pay full price: %', o; end if;

  -- wrong amount is refused
  failed := false;
  begin perform public.membership_join(jsonb_build_object('request_id', gen_random_uuid(), 'staff_id', emp, 'phone', '99110001', 'payment', jsonb_build_object('cash', 50000)));
  exception when raise_exception then failed := true; end;
  if not failed then raise exception 'partial membership fee accepted'; end if;

  -- pay 100 000 once (split), retry is idempotent
  m := public.membership_join(jsonb_build_object('request_id', req, 'staff_id', emp, 'phone', '99110001', 'payment', jsonb_build_object('cash', 40000, 'khan', 60000)));
  if (m->>'fee')::bigint <> 100000 or m->>'status' <> 'active' then raise exception 'join failed: %', m; end if;
  perform public.membership_join(jsonb_build_object('request_id', req, 'staff_id', emp, 'phone', '99110001', 'payment', jsonb_build_object('cash', 100000)));
  if (select count(*) from public.customer_memberships where customer_id = (m->>'customer_id')::bigint) <> 1 then raise exception 'retry made a second membership'; end if;
  select * into s from public.sales where id = (m->>'sale_id')::bigint;
  if s.cash <> 40000 or s.khan <> 60000 or s.services not like 'Гишүүнчлэл%' then raise exception 'membership sale row wrong'; end if;

  -- a second membership for the same person is refused
  failed := false;
  begin perform public.membership_join(jsonb_build_object('request_id', gen_random_uuid(), 'staff_id', emp, 'customer_id', m->>'customer_id', 'payment', jsonb_build_object('cash', 100000)));
  exception when raise_exception then failed := true; end;
  if not failed then raise exception 'double membership accepted'; end if;

  -- afterwards: services are free, even if the page sent prices, a discount or a payment
  o := public.order_create(jsonb_build_object('request_id', gen_random_uuid(), 'staff_id', emp, 'customer_id', m->>'customer_id', 'customer_name', 'x',
         'lines', jsonb_build_array(jsonb_build_object('service_id', cryo.id, 'units', 2, 'unit_price', cryo.price), jsonb_build_object('service_id', led.id, 'units', 1)),
         'discount_type', 'percent', 'discount_value', 10, 'discount_reason', 'x', 'payment', jsonb_build_object('cash', 5000)));
  if (o->>'total')::bigint <> 0 or (o->>'subtotal')::bigint <> 0 or o->>'status' <> 'paid' or (o->>'paid')::bigint <> 0 then raise exception 'member order not free: %', o; end if;
  if exists (select 1 from jsonb_array_elements(o->'lines') l where (l->>'unit_price')::bigint <> 0) then raise exception 'line price not zero'; end if;
  -- the visit is still in sales with 0₮ and device counts
  select * into s from public.sales where source_key = 'order-payment:' || (o->>'request_id');
  if not found or s.total <> 0 or s.cryo_cabin <> 2 or s.note not like '%Гишүүн — үнэгүй%' then raise exception 'free visit not logged: %', to_jsonb(s); end if;

  -- found by phone too (no customer_id)
  o := public.order_create(jsonb_build_object('request_id', gen_random_uuid(), 'staff_id', emp, 'customer_name', 'QA Гишүүн', 'phone', '+976 99110001',
         'lines', jsonb_build_array(jsonb_build_object('service_id', led.id, 'units', 1))));
  if (o->>'total')::bigint <> 0 then raise exception 'member by phone not free'; end if;

  -- a group or organisation order is priced as before
  o := public.order_create(jsonb_build_object('request_id', gen_random_uuid(), 'staff_id', emp, 'customer_id', m->>'customer_id', 'people', 3,
         'lines', jsonb_build_array(jsonb_build_object('service_id', led.id, 'units', 1))));
  if (o->>'total')::bigint <> led.price * 3 then raise exception 'group order should not be free'; end if;

  -- a balance payment can't sneak a zero "member" payment in
  failed := false;
  begin perform public.order_pay(jsonb_build_object('request_id', gen_random_uuid(), 'staff_id', emp, 'order_id', o->>'id', 'payment', jsonb_build_object('member', true)));
  exception when raise_exception then failed := true; end;
  if not failed then raise exception 'empty member payment accepted'; end if;

  -- staff can't cancel; admin can, then prices are back
  failed := false;
  begin perform public.membership_cancel((m->>'id')::bigint, 'буцаалт'); exception when insufficient_privilege then failed := true; end;
  if not failed then raise exception 'staff cancelled a membership'; end if;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', true);
  perform public.membership_cancel((m->>'id')::bigint, 'буцаалт');
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
  o := public.order_create(jsonb_build_object('request_id', gen_random_uuid(), 'staff_id', emp, 'customer_id', m->>'customer_id',
         'lines', jsonb_build_array(jsonb_build_object('service_id', led.id, 'units', 1))));
  if (o->>'total')::bigint <> led.price then raise exception 'cancelled member still free'; end if;

  -- anon can't join
  execute 'set local role anon';
  failed := false;
  begin perform public.membership_join('{}'); exception when insufficient_privilege then failed := true; end;
  if not failed then raise exception 'anon reached membership_join'; end if;
  raise notice 'membership tests passed';
end $$;
rollback;
