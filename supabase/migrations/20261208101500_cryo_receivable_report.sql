-- Range reporting for the explicit receivable ledger; no changes to legacy sales.
begin;
create function private.cryo_receivable_report(p_from date,p_to date,p_staff_id bigint) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb; v_count integer;
begin
 perform private.require_cryo_staff(p_staff_id);
 if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to)
   or p_to < p_from or p_to-p_from>365 then
  raise exception 'Тайланг дээд тал нь 366 өдрөөр гаргана'; end if;

 select count(*)::integer into v_count from (
  select 1 from private.cryo_receivable_events e
  where e.event_date between p_from and p_to and (p_staff_id is null or e.staff_id=p_staff_id)
  limit 5001
 ) bounded;
 if v_count>5000 then raise exception '5000-аас олон хөдөлгөөнтэй байна. Тайлангийн хугацааг багасгана уу'; end if;

 with scoped_events as materialized (
  select e.id,e.receivable_id,e.collection_id,e.event_date,e.staff_id,e.action,e.cash,e.khan,e.golomt,e.amount
  from private.cryo_receivable_events e where e.event_date between p_from and p_to
   and (p_staff_id is null or e.staff_id=p_staff_id)
 ), tender as (
  select event_date,staff_id,
   coalesce(sum(cash) filter(where action='collect'),0) cash,
   coalesce(sum(khan) filter(where action='collect'),0) khan,
   coalesce(sum(golomt) filter(where action='collect'),0) golomt,
   coalesce(sum(cash) filter(where action='refund'),0) refund_cash,
   coalesce(sum(khan) filter(where action='refund'),0) refund_khan,
   coalesce(sum(golomt) filter(where action='refund'),0) refund_golomt,
   coalesce(sum(amount) filter(where action='open'),0) opened_amount
  from scoped_events group by event_date,staff_id
 ), tender_days as (
  select event_date,sum(cash) cash,sum(khan) khan,sum(golomt) golomt,
   sum(refund_cash) refund_cash,sum(refund_khan) refund_khan,sum(refund_golomt) refund_golomt,
   sum(opened_amount) opened_amount from tender group by event_date
 ), owned_claims as (
  -- End-of-day balance belongs to the opening employee, not the employee who
  -- later received or returned money on the claim. Never spread balance by tender actor.
  select e.receivable_id from private.cryo_receivable_events e
  where e.action='open' and e.event_date<=p_to and (p_staff_id is null or e.staff_id=p_staff_id)
 ), balance_movement as (
  select case when e.event_date<p_from then p_from else e.event_date end as day,
   sum(case when e.action='collect' then -e.amount else e.amount end) as delta
  from owned_claims c join private.cryo_receivable_events e using(receivable_id)
  where e.event_date<=p_to group by 1
 ), days as (
  select p_from+n as day from generate_series(0,p_to-p_from) n
 ), projected_days as (
  select d.day,coalesce(t.cash,0) cash,coalesce(t.khan,0) khan,coalesce(t.golomt,0) golomt,
   coalesce(t.refund_cash,0) refund_cash,coalesce(t.refund_khan,0) refund_khan,coalesce(t.refund_golomt,0) refund_golomt,
   coalesce(t.cash+t.khan+t.golomt-t.refund_cash-t.refund_khan-t.refund_golomt,0) net_collected,
   coalesce(t.opened_amount,0) opened_amount,
   sum(coalesce(b.delta,0)) over(order by d.day rows unbounded preceding) open_amount
  from days d left join tender_days t on t.event_date=d.day left join balance_movement b on b.day=d.day
 ), projected_staff as (
  select event_date as day,staff_id,cash,khan,golomt,refund_cash,refund_khan,refund_golomt,
   cash+khan+golomt-refund_cash-refund_khan-refund_golomt as net_collected,opened_amount from tender
 ), projected_events as (
  select id as event_id,receivable_id,collection_id,event_date,staff_id,action,cash,khan,golomt,amount
  from scoped_events
 )
 select jsonb_build_object('from',p_from,'to',p_to,
  'daily',(select jsonb_agg(to_jsonb(d) order by d.day) from projected_days d),
  'staff_daily',(select coalesce(jsonb_agg(to_jsonb(s) order by s.day,s.staff_id nulls last),'[]'::jsonb) from projected_staff s),
  'events',(select coalesce(jsonb_agg(to_jsonb(e) order by e.event_date,e.event_id),'[]'::jsonb) from projected_events e))
 into v_result;
 return v_result;
end;
$$;
revoke all on function private.cryo_receivable_report(date,date,bigint) from public,anon,authenticated;
grant execute on function private.cryo_receivable_report(date,date,bigint) to authenticated;
create function public.cryo_receivable_report(p_from date,p_to date,p_staff_id bigint default null) returns jsonb
language sql stable security invoker set search_path='' as $$ select private.cryo_receivable_report(p_from,p_to,p_staff_id) $$;
revoke all on function public.cryo_receivable_report(date,date,bigint) from public,anon,authenticated;
grant execute on function public.cryo_receivable_report(date,date,bigint) to authenticated;
commit;
