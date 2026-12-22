-- One document covers explicitly chosen work dates. Existing single-date documents still work.
alter table hr_work.requests add column work_dates date[];
alter table hr_work.requests add constraint valid_work_dates check(work_dates is null or (cardinality(work_dates) between 1 and 366 and work_dates[1]=work_date and array_position(work_dates,null) is null));
create function public.hr_submit_range(p_key uuid,p_kind text,p_dates date[],p_description text,p_attendance text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid:=hr_work.actor(); result uuid; original date[]; allowed boolean; 
begin
 if me is null or p_dates is null or cardinality(p_dates) not between 1 and 366 or array_position(p_dates,null) is not null or p_dates is distinct from array(select distinct x from unnest(p_dates) x order by x) or p_dates[cardinality(p_dates)]-p_dates[1]>365 then raise exception 'Invalid dates';end if;
 if p_kind<>'근태' and cardinality(p_dates)<>1 then raise exception 'Certificate requires one date';end if;
 perform 1 from public.employees where id=me for update;
 result:=public.hr_submit(p_key,p_kind,p_dates[1],p_description,p_attendance);
 select work_dates into original from hr_work.requests where id=result for update;
 if original is not null and original is distinct from p_dates then raise exception 'Request key conflict';end if;
 if original is null then
  if p_kind='근태' and exists(select from hr_work.requests d where d.owner_id=me and d.id<>result and d.kind='근태' and d.status in ('진행','승인') and coalesce(d.work_dates,array[d.work_date]) && p_dates and (d.attendance_kind=p_attendance or '연차휴가' in (d.attendance_kind,p_attendance))) then raise exception 'Overlapping attendance';end if;
  update hr_work.requests set work_dates=p_dates where id=result and status='진행';
  if not found then raise exception 'Request already completed';end if;
 end if;
 return result;
end $$;
revoke all on function public.hr_submit_range(uuid,text,date[],text,text) from public,anon;
grant execute on function public.hr_submit_range(uuid,text,date[],text,text) to authenticated;
create or replace function hr_work.post_approved_leave() returns trigger language plpgsql security definer set search_path='' as $$
declare opening public.leave_opening_balances%rowtype; qty numeric; available numeric; selected_day date; days date[]; event_key text;
begin
 if old.status='승인' or new.status<>'승인' or new.kind<>'근태' then return new;end if;
 qty:=case new.attendance_kind when '연차휴가' then 1 when '오전 반차' then 0.5 when '오후 반차' then 0.5 else 0 end;
 if qty=0 then return new;end if;
 perform 1 from public.employees where id=new.owner_id for update;
 days:=coalesce(new.work_dates,array[new.work_date]);
 foreach selected_day in array days loop
  select * into opening from public.leave_opening_balances where employee_id=new.owner_id and as_of<selected_day order by as_of desc limit 1;
  if not found then raise exception 'Opening balance required';end if;
  if exists(select from public.leave_opening_balances where employee_id=new.owner_id and as_of>=selected_day) then raise exception 'Closed leave period';end if;
  select opening.days+coalesce(sum(le.days),0) into available from public.leave_events le
   where le.employee_id=new.owner_id and le.effective_date>opening.as_of and (le.effective_date<=selected_day or le.days<0);
  if available<qty then raise exception 'Insufficient leave';end if;
  if exists(select from hr_work.requests d where d.id<>new.id and d.owner_id=new.owner_id and d.status='승인'
   and selected_day=any(coalesce(d.work_dates,array[d.work_date])) and d.attendance_kind in ('연차휴가','오전 반차','오후 반차')
   and (d.attendance_kind=new.attendance_kind or '연차휴가' in (d.attendance_kind,new.attendance_kind))) then raise exception 'Overlapping leave';end if;
  event_key:='hr-request:'||new.id||case when cardinality(days)>1 then ':'||to_char(selected_day,'YYYYMMDD') else '' end;
  insert into public.leave_events(employee_id,effective_date,event_type,days,source_key,reason)
   values(new.owner_id,selected_day,'use',-qty,event_key,new.attendance_kind);
 end loop;
 return new;
end $$;
create or replace view hr_work.pending_erp_attendance as
 select q.request_id,e.employee_no as cd_emp,to_char(selected_day,'YYYYMM') as dt_yymm,
 to_char(selected_day,'YYYYMMDD') as dt_day,
 case d.attendance_kind when '연차휴가' then '02' when '보건휴가' then '03' when '사외근무' then '09'
 when '교육/훈련' then '13' when '오전 반차' then '17' when '오후 반차' then '17' end as cd_dilig,
 '0'::text as fg_work,'0'::text as fg_penal,'Y'::text as input_cls,
 (extract(dow from selected_day)::integer+1)::text as week_cls,e.employee_no as user_id,
 to_char(d.created_at at time zone 'Asia/Seoul','YYYYMMDDHH24MISS') as use_date,d.attendance_kind,d.description
 from hr_work.erp_outbox q join hr_work.requests d on d.id=q.request_id join public.employees e on e.id=d.owner_id
 cross join lateral unnest(coalesce(d.work_dates,array[d.work_date])) selected_day
 where q.delivered_at is null and d.status='승인' and d.attendance_kind is not null;
create function public.hr_documents_range() returns table(id uuid,kind text,work_date date,description text,status text,can_decide boolean,can_print boolean,work_dates date[])
language sql stable security definer set search_path='' as $$
 select d.id,coalesce(d.attendance_kind,d.kind),d.work_date,d.description,d.status,d.status='진행' and a.me=d.route[d.step],
 a.me=d.owner_id and d.kind in ('재직증명서','경력증명서') and d.status='승인',coalesce(d.work_dates,array[d.work_date])
 from hr_work.requests d cross join (select hr_work.actor() me)a
 where d.owner_id=a.me or a.me=any(d.route) order by d.created_at desc
$$;
revoke all on function public.hr_documents_range() from public,anon;
grant execute on function public.hr_documents_range() to authenticated;