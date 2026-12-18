-- Customer history: one call returns everything staff need on the customer page,
-- with no time limit, so old visits no longer look deleted.
--
-- Why records looked missing: staff can only read the sales rows they created
-- themselves (RLS), workbook-imported sales carry only a name (no customer_id,
-- often no phone), and bookings carry only a name and phone. The page matched on
-- customer_id alone. This function matches on customer_id, then phone, then a
-- Latin/Cyrillic-insensitive name key for rows that have neither, and says which.
begin;

-- Same rules as name-search.js nameKey(): Cyrillic → Latin, kh→h, zh→j, w→v,
-- y before a consonant or at the end → i, drop spaces and punctuation.
create or replace function private.name_key(p text) returns text
language plpgsql immutable parallel safe set search_path = '' as $$
declare
  v text := lower(normalize(coalesce(p, ''), NFKC));
  src text[] := array['ё','ц','ч','ш','щ','ю','я','а','б','в','г','д','е','ж','з','и','й','к','л','м','н','о','ө','п','р','с','т','у','ү','ф','х','ъ','ы','ь','э'];
  dst text[] := array['yo','ts','ch','sh','sh','yu','ya','a','b','v','g','d','e','j','z','i','i','k','l','m','n','o','o','p','r','s','t','u','u','f','h','','i','','e'];
  i int;
begin
  for i in 1 .. array_length(src, 1) loop
    v := replace(v, src[i], dst[i]);
  end loop;
  v := replace(replace(replace(v, 'kh', 'h'), 'zh', 'j'), 'w', 'v');
  v := regexp_replace(v, 'y(?=[bcdfghjklmnpqrstvz]|$)', 'i', 'g');
  return regexp_replace(v, '[[:space:].''’_-]+', '', 'g');
end $$;

create index if not exists sales_name_key_idx on public.sales (private.name_key(customer_name)) where archived_at is null;
create index if not exists sales_phone_norm_idx on public.sales (private.normalize_mn_phone(phone)) where archived_at is null;
create index if not exists bookings_phone_norm_idx on public.bookings (private.normalize_mn_phone(phone));
create index if not exists bookings_name_key_idx on public.bookings (private.name_key(customer_name));
create index if not exists contracts_label_key_idx on public.customer_package_contracts (private.name_key(customer_label));

create or replace function private.customer_history(p_customer_id bigint)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c public.customers;
  v_phone text;
  v_key text;
  v_today date := (now() at time zone 'Asia/Ulaanbaatar')::date;
  v_bookings jsonb; v_sales jsonb; v_contracts jsonb; v_orders jsonb; v_recv jsonb;
  v_visits int; v_first date; v_last date; v_paid bigint; v_balance bigint; v_next jsonb;
  v_services jsonb;
begin
  if not public.is_cryo_employee() then
    raise exception 'Ажилтны эрх шаардлагатай.' using errcode = '42501';
  end if;
  select * into c from public.customers where id = p_customer_id;
  if not found then raise exception 'Үйлчлүүлэгч олдсонгүй.' using errcode = 'P0002'; end if;
  v_phone := nullif(private.normalize_mn_phone(c.phone), '');
  v_key := nullif(private.name_key(c.full_name), '');

  -- Bookings: phone first; a name match only for bookings with no phone.
  with b as (
    select bk.*, case when v_phone is not null and private.normalize_mn_phone(bk.phone) = v_phone then 'phone' else 'name' end as matched_by
    from public.bookings bk
    where (v_phone is not null and private.normalize_mn_phone(bk.phone) = v_phone)
       or (v_key is not null and coalesce(private.normalize_mn_phone(bk.phone), '') = '' and private.name_key(bk.customer_name) = v_key)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', b.id, 'ref', b.ref, 'date', coalesce((b.starts_at at time zone 'Asia/Ulaanbaatar')::date, b.booked_date),
           'time', coalesce(to_char(b.starts_at at time zone 'Asia/Ulaanbaatar', 'HH24:MI'), b.booked_time),
           'service', b.service, 'package', b.package, 'status', b.status, 'source', b.source,
           'amount', b.amount, 'deposit', b.deposit, 'payment_status', b.payment_status,
           'package_contract_id', b.package_contract_id, 'note', b.note, 'arrived', b.arrived_at is not null, 'matched_by', b.matched_by,
           'created_at', b.created_at)
         order by coalesce(b.starts_at, b.booked_date::timestamptz) desc, b.id desc), '[]'::jsonb)
    into v_bookings from b;

  -- Sales (visits and money), including rows other staff entered and workbook imports.
  with s as (
    select sa.*, case when sa.customer_id = c.id then 'id'
                      when v_phone is not null and private.normalize_mn_phone(sa.phone) = v_phone then 'phone'
                      else 'name' end as matched_by
    from public.sales sa
    where sa.archived_at is null
      and (sa.customer_id = c.id
        or (v_phone is not null and private.normalize_mn_phone(sa.phone) = v_phone and (sa.customer_id is null or sa.customer_id = c.id))
        or (v_key is not null and sa.customer_id is null and coalesce(private.normalize_mn_phone(sa.phone), '') = ''
            and private.name_key(sa.customer_name) = v_key))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'date', s.sale_date, 'services', s.services, 'total', coalesce(s.total, 0),
           'gift_card', s.gift_card, 'therapist', s.therapist, 'note', s.note, 'source', s.source,
           'package_contract_id', s.package_contract_id, 'booking_id', s.booking_id, 'matched_by', s.matched_by)
         order by s.sale_date desc, s.id desc), '[]'::jsonb),
         coalesce(sum(coalesce(s.total, 0)), 0)
    into v_sales, v_paid from s;

  -- Packages with units used and left, per service when the contract lists them.
  with k as (
    select ct.*
    from public.customer_package_contracts ct
    where ct.customer_id = c.id
       or (ct.customer_id is null and v_key is not null and private.name_key(ct.customer_label) = v_key)
  ), used as (
    select r.contract_id, coalesce(sum(r.units), 0)::int as units,
           max(r.used_on) as last_used
    from public.package_redemptions r join k on k.id = r.contract_id
    group by r.contract_id
  ), by_service as (
    select x.contract_id, jsonb_agg(jsonb_build_object('service', x.label, 'used', x.units) order by x.label) as rows
    from (select r.contract_id, coalesce(nullif(r.service_label, ''), 'Бусад') as label, sum(r.units)::int as units
          from public.package_redemptions r join k on k.id = r.contract_id group by 1, 2) x
    group by x.contract_id
  ), paid as (
    select sa.package_contract_id as contract_id, coalesce(sum(sa.total), 0)::bigint as amount
    from public.sales sa join k on k.id = sa.package_contract_id
    where sa.archived_at is null group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', k.id, 'package', coalesce(k.package_label, 'Багц'), 'purchased_on', k.purchased_on,
           'expires_on', k.expires_on, 'status', k.status, 'total_units', k.total_units,
           'used_units', coalesce(u.units, 0), 'left_units', greatest(coalesce(k.total_units, 0) - coalesce(u.units, 0), 0),
           'service_units', k.service_units, 'used_by_service', coalesce(bs.rows, '[]'::jsonb), 'last_used', u.last_used,
           'agreed_price', k.agreed_price,
           'paid', coalesce(p.amount, 0) + coalesce(k.opening_paid, 0),
           'balance', greatest(coalesce(k.agreed_price, 0) - coalesce(p.amount, 0) - coalesce(k.opening_paid, 0), 0),
           'matched_by', case when k.customer_id = c.id then 'id' else 'name' end)
         order by k.purchased_on desc nulls last, k.id desc), '[]'::jsonb)
    into v_contracts
  from k left join used u on u.contract_id = k.id
         left join by_service bs on bs.contract_id = k.id
         left join paid p on p.contract_id = k.id;

  -- Orders from the new composer (each with its own balance).
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', o.id, 'ref', o.ref, 'kind', o.kind, 'date', (o.created_at at time zone 'Asia/Ulaanbaatar')::date,
           'total', o.total, 'paid', ob.paid, 'balance', ob.balance, 'status', o.status,
           'discount_amount', o.discount_amount, 'discount_reason', o.discount_reason,
           'contract_id', o.contract_id,
           'lines', (select coalesce(jsonb_agg(jsonb_build_object('service', l.service_name, 'qty', l.units, 'people', o.people, 'unit_price', l.unit_price) order by l.id), '[]'::jsonb)
                     from public.order_lines l where l.order_id = o.id))
         order by o.created_at desc), '[]'::jsonb)
    into v_orders
  from public.orders o join public.order_balances ob on ob.order_id = o.id
  where o.customer_id = c.id and o.status <> 'cancelled';

  -- Open receivables on this customer's bookings (older receivable ledger).
  select coalesce(jsonb_agg(jsonb_build_object('booking_ref', r.booking_ref, 'date', r.booking_date,
           'amount', r.amount, 'balance', coalesce(e.balance_after, r.amount)) order by r.booking_date desc), '[]'::jsonb)
    into v_recv
  from private.cryo_service_receivables r
  join jsonb_to_recordset(v_bookings) as bj(id bigint) on bj.id = r.booking_id
  left join lateral (select ev.balance_after from private.cryo_receivable_events ev
                     where ev.receivable_id = r.id order by ev.id desc limit 1) e on true
  where coalesce(e.balance_after, r.amount) > 0;

  -- Visits: distinct days with a sale, a completed/arrived booking, or a package use.
  with days as (
    select (x->>'date')::date d from jsonb_array_elements(v_sales) x
    union
    select (x->>'date')::date from jsonb_array_elements(v_bookings) x
      where (x->>'status' = 'done' or (x->>'arrived')::boolean) and (x->>'date')::date <= v_today
    union
    select r.used_on from public.package_redemptions r
      where r.contract_id in (select (x->>'id')::bigint from jsonb_array_elements(v_contracts) x)
  )
  select count(*) filter (where d is not null), min(d), max(d) into v_visits, v_first, v_last from days;

  select coalesce(jsonb_agg(jsonb_build_object('service', svc, 'count', n) order by n desc, svc), '[]'::jsonb)
    into v_services
  from (
    select coalesce(nullif(btrim(x->>'service'), ''), '—') svc, count(*) n
    from jsonb_array_elements(v_bookings) x
    where x->>'status' <> 'cancelled'
    group by 1
  ) t;

  select x into v_next from jsonb_array_elements(v_bookings) x
   where (x->>'date')::date >= v_today and x->>'status' in ('pending', 'confirmed')
   order by (x->>'date')::date, x->>'time' limit 1;

  v_balance := coalesce((select sum((x->>'balance')::bigint) from jsonb_array_elements(v_orders) x), 0)
             + coalesce((select sum((x->>'balance')::bigint) from jsonb_array_elements(v_contracts) x
                          where not exists (select 1 from jsonb_array_elements(v_orders) o where (o->>'contract_id')::bigint = (x->>'id')::bigint)), 0)
             + coalesce((select sum((x->>'balance')::bigint) from jsonb_array_elements(v_recv) x), 0);

  return jsonb_build_object(
    'customer', to_jsonb(c),
    'summary', jsonb_build_object('visits', v_visits, 'first_visit', v_first, 'last_visit', v_last,
                                  'paid', v_paid, 'balance', v_balance, 'next', v_next, 'services', v_services,
                                  'packages', jsonb_array_length(v_contracts)),
    'bookings', v_bookings, 'sales', v_sales, 'contracts', v_contracts, 'orders', v_orders, 'receivables', v_recv);
