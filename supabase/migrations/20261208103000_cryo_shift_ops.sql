-- Operations records from the workbook, separate from any clinical instruction or financial totals.
create table private.cryo_ops_cleaning_template(
 id text primary key, area text not null, label text not null, sort_no int not null unique
);
insert into private.cryo_ops_cleaning_template(id,area,label,sort_no) values
('lobby_walls','Үүдний өрөө','Бүх хана',1),
('lobby_door','Үүдний өрөө','Хаалга',2),
('lobby_bin','Үүдний өрөө','Хогийн сав',3),
('shoe_rack','Үүдний өрөө','Гутлын тавиур',4),
('shoe_sanitizer','Үүдний өрөө','Гутал ариутгагч',5),
('water_container','Үүдний өрөө','Усны хар сав',6),
('reception','Үүдний өрөө','Угтагчийн хэсэг',7),
('visitor_chairs','Үүдний өрөө','Үйлчлүүлэгчийн сандал',8),
('oxygen_chamber','Үүдний өрөө','Oxygen Chamber hard',9),
('oxygen_reductor','Үүдний өрөө','Хананд байгаа oxygen reductor',10),
('sign_lights','Үүдний өрөө','Ханан дахь хаяг, гэрлүүд',11),
('flowers','Үүдний өрөө','Цэцэг',12),
('oxygen_storage','Үүдний өрөө','Oxygen хадгалах өрөө',13),
('office_glass','Оффисын өрөө','Шилэн хана, хаалга',14),
('office_chairs','Оффисын өрөө','5 цэнхэр сандал',15),
('office_tables','Оффисын өрөө','Гялгар 2 ширээ',16),
('office_cabinet','Оффисын өрөө','Комод',17);

create table private.cryo_ops_events(
 id bigint generated always as identity primary key,
 request_id uuid not null unique, actor_uid uuid not null, staff_id bigint not null references public.staff(id),
 event_day date not null, created_at timestamptz not null default now(),
 kind text not null check(kind in ('clean_done','clean_issue','nitrogen','oxygen_in','oxygen_out','supplies','correction')),
 payload jsonb not null check(jsonb_typeof(payload)='object')
);
create unique index cryo_ops_clean_done_once on private.cryo_ops_events(event_day,(payload->>'item')) where kind='clean_done';
create index cryo_ops_events_browse on private.cryo_ops_events(event_day,id);
revoke all on private.cryo_ops_cleaning_template, private.cryo_ops_events from public,anon,authenticated;

create function private.cryo_ops_record(p jsonb)
returns jsonb language plpgsql security definer set search_path to ''
as $$
declare
 d date:=(now() at time zone 'Asia/Ulaanbaatar')::date;
 actor bigint; req uuid; k text; payload0 jsonb; row0 private.cryo_ops_events%rowtype;
 key0 text; okkeys text[]; num numeric;
