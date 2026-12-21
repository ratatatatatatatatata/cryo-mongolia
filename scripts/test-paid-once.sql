-- Анхны захиалгад 100 000₮, дараагийнх үнэгүй.
-- Run against a database with setup.sql and every migration applied:
--   psql -v ON_ERROR_STOP=1 -f scripts/test-paid-once.sql   (rolls back)
begin;
insert into auth.users(id, email) values ('00000000-0000-0000-0000-0000000000a1', 'qa-desk@test.mn'), ('00000000-0000-0000-0000-0000000000a2', 'qa-admin@test.mn');
insert into public.profiles(id, email, role) values ('00000000-0000-0000-0000-0000000000a1', 'qa-desk@test.mn', 'staff'), ('00000000-0000-0000-0000-0000000000a2', 'qa-admin@test.mn', 'admin')
  on conflict (id) do update set role = excluded.role;
insert into public.staff(name, active, email) values ('QA Desk', true, 'qa-desk@test.mn');
do $$
declare
  emp bigint := (select id from public.staff where user_id = '00000000-0000-0000-0000-0000000000a1');
  cryo public.services%rowtype; led public.services%rowtype;
  h jsonb; h2 jsonb; o jsonb; s public.sales%rowtype; m public.customer_memberships%rowtype; failed boolean; cid bigint;
  day text := to_char((now() at time zone 'Asia/Ulaanbaatar')::date + 3, 'YYYY-MM-DD');
