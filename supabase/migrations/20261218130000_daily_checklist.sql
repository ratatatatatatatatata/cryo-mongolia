-- Ажилчдын өдөр тутмын checklist.
--
-- checklist_items  — the list of daily jobs. Admins write it (the actual jobs
--                    will be defined later; nothing is seeded). Each job may
--                    name a responsible employee and a shift.
-- checklist_marks  — one row per job per day: done or not, who did it, when,
--                    and a note. Written only through checklist_mark(), so the
--                    time and the employee come from the database, not the page.
--
-- Staff mark today only; admins may correct any day. Everything stays, so
-- earlier days can be reviewed. Safe to run more than once.

create table if not exists public.checklist_items (
  id          bigint generated always as identity primary key,
  title       text not null check (char_length(btrim(title)) between 1 and 200),
  details     text check (char_length(details) <= 1000),
  shift       text not null default 'any' check (shift in ('any', 'morning', 'evening')),
  staff_id    bigint references public.staff(id) on delete set null,
  sort        integer not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.checklist_marks (
  id            bigint generated always as identity primary key,
  item_id       bigint not null references public.checklist_items(id) on delete cascade,
  work_date     date not null,
  done          boolean not null default false,
  done_at       timestamptz,
  staff_id      bigint references public.staff(id) on delete set null,
  staff_name    text,
  note          text check (char_length(note) <= 1000),
  updated_by    uuid references auth.users(id) on delete set null,
  updated_at    timestamptz not null default now(),
  constraint checklist_marks_one_per_day unique (item_id, work_date)
);
create index if not exists checklist_marks_date_idx on public.checklist_marks (work_date);

alter table public.checklist_items enable row level security;
alter table public.checklist_marks enable row level security;

drop policy if exists "employees read checklist items" on public.checklist_items;
drop policy if exists "admins write checklist items" on public.checklist_items;
drop policy if exists "employees read checklist marks" on public.checklist_marks;
create policy "employees read checklist items" on public.checklist_items for select to authenticated using (public.is_cryo_employee());
create policy "admins write checklist items" on public.checklist_items for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "employees read checklist marks" on public.checklist_marks for select to authenticated using (public.is_cryo_employee());
-- no insert/update/delete policy on marks: checklist_mark() below is the only way in
revoke insert, update, delete on public.checklist_marks from anon, authenticated;
revoke all on public.checklist_items, public.checklist_marks from anon;

create or replace function private.checklist_mark(p_item_id bigint, p_date date, p_done boolean, p_note text, p_staff_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Ulaanbaatar')::date;
  v_item public.checklist_items%rowtype;
  v_staff public.staff%rowtype;
  v_profile public.profiles%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  r public.checklist_marks%rowtype;
begin
  if auth.uid() is null or not public.is_cryo_employee() then raise exception 'Ажилтны эрх шаардлагатай' using errcode = '42501'; end if;
  if p_date is null then raise exception 'Өдрөө сонгоно уу'; end if;
  if p_date <> today and not public.is_admin() then raise exception 'Ажилтан зөвхөн өнөөдрийн checklist-ийг тэмдэглэнэ' using errcode = '42501'; end if;
  if p_date > today then raise exception 'Ирээдүйн өдрийг тэмдэглэхгүй'; end if;
  if char_length(coalesce(v_note, '')) > 1000 then raise exception 'Тэмдэглэл хэт урт байна'; end if;
  select * into v_item from public.checklist_items where id = p_item_id;
  if not found then raise exception 'Ажил олдсонгүй'; end if;
  perform private.require_cryo_staff(p_staff_id);
  if p_staff_id is not null then select * into v_staff from public.staff where id = p_staff_id; end if;
  select * into v_profile from public.profiles where id = auth.uid();

  insert into public.checklist_marks as m (item_id, work_date, done, done_at, staff_id, staff_name, note, updated_by, updated_at)
  values (p_item_id, p_date, coalesce(p_done, false), case when p_done then now() end, p_staff_id,
          coalesce(v_staff.name, nullif(btrim(v_profile.full_name), ''), v_profile.email), v_note, auth.uid(), now())
  on conflict (item_id, work_date) do update set
    done = excluded.done,
    -- keep the first completion time when only the note changes
    done_at = case when excluded.done and m.done then m.done_at when excluded.done then now() end,
    staff_id = excluded.staff_id, staff_name = excluded.staff_name,
    note = excluded.note, updated_by = excluded.updated_by, updated_at = now()
  returning * into r;
  return to_jsonb(r);
end $$;
revoke all on function private.checklist_mark(bigint, date, boolean, text, bigint) from public, anon;
grant execute on function private.checklist_mark(bigint, date, boolean, text, bigint) to authenticated;

create or replace function public.checklist_mark(p_item_id bigint, p_date date, p_done boolean, p_note text default null, p_staff_id bigint default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.checklist_mark(p_item_id, p_date, p_done, p_note, p_staff_id)
$$;
revoke all on function public.checklist_mark(bigint, date, boolean, text, bigint) from public, anon;
grant execute on function public.checklist_mark(bigint, date, boolean, text, bigint) to authenticated;

create or replace function private.touch_checklist_item() returns trigger
language plpgsql set search_path = '' as $$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists checklist_items_touch on public.checklist_items;
create trigger checklist_items_touch before update on public.checklist_items
  for each row execute function private.touch_checklist_item();