begin
 if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>9000 then raise exception 'Бүртгэлийн утга буруу'; end if;
 actor:=(p->>'staff_id')::bigint; req:=(p->>'request_id')::uuid; k:=p->>'kind'; payload0:=p->'payload';
 perform private.require_cryo_staff(actor);
 if actor is null or req is null or jsonb_typeof(payload0) is distinct from 'object' or k is null then raise exception 'Ажилтан, бүртгэлийн төрөл дутуу'; end if;
 if p ? 'event_day' and (p->>'event_day')::date is distinct from d then raise exception 'Өнөөдрийн огноогоор бүртгэнэ'; end if;

 if k in ('clean_done','clean_issue') then
   okkeys:=array['item','note'];
   if not exists(select 1 from private.cryo_ops_cleaning_template t where t.id=payload0->>'item') then raise exception 'Цэвэрлэгээний ажлаа сонгоно уу'; end if;
   if k='clean_issue' and nullif(trim(payload0->>'note'),'') is null then raise exception 'Ямар асуудал гарсныг бичнэ үү'; end if;
 elsif k='nitrogen' then
   okkeys:=array['cylinders','liters','fill','pressure_reading','ended_at','people_total','note'];
   if coalesce((payload0->>'cylinders')::numeric,0)<=0 or coalesce((payload0->>'liters')::numeric,0)<=0 then raise exception 'Савны тоо, литрийг оруулна уу'; end if;
 elsif k in ('oxygen_in','oxygen_out') then
   okkeys:=array['cylinders','liters','reference','destination','cart','note'];
   if coalesce((payload0->>'cylinders')::numeric,0)<=0 then raise exception 'Савны тоог оруулна уу'; end if;
   if k='oxygen_out' and nullif(trim(payload0->>'destination'),'') is null then raise exception 'Хаашаа буцаасныг оруулна уу'; end if;
 elsif k='supplies' then
   okkeys:=array['reductor','tube','pants','liner','slippers','note'];
   if not exists(select 1 from jsonb_each(payload0) j where j.key in ('reductor','tube','pants','liner','slippers') and j.value::text ~ '^[1-9][0-9]*$') then raise exception 'Материалын тоог оруулна уу'; end if;
 elsif k='correction' then
   okkeys:=array['event_id','note'];
   if not public.is_admin() then raise exception 'Засварыг админ бүртгэнэ' using errcode='42501'; end if;
   if nullif(trim(payload0->>'note'),'') is null or not exists(select 1 from private.cryo_ops_events e where e.id=(payload0->>'event_id')::bigint) then raise exception 'Засах бүртгэлийн дугаар, тайлбар шаардлагатай'; end if;
 else raise exception 'Бүртгэлийн төрөл буруу';
 end if;

 for key0 in select jsonb_object_keys(payload0) loop
   if not key0=any(okkeys) then raise exception 'Зөвшөөрөгдөөгүй талбар'; end if;
   if key0 in ('cylinders','liters','people_total','reductor','tube','pants','liner','slippers') then
     if jsonb_typeof(payload0->key0) is distinct from 'number' or payload0->>key0 !~ '^[0-9]{1,7}(\.[0-9]{1,3})?$' then raise exception 'Тоон утга буруу'; end if;
     num:=(payload0->>key0)::numeric;
     if key0<>'liters' and trunc(num)<>num then raise exception 'Тоо ширхэг бүхэл байна'; end if;
   elsif key0='ended_at' then
     if length(payload0->>key0)>20 or (payload0->>key0)::timestamp > (now() at time zone 'Asia/Ulaanbaatar') then raise exception 'Дууссан цаг буруу'; end if;
   elsif key0<>'event_id' and (jsonb_typeof(payload0->key0) is distinct from 'string' or length(payload0->>key0)>300) then raise exception 'Тайлбарын утга буруу';
   end if;
 end loop;

 perform pg_advisory_xact_lock(hashtextextended(req::text,19));
 select * into row0 from private.cryo_ops_events e where e.request_id=req;
 if found then
   if row0.actor_uid is distinct from auth.uid() or row0.staff_id<>actor or row0.kind<>k or row0.payload<>payload0 then raise exception 'Дахин илгээсэн мэдээлэл зөрж байна'; end if;
   return jsonb_build_object('id',row0.id,'event_day',row0.event_day,'repeat',true);
 end if;
 if k='clean_done' then
   insert into private.cryo_ops_events(request_id,actor_uid,staff_id,event_day,kind,payload)
   values(req,auth.uid(),actor,d,k,payload0) on conflict do nothing returning * into row0;
   if not found then
     select * into row0 from private.cryo_ops_events e where e.event_day=d and e.kind=k and e.payload->>'item'=payload0->>'item';
     if not found then raise exception 'Давхардсан бүртгэл'; end if;
     return jsonb_build_object('id',row0.id,'event_day',row0.event_day,'repeat',true);
   end if;
 else
   insert into private.cryo_ops_events(request_id,actor_uid,staff_id,event_day,kind,payload)
   values(req,auth.uid(),actor,d,k,payload0) returning * into row0;
 end if;
 return jsonb_build_object('id',row0.id,'event_day',row0.event_day,'repeat',false);
end $$;

create function private.cryo_ops_day(p_day date,p_staff_id bigint)
returns jsonb language plpgsql security definer set search_path to ''
as $$
declare d date:=(now() at time zone 'Asia/Ulaanbaatar')::date;
begin
 perform private.require_cryo_staff(p_staff_id);
 if p_day is null or p_day>d or p_day<d-366 or (p_day<>d and not public.is_admin()) then raise exception 'Энэ өдрийн бүртгэлийг харах эрхгүй'; end if;
 if (select count(*) from private.cryo_ops_events where event_day=p_day)>350 then raise exception 'Өдрийн бичлэгийн хязгаараас хэтэрсэн'; end if;
 return jsonb_build_object('day',p_day,'template',(select jsonb_agg(to_jsonb(t) order by t.sort_no) from private.cryo_ops_cleaning_template t),
   'events',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'created_at',e.created_at,'staff',s.name,'payload',e.payload) order by e.id desc),'[]'::jsonb)
    from private.cryo_ops_events e join public.staff s on s.id=e.staff_id where e.event_day=p_day));
end $$;

create function public.cryo_ops_record(p jsonb) returns jsonb language sql set search_path to '' as $$ select private.cryo_ops_record(p) $$;
create function public.cryo_ops_day(p_day date,p_staff_id bigint default null) returns jsonb language sql set search_path to '' as $$ select private.cryo_ops_day(p_day,p_staff_id) $$;
revoke all on function private.cryo_ops_record(jsonb), public.cryo_ops_record(jsonb),private.cryo_ops_day(date,bigint),public.cryo_ops_day(date,bigint) from public,anon;
grant execute on function private.cryo_ops_record(jsonb), public.cryo_ops_record(jsonb),private.cryo_ops_day(date,bigint),public.cryo_ops_day(date,bigint) to authenticated;
