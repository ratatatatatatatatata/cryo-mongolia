-- One list of everything still owed, next to the new orders' balances:
--   · packages sold before the order form (package_checkout) with a balance left
--   · open service receivables from the older receivable ledger (read-only here)
-- Orders themselves are already read straight from public.orders/order_balances.
begin;

create or replace function private.open_balances()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_cryo_employee() then
    raise exception 'Ажилтны эрх шаардлагатай.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(x order by x->>'date' desc)
    from (
      select jsonb_build_object(
               'kind', 'contract', 'id', c.id, 'ref', 'PKG-' || c.id,
               'date', c.purchased_on, 'customer_id', c.customer_id,
               'customer_name', coalesce(cu.full_name, c.customer_label), 'phone', cu.phone,
               'label', 'Багц: ' || coalesce(c.package_label, ''),
               'total', c.agreed_price, 'paid', p.paid + coalesce(c.opening_paid, 0),
               'balance', c.agreed_price - p.paid - coalesce(c.opening_paid, 0),
               'payments', p.rows) as x
      from public.customer_package_contracts c
      left join public.customers cu on cu.id = c.customer_id
      cross join lateral (
        select coalesce(sum(s.total + s.internal_amount), 0)::bigint as paid,
               coalesce(jsonb_agg(jsonb_build_object('paid_on', s.sale_date, 'amount', s.total + s.internal_amount,
                          'cash', s.cash, 'khan', s.khan, 'golomt', s.golomt, 'invoice', s.invoice, 'barter', s.barter,
                          'staff_name', s.therapist) order by s.sale_date, s.id), '[]'::jsonb) as rows
        from public.sales s where s.package_contract_id = c.id and s.archived_at is null
      ) p
      where c.agreed_price is not null
        and c.status not in ('cancelled')
        and not exists (select 1 from public.orders o where o.contract_id = c.id)
        and c.agreed_price - p.paid - coalesce(c.opening_paid, 0) > 0
      union all
      select jsonb_build_object(
               'kind', 'receivable', 'id', r.id, 'ref', r.booking_ref, 'date', r.booking_date,
               'customer_name', r.customer_label, 'phone', b.phone,
               'label', coalesce(b.service, 'Үйлчилгээ') || case when r.payer_type = 'organization' then ' · ' || r.payer_label else '' end,
               'payer_type', r.payer_type, 'organization', r.payer_label,
               'total', r.amount, 'paid', r.amount - coalesce(e.balance_after, r.amount),
               'balance', coalesce(e.balance_after, r.amount), 'payments', '[]'::jsonb)
      from private.cryo_service_receivables r
      left join public.bookings b on b.id = r.booking_id
      left join lateral (select ev.balance_after from private.cryo_receivable_events ev
                         where ev.receivable_id = r.id order by ev.id desc limit 1) e on true
      where coalesce(e.balance_after, r.amount) > 0
    ) t
  ), '[]'::jsonb);
end $$;

create or replace function public.open_balances()
returns jsonb language sql stable security invoker set search_path = '' as $$ select private.open_balances() $$;
revoke all on function private.open_balances() from public, anon;
grant execute on function private.open_balances() to authenticated;
revoke all on function public.open_balances() from public, anon;
grant execute on function public.open_balances() to authenticated;

commit;