begin
  select * into cryo from public.services where slug = 'cryocabin' and price > 0 and category is distinct from 'legacy-import' order by id limit 1;
  select * into led from public.services where id <> cryo.id and price > 0 and category is distinct from 'legacy-import' order by id limit 1;

  -- website, first booking: 100 000₮ by QPay
  execute 'set local role service_role';
  h := public.web_booking_hold(jsonb_build_object('category', 'devices', 'starts_at', day || 'T10:00:00+08:00', 'name', 'QA Анх', 'phone', '9911 0001'));
  if (h->>'amount')::int <> 100000 or (h->>'free')::boolean then raise exception 'first web booking should cost 100000: %', h; end if;
  -- not paid yet: the next booking is not free either (and is refused while one is pending)
  failed := false;
  begin perform public.web_booking_hold(jsonb_build_object('category', 'devices', 'starts_at', day || 'T12:00:00+08:00', 'name', 'QA Анх', 'phone', '99110001'));
  exception when raise_exception then failed := true; end;
  if not failed then raise exception 'second hold allowed while first unpaid'; end if;
  -- QPay pays
  perform public.web_booking_paid(h->>'ref', 100000, 'pay-1');
  perform public.web_booking_paid(h->>'ref', 100000, 'pay-1');  -- the callback and the page both report it
  execute 'reset role';
  select c.id into cid from public.customers c where c.phone = '99110001';
  select * into m from public.customer_memberships where customer_id = cid;
  if m.id is null or m.fee <> 100000 or m.qpay <> 100000 or m.web_ref <> h->>'ref' then raise exception 'payer not remembered'; end if;
  if (select count(*) from public.customer_memberships where customer_id = cid) <> 1 then raise exception 'remembered twice'; end if;
  if (select status from public.bookings where ref = h->>'ref') <> 'confirmed' then raise exception 'first booking not confirmed'; end if;
  -- next booking: free and confirmed at once, no QPay row
  execute 'set local role service_role';
  h2 := public.web_booking_hold(jsonb_build_object('category', 'massage', 'starts_at', day || 'T15:00:00+08:00', 'name', 'QA Анх', 'phone', '+976 99110001'));
  if (h2->>'amount')::int <> 0 or not (h2->>'free')::boolean or h2->>'booking_status' <> 'confirmed' then raise exception 'second web booking not free: %', h2; end if;
  execute 'reset role';
  if exists (select 1 from public.web_booking_payments where ref = h2->>'ref') then raise exception 'free booking opened a payment'; end if;
  -- someone else still pays
  execute 'set local role service_role';
  h := public.web_booking_hold(jsonb_build_object('category', 'devices', 'starts_at', day || 'T11:00:00+08:00', 'name', 'QA Өөр', 'phone', '99110002'));
  if (h->>'amount')::int <> 100000 then raise exception 'other customer got it free'; end if;
  execute 'reset role';

  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
  execute 'set local role authenticated';
  -- desk: a paid-once customer's services are 0₮, even if the page sent prices, a discount or a payment
  o := public.order_create(jsonb_build_object('request_id', gen_random_uuid(), 'staff_id', emp, 'customer_id', cid,
         'lines', jsonb_build_array(jsonb_build_object('service_id', cryo.id, 'units', 2, 'unit_price', cryo.price), jsonb_build_object('service_id', led.id, 'units', 1)),
         'discount_type', 'percent', 'discount_value', 10, 'discount_reason', 'x', 'payment', jsonb_build_object('cash', 5000)));
  if (o->>'total')::bigint <> 0 or o->>'status' <> 'paid' or (o->>'paid')::bigint <> 0 then raise exception 'paid-once order not free: %', o; end if;
  select * into s from public.sales where source_key = 'order-payment:' || (o->>'request_id');
  if not found or s.total <> 0 or s.cryo_cabin <> 2 or s.note not like '%100 000₮ төлсөн — үнэгүй%' then raise exception 'free visit not logged: %', to_jsonb(s); end if;
  -- found by phone too
  o := public.order_create(jsonb_build_object('request_id', gen_random_uuid(), 'staff_id', emp, 'customer_name', 'QA Анх', 'phone', '9911-0001',
         'lines', jsonb_build_array(jsonb_build_object('service_id', led.id, 'units', 1))));
  if (o->>'total')::bigint <> 0 then raise exception 'paid-once by phone not free'; end if;
  -- someone who never paid: normal price, and a fake "member" flag is ignored
  o := public.order_create(jsonb_build_object('request_id', gen_random_uuid(), 'staff_id', emp, 'customer_name', 'QA Шинэ', 'phone', '99110003',
         'lines', jsonb_build_array(jsonb_build_object('service_id', cryo.id, 'units', 1)), 'payment', jsonb_build_object('cash', cryo.price, 'member', true)));
  if (o->>'total')::bigint <> cryo.price or (o->>'paid')::bigint <> cryo.price then raise exception 'non-payer should pay full price: %', o; end if;
  -- a group order is priced as usual
  o := public.order_create(jsonb_build_object('request_id', gen_random_uuid(), 'staff_id', emp, 'customer_id', cid, 'people', 3,
         'lines', jsonb_build_array(jsonb_build_object('service_id', led.id, 'units', 1))));
  if (o->>'total')::bigint <> led.price * 3 then raise exception 'group order should not be free'; end if;
  failed := false;
  begin perform public.order_pay(jsonb_build_object('request_id', gen_random_uuid(), 'staff_id', emp, 'order_id', o->>'id', 'payment', jsonb_build_object('member', true)));
  exception when raise_exception then failed := true; end;
  if not failed then raise exception 'empty member payment accepted'; end if;
  -- staff can't undo; admin can, then prices are back
  failed := false;
  begin perform public.membership_cancel(m.id, 'буцаалт'); exception when insufficient_privilege then failed := true; end;
  if not failed then raise exception 'staff cancelled'; end if;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', true);
  perform public.membership_cancel(m.id, 'буцаалт');
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
  o := public.order_create(jsonb_build_object('request_id', gen_random_uuid(), 'staff_id', emp, 'customer_id', cid,
         'lines', jsonb_build_array(jsonb_build_object('service_id', led.id, 'units', 1))));
  if (o->>'total')::bigint <> led.price then raise exception 'cancelled still free'; end if;
  -- the browser can't reach the web functions
  failed := false;
  begin perform public.web_booking_hold('{}'); exception when insufficient_privilege then failed := true; end;
  if not failed then raise exception 'staff reached web_booking_hold'; end if;
  raise notice 'first-booking 100000 tests passed';
end $$;
rollback;
