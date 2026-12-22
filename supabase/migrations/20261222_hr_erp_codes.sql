-- Source: existing Wego attendance interface. Leave quantities are local to HR.
alter table hr_work.requests add column attendance_kind text;
alter function public.hr_submit(uuid,text,date,text) set schema hr_work;
revoke all on function hr_work.hr_submit(uuid,text,date,text) from public,anon,authenticated;
create function public.hr_submit(p_key uuid,p_kind text,p_date date,p_description text,p_attendance text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; current_kind text;
begin
 if p_kind='근태' then
  if p_attendance is null or p_attendance not in ('연차휴가','보건휴가','사외근무','교육/훈련','오전 반차','오후 반차') then raise exception 'Unmapped attendance';end if;
 elsif p_attendance is not null then raise exception 'Invalid certificate'; end if;
 result:=hr_work.hr_submit(p_key,p_kind,p_date,p_description);
 select attendance_kind into current_kind from hr_work.requests where id=result for update;
 if current_kind is not null and current_kind is distinct from p_attendance then raise exception 'Request key conflict';end if;
 update hr_work.requests set attendance_kind=p_attendance where id=result and attendance_kind is null and p_attendance is not null;
 return result;
end $$;
revoke all on function public.hr_submit(uuid,text,date,text,text) from public,anon;
grant execute on function public.hr_submit(uuid,text,date,text,text) to authenticated;
create view hr_work.pending_erp_attendance as
 select q.request_id,e.employee_no as cd_emp,to_char(d.work_date,'YYYYMM') as dt_yymm,
 to_char(d.work_date,'YYYYMMDD') as dt_day,
 case d.attendance_kind when '연차휴가' then '02' when '보건휴가' then '03' when '사외근무' then '09'
 when '교육/훈련' then '13' when '오전 반차' then '17' when '오후 반차' then '17' end as cd_dilig,
 '0'::text as fg_work,'0'::text as fg_penal,'Y'::text as input_cls,
 (extract(dow from d.work_date)::integer+1)::text as week_cls,e.employee_no as user_id,
 to_char(d.created_at at time zone 'Asia/Seoul','YYYYMMDDHH24MISS') as use_date,
 d.attendance_kind,d.description
 from hr_work.erp_outbox q join hr_work.requests d on d.id=q.request_id join public.employees e on e.id=d.owner_id
 where q.delivered_at is null and d.status='승인' and d.attendance_kind is not null;
revoke all on hr_work.pending_erp_attendance from public,anon,authenticated;
create or replace function public.hr_documents() returns table(id uuid,kind text,work_date date,description text,status text,can_decide boolean,can_print boolean)
language sql stable security definer set search_path='' as $$
 select d.id,coalesce(d.attendance_kind,d.kind),d.work_date,d.description,d.status,d.status='진행' and a.me=d.route[d.step],
 a.me=d.owner_id and d.kind in ('재직증명서','경력증명서') and d.status='승인'
 from hr_work.requests d cross join (select hr_work.actor() me)a
 where d.owner_id=a.me or a.me=any(d.route) order by d.created_at desc
$$;
