-- Organization bookings: a company books on the website for its staff
-- (organization, contact person, phone, headcount, service type, day and time).
-- No QPay deposit: the organization is invoiced. Staff confirm it in the ERP,
-- where it is marked "Байгууллага", and usage and money are summed per organization.
begin;

alter table public.bookings
  add column if not exists organization text,
  add column if not exists headcount integer not null default 1;
do $$ begin
  alter table public.bookings add constraint bookings_headcount_check check (headcount between 1 and 500);
exception when duplicate_object then null; end $$;
create index if not exists bookings_organization_idx on public.bookings (lower(organization)) where organization is not null;

create or replace function private.web_org_booking(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cat public.web_booking_categories%rowtype; svc public.services%rowtype;
  v_org text := btrim(regexp_replace(coalesce(p->>'organization', ''), '\s+', ' ', 'g'));
  v_name text := btrim(regexp_replace(coalesce(p->>'name', ''), '\s+', ' ', 'g'));
  v_phone text := private.normalize_mn_phone(p->>'phone');
  v_count int := nullif(p->>'headcount', '')::int;
  v_note text := left(btrim(coalesce(p->>'note', '')), 300);
  v_start timestamptz := (p->>'starts_at')::timestamptz;
  v_ref text := 'ORG-' || to_char(now() at time zone 'Asia/Ulaanbaatar', 'YYMMDD') || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 6));
  b public.bookings%rowtype;
begin
  select * into cat from public.web_booking_categories where key = p->>'category' and active;
  if not found then raise exception 'Үйлчилгээний төрлөө сонгоно уу' using errcode = 'P0001'; end if;
  select * into svc from public.services where slug = cat.service_slug and active;
  if not found then raise exception 'Энэ үйлчилгээг одоогоор вэбээр захиалах боломжгүй' using errcode = 'P0001'; end if;
  if v_org = '' or char_length(v_org) > 160 then raise exception 'Байгууллагын нэрээ оруулна уу' using errcode = 'P0001'; end if;
  if v_name = '' or char_length(v_name) > 120 then raise exception 'Холбогдох хүний нэрээ оруулна уу' using errcode = 'P0001'; end if;
  if v_phone is null then raise exception 'Утасны дугаараа 8 оронтойгоор оруулна уу' using errcode = 'P0001'; end if;
  if v_count is null or v_count not between 1 and 500 then raise exception 'Хүний тоог 1–500 хооронд оруулна уу' using errcode = 'P0001'; end if;
  if v_start is null or v_start < now() + interval '1 hour' then raise exception 'Ирээдүйн цаг сонгоно уу' using errcode = 'P0001'; end if;
  if v_start > now() + interval '180 days' then raise exception '180 хоногоос хойших цаг захиалах боломжгүй' using errcode = 'P0001'; end if;
  if (select count(*) from public.bookings where organization is not null and status = 'pending'
        and private.normalize_mn_phone(phone) = v_phone and created_at > now() - interval '1 day') >= 3 then
    raise exception 'Энэ дугаараар хүлээгдэж буй байгууллагын захиалга олон байна. Бид удахгүй холбогдоно.' using errcode = 'P0001';
  end if;
  perform set_config('cryo.booking_source', 'web', true);
  insert into public.bookings (ref, booking_group, customer_name, phone, service_id, starts_at, status, booking_kind,
    amount, deposit, source, organization, headcount, note)
  values (v_ref, v_ref, v_name, v_phone, svc.id, v_start, 'pending', 'standard', 0, 0, 'web', v_org, v_count,
    'Байгууллага: ' || v_org || ' · ' || v_count || ' хүн · ' || cat.label || coalesce(nullif(' · ' || v_note, ' · '), ''))
  returning * into b;   -- a taken time fails here with 23P01
  return jsonb_build_object('ref', v_ref, 'organization', v_org, 'headcount', v_count, 'label', cat.label,
    'booked_date', b.booked_date, 'booked_time', b.booked_time);
end $$;
create or replace function public.web_org_booking(p jsonb) returns jsonb language sql security invoker set search_path = '' as $$ select private.web_org_booking(p) $$;
revoke all on function private.web_org_booking(jsonb) from public, anon, authenticated;
revoke all on function public.web_org_booking(jsonb) from public, anon, authenticated;
grant execute on function private.web_org_booking(jsonb) to service_role;
grant execute on function public.web_org_booking(jsonb) to service_role;