end $$;

create or replace function public.customer_history(p_customer_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select private.customer_history(p_customer_id)
$$;
revoke all on function private.customer_history(bigint) from public, anon;
grant execute on function private.customer_history(bigint) to authenticated;
revoke all on function public.customer_history(bigint) from public, anon;
grant execute on function public.customer_history(bigint) to authenticated;

-- Possible duplicates: same name key or same phone, so the add form can warn
-- before a second record is made, and admins can merge.
create or replace function private.customer_similar(p_name text, p_phone text, p_exclude bigint default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_key text := nullif(private.name_key(p_name), ''); v_phone text := nullif(private.normalize_mn_phone(p_phone), '');
begin
  if not public.is_cryo_employee() then raise exception 'Ажилтны эрх шаардлагатай.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'full_name', c.full_name, 'phone', c.phone,
                     'same_phone', v_phone is not null and private.normalize_mn_phone(c.phone) = v_phone) order by c.id)
                   from public.customers c
                   where (p_exclude is null or c.id <> p_exclude)
                     and ((v_phone is not null and private.normalize_mn_phone(c.phone) = v_phone)
                       or (v_key is not null and length(v_key) >= 3 and private.name_key(c.full_name) = v_key))), '[]'::jsonb);
end $$;
create or replace function public.customer_similar(p_name text, p_phone text, p_exclude bigint default null)
returns jsonb language sql stable security invoker set search_path = '' as $$ select private.customer_similar(p_name, p_phone, p_exclude) $$;
revoke all on function private.customer_similar(text, text, bigint) from public, anon;
grant execute on function private.customer_similar(text, text, bigint) to authenticated;
revoke all on function public.customer_similar(text, text, bigint) from public, anon;
grant execute on function public.customer_similar(text, text, bigint) to authenticated;

