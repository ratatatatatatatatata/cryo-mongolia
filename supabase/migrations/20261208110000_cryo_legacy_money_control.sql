-- Server reconciliation of legacy monetary export rows. No historical writes.
create function private.cryo_legacy_money_control(p_from date,p_to date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare answer jsonb;
begin
 if not public.is_admin() then raise exception 'Админы эрх шаардлагатай' using errcode='42501'; end if;
 if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to)
   or p_to<p_from or p_to-p_from>365 then raise exception 'Хугацааг шалгана уу'; end if;
 with visible as (
   select concat_ws('|',s.id,to_char(s.sale_date,'YYYY-MM-DD'),coalesce(s.staff_id::text,''),coalesce(s.cash,0),coalesce(s.khan,0),coalesce(s.golomt,0),
     coalesce(s.refund,0),coalesce(s.invoice,0),coalesce(s.barter,0),coalesce(s.internal_amount,0)) as row_text
   from public.sales s
   where s.archived_at is null and s.sale_date between p_from and p_to
     and (s.source is distinct from 'booking'
       or coalesce(s.golomt,0)+coalesce(s.khan,0)+coalesce(s.cash,0)+coalesce(s.barter,0)+coalesce(s.gift_card,0)+coalesce(s.internal_amount,0)>0
       or (s.invoice>0 and exists(select 1 from public.bookings b where b.id=s.booking_id and b.payment_status='paid')))
 ) select jsonb_build_object('row_count',count(*),'fingerprint',
      encode(sha256(convert_to(coalesce(string_agg(row_text,E'\n' order by row_text collate "C"),''),'UTF8')),'hex'))
   into answer from visible;
 return answer;
end $$;
revoke all on function private.cryo_legacy_money_control(date,date) from public,anon,authenticated;
grant execute on function private.cryo_legacy_money_control(date,date) to authenticated;
create function public.cryo_legacy_money_control(p_from date,p_to date) returns jsonb
language sql stable set search_path='' as $$select private.cryo_legacy_money_control(p_from,p_to)$$;
revoke all on function public.cryo_legacy_money_control(date,date) from public,anon,authenticated;
grant execute on function public.cryo_legacy_money_control(date,date) to authenticated;