-- Usage and money per organization, from bookings, orders paid by an
-- organization, and organization receivables.
create or replace function private.organization_summary(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_today date := (now() at time zone 'Asia/Ulaanbaatar')::date;
begin
  if not public.is_cryo_employee() then raise exception 'Ажилтны эрх шаардлагатай.' using errcode = '42501'; end if;
  return coalesce((
    with bk as (
      select lower(btrim(organization)) k, min(btrim(organization)) org,
             count(*) filter (where status <> 'cancelled') bookings,
             coalesce(sum(headcount) filter (where status <> 'cancelled'), 0) people,
             count(*) filter (where status = 'pending') waiting,
             min(coalesce((starts_at at time zone 'Asia/Ulaanbaatar')::date, booked_date))
               filter (where status in ('pending', 'confirmed') and coalesce((starts_at at time zone 'Asia/Ulaanbaatar')::date, booked_date) >= v_today) next_date,
             max(btrim(customer_name)) contact, max(phone) phone
      from public.bookings
      where organization is not null and btrim(organization) <> ''
        and (p_from is null or coalesce((starts_at at time zone 'Asia/Ulaanbaatar')::date, booked_date) >= p_from)
        and (p_to is null or coalesce((starts_at at time zone 'Asia/Ulaanbaatar')::date, booked_date) <= p_to)
      group by 1
    ), od as (
      select lower(btrim(o.organization)) k, min(btrim(o.organization)) org, count(*) orders,
             coalesce(sum(ob.total), 0) total, coalesce(sum(ob.paid), 0) paid, coalesce(sum(ob.balance), 0) balance
      from public.orders o join public.order_balances ob on ob.order_id = o.id
      where o.payer_type = 'organization' and o.status <> 'cancelled' and coalesce(btrim(o.organization), '') <> ''
        and (p_from is null or o.sale_date >= p_from)
        and (p_to is null or o.sale_date <= p_to)
      group by 1
    ), rc as (
      select lower(btrim(r.payer_label)) k, min(btrim(r.payer_label)) org, coalesce(sum(r.amount), 0) total,
             coalesce(sum(coalesce(e.balance_after, r.amount)), 0) balance
      from private.cryo_service_receivables r
      left join lateral (select ev.balance_after from private.cryo_receivable_events ev where ev.receivable_id = r.id order by ev.id desc limit 1) e on true
      where r.payer_type = 'organization'
        and (p_from is null or r.booking_date >= p_from) and (p_to is null or r.booking_date <= p_to)
      group by 1
    ), keys as (select k from bk union select k from od union select k from rc)
    select jsonb_agg(jsonb_build_object(
             'organization', coalesce(bk.org, od.org, rc.org),
             'bookings', coalesce(bk.bookings, 0), 'people', coalesce(bk.people, 0), 'waiting', coalesce(bk.waiting, 0),
             'next_date', bk.next_date, 'contact', bk.contact, 'phone', bk.phone,
             'orders', coalesce(od.orders, 0),
             'total', coalesce(od.total, 0) + coalesce(rc.total, 0),
             'paid', coalesce(od.paid, 0) + coalesce(rc.total, 0) - coalesce(rc.balance, 0),
             'balance', coalesce(od.balance, 0) + coalesce(rc.balance, 0))
           order by coalesce(od.balance, 0) + coalesce(rc.balance, 0) desc, coalesce(bk.people, 0) desc)
    from keys left join bk using (k) left join od using (k) left join rc using (k)
  ), '[]'::jsonb);
end $$;
create or replace function public.organization_summary(p_from date default null, p_to date default null)
returns jsonb language sql stable security invoker set search_path = '' as $$ select private.organization_summary(p_from, p_to) $$;
revoke all on function private.organization_summary(date, date) from public, anon;
grant execute on function private.organization_summary(date, date) to authenticated;
revoke all on function public.organization_summary(date, date) from public, anon;
grant execute on function public.organization_summary(date, date) to authenticated;

commit;