-- Admin merge: move everything from the duplicate onto the kept record, keep the
-- duplicate's phone and note in the kept record's notes, then delete the duplicate.
create or replace function private.customer_merge(p_keep bigint, p_drop bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare k public.customers; d public.customers; v_dphone text;
begin
  if not public.is_admin() then raise exception 'Зөвхөн админ нэгтгэнэ.' using errcode = '42501'; end if;
  if p_keep = p_drop then raise exception 'Өөр хоёр бүртгэл сонгоно уу.'; end if;
  select * into k from public.customers where id = p_keep for update;
  select * into d from public.customers where id = p_drop for update;
  if k.id is null or d.id is null then raise exception 'Үйлчлүүлэгч олдсонгүй.' using errcode = 'P0002'; end if;
  v_dphone := nullif(private.normalize_mn_phone(d.phone), '');

  update public.sales set customer_id = k.id where customer_id = d.id;
  update public.customer_package_contracts set customer_id = k.id where customer_id = d.id;
  update public.orders set customer_id = k.id where customer_id = d.id;
  update public.service_sessions set customer_id = k.id where customer_id = d.id;
  update private.cryo_guest_package_visits set owner_id = k.id where owner_id = d.id;
  update private.cryo_guest_package_visits set beneficiary_id = k.id where beneficiary_id = d.id;
  -- Bookings are found by phone, so point the duplicate's bookings at the kept phone.
  if v_dphone is not null and nullif(k.phone, '') is not null then
    update public.bookings set phone = k.phone where private.normalize_mn_phone(phone) = v_dphone;
  end if;

  delete from public.customers where id = d.id;
  update public.customers
     set notes = nullif(concat_ws(E'\n', nullif(k.notes, ''), nullif(d.notes, ''),
                   'Нэгтгэсэн: ' || d.full_name || coalesce(' · ' || d.phone, '') || ' · ' || to_char(now() at time zone 'Asia/Ulaanbaatar', 'YYYY-MM-DD')), ''),
         is_vip = k.is_vip or d.is_vip,
         email = coalesce(k.email, d.email)
   where id = k.id
  returning * into k;
  return to_jsonb(k);
end $$;
create or replace function public.customer_merge(p_keep bigint, p_drop bigint)
returns jsonb language sql security invoker set search_path = '' as $$ select private.customer_merge(p_keep, p_drop) $$;
revoke all on function private.customer_merge(bigint, bigint) from public, anon;
grant execute on function private.customer_merge(bigint, bigint) to authenticated;
revoke all on function public.customer_merge(bigint, bigint) from public, anon;
grant execute on function public.customer_merge(bigint, bigint) to authenticated;

commit;
