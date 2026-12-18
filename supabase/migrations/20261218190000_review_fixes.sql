-- Fixes found on review of the 2026-12-18 ERP work (run after 140000–180000).
begin;

-- 1. QPay paid after the 15-minute hold ran out and someone else took the time:
--    the payment used to roll back (time conflict), so the money was paid but
--    never recorded. Now the payment is always recorded; if the time is still
--    free the booking comes back confirmed, otherwise it stays cancelled with a
--    clear note so the desk calls the customer.
create or replace function private.web_booking_paid(p_ref text, p_paid_amount integer, p_payment_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w public.web_booking_payments%rowtype; b public.bookings%rowtype;
begin
  select * into w from public.web_booking_payments where ref = p_ref for update;
  if not found then raise exception 'Захиалга олдсонгүй'; end if;
  if w.status <> 'paid' then
    if coalesce(p_paid_amount, 0) < w.amount then raise exception 'Төлсөн дүн хүрэлцэхгүй'; end if;
    update public.web_booking_payments set status = 'paid', paid_amount = p_paid_amount, payment_id = p_payment_id, paid_at = now()
      where id = w.id returning * into w;
    begin
      update public.bookings set status = 'confirmed', deposit = p_paid_amount, bank = 'QPay',
        note = replace(coalesce(note, ''), 'QPay урьдчилгаа хүлээгдэж байна', 'QPay урьдчилгаа ' || p_paid_amount || '₮ төлсөн')
        where id = w.booking_id returning * into b;
    exception when exclusion_violation then
      update public.bookings set deposit = p_paid_amount, bank = 'QPay',
        note = concat_ws(' · ', nullif(note, ''), 'АНХААР: QPay ' || p_paid_amount || '₮ хугацаа дууссаны дараа төлөгдсөн, цаг өөр хүнд захиалагдсан. Үйлчлүүлэгчтэй холбогдож өөр цаг товлох эсвэл буцаан олгох.')
        where id = w.booking_id returning * into b;
    end;
  else
    select * into b from public.bookings where id = w.booking_id;
  end if;
  return jsonb_build_object('ref', w.ref, 'status', w.status, 'booking_status', b.status,
    'booked_date', b.booked_date, 'booked_time', b.booked_time, 'amount', w.paid_amount);
end $$;
revoke all on function private.web_booking_paid(text, integer, text) from public, anon, authenticated;
grant execute on function private.web_booking_paid(text, integer, text) to service_role;

-- 2. Order form: no negative discount (it raised the price without a reason),
--    and staff record sales for today only, as the form already allows.
create or replace function private.order_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.discount_value < 0 or new.discount_amount < 0 then
    raise exception 'Хөнгөлөлт сөрөг байж болохгүй';
  end if;
  if auth.uid() is not null and not public.is_admin()
     and new.sale_date <> (now() at time zone 'Asia/Ulaanbaatar')::date then
    raise exception 'Ажилтан зөвхөн өнөөдрийн борлуулалт бүртгэнэ. Өөр өдрийнхийг админ оруулна.';
  end if;
  return new;
end $$;
drop trigger if exists a_order_guard on public.orders;
create trigger a_order_guard before insert on public.orders for each row execute function private.order_guard();

create or replace function private.order_payment_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not public.is_admin()
     and new.paid_on <> (now() at time zone 'Asia/Ulaanbaatar')::date then
    raise exception 'Ажилтан зөвхөн өнөөдрийн төлбөр бүртгэнэ. Өөр өдрийнхийг админ оруулна.';
  end if;
  return new;
end $$;
drop trigger if exists a_order_payment_guard on public.order_payments;
create trigger a_order_payment_guard before insert on public.order_payments for each row execute function private.order_payment_guard();
revoke all on function private.order_guard(), private.order_payment_guard() from public, anon, authenticated;

-- 3. Merging customers: the moved packages keep the kept customer's name, so
--    linking a booking to the package (which compares names) still works.
create or replace function private.customer_merge_labels() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.customer_id is distinct from old.customer_id and new.customer_id is not null then
    new.customer_label := coalesce((select full_name from public.customers where id = new.customer_id), new.customer_label);
  end if;
  return new;
end $$;
drop trigger if exists a_contract_label_follows_customer on public.customer_package_contracts;
create trigger a_contract_label_follows_customer before update of customer_id on public.customer_package_contracts
  for each row execute function private.customer_merge_labels();
revoke all on function private.customer_merge_labels() from public, anon, authenticated;

commit;
