-- The portal shows the authenticated user's own data, assigned approvals, and HR attendance administration.
create function public.hr_portal_documents()
returns table(id uuid,kind text,category text,work_date date,description text,status text,can_decide boolean,can_print boolean,work_dates date[],is_owner boolean,owner_name text,owner_no text,can_cancel boolean,erp_status text)
language sql stable security definer set search_path='' as $$
 with actor as (select hr_work.actor() me,exists(select 1 from public.user_roles r where r.user_id=auth.uid() and r.enabled and r.role in ('admin','super_admin')) admin)
 select d.id,coalesce(d.attendance_kind,d.kind),d.kind,d.work_date,d.description,d.status,
 d.status='진행' and a.me=d.route[d.step],
 a.me=d.owner_id and d.kind in ('재직증명서','경력증명서') and d.status='승인',
 coalesce(d.work_dates,array[d.work_date]),a.me=d.owner_id,e.name,e.employee_no,
 d.kind='근태' and ((d.status='진행' and a.me=d.owner_id) or (d.status='승인' and a.admin and q.request_id is not null and q.delivered_at is null)),
 case when d.kind='근태' and q.request_id is not null then case when q.delivered_at is null then '전송 대기' else '전송 완료' end end
 from hr_work.requests d join public.employees e on e.id=d.owner_id
 left join hr_work.erp_outbox q on q.request_id=d.id cross join actor a
 where a.me is not null and (d.owner_id=a.me or a.me=any(d.route) or (a.admin and d.kind='근태'))
 order by d.created_at desc
$$;
create function public.hr_monthly_attendance(p_employee uuid,p_month date)
returns table(work_date date,is_workday boolean,calendar_label text,approved_kinds text[])
language plpgsql stable security definer set search_path='' as $$
declare me uuid:=hr_work.actor(); first_day date:=date_trunc('month',p_month)::date; target uuid:=coalesce(p_employee,me);
begin
 if me is null or p_month is null or (target<>me and not exists(select 1 from public.user_roles r where r.user_id=auth.uid() and r.enabled and r.role in ('admin','super_admin'))) then raise exception 'Attendance unavailable';end if;
 return query
 select w.work_date,w.is_workday,w.label,coalesce((select array_agg(d.attendance_kind order by d.created_at,d.id) from hr_work.requests d where d.owner_id=target and d.kind='근태' and d.status='승인' and w.work_date=any(coalesce(d.work_dates,array[d.work_date]))),array[]::text[])
 from public.hr_workdays(first_day,(first_day+interval '1 month - 1 day')::date) w;
end $$;
-- Personal planning records are independent from formal leave-promotion notices and approvals.
create table hr_work.leave_plans(
 employee_id uuid not null references public.employees(id),
 planned_date date not null,
 days numeric not null check(days in (0.25,0.5,1)),
 note text not null default '' check(length(note)<=500),
 updated_at timestamptz not null default now(),primary key(employee_id,planned_date)
);
alter table hr_work.leave_plans enable row level security;
revoke all on hr_work.leave_plans from public,anon,authenticated;
create function public.hr_my_leave_plans(p_year integer)
returns table(planned_date date,days numeric,note text)
language sql stable security definer set search_path='' as $$
 select p.planned_date,p.days,p.note from hr_work.leave_plans p where p.employee_id=hr_work.actor() and p.planned_date>=make_date(p_year,1,1) and p.planned_date<make_date(p_year+1,1,1) order by p.planned_date
$$;
create function public.hr_save_leave_plan(p_date date,p_days numeric,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=hr_work.actor(); today date:=(now() at time zone 'Asia/Seoul')::date;
begin
 if me is null or p_date is null then raise exception 'Plan unavailable';end if;
 if p_days is null then delete from hr_work.leave_plans where employee_id=me and planned_date=p_date;return;end if;
 if p_date<today or p_date>today+365 or p_days not in (0.25,0.5,1) or length(coalesce(p_note,''))>500 or not exists(select 1 from public.hr_workdays(p_date,p_date) where is_workday) then raise exception 'Invalid plan';end if;
 insert into hr_work.leave_plans(employee_id,planned_date,days,note) values(me,p_date,p_days,coalesce(p_note,'')) on conflict(employee_id,planned_date) do update set days=excluded.days,note=excluded.note,updated_at=now();
end $$;
create table hr_work.notices(id uuid primary key default gen_random_uuid(),title text not null,body text not null,published_at timestamptz);
create table hr_work.notice_reads(notice_id uuid references hr_work.notices(id),employee_id uuid references public.employees(id),read_at timestamptz not null default now(),primary key(notice_id,employee_id));
alter table hr_work.notices enable row level security;
alter table hr_work.notice_reads enable row level security;
revoke all on hr_work.notices,hr_work.notice_reads from public,anon,authenticated;
create function public.hr_notices()
returns table(id uuid,title text,body text,published_at timestamptz,is_read boolean)
language sql stable security definer set search_path='' as $$
 select n.id,n.title,n.body,n.published_at,exists(select 1 from hr_work.notice_reads r where r.notice_id=n.id and r.employee_id=hr_work.actor())
 from hr_work.notices n where hr_work.actor() is not null and n.published_at<=now() order by n.published_at desc
$$;
create function public.hr_read_notice(p_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=hr_work.actor();
begin
 if me is null or not exists(select 1 from hr_work.notices where id=p_id and published_at<=now()) then raise exception 'Notice unavailable';end if;
 insert into hr_work.notice_reads(notice_id,employee_id) values(p_id,me) on conflict do nothing;
end $$;
revoke all on function public.hr_portal_documents(),public.hr_monthly_attendance(uuid,date),public.hr_my_leave_plans(integer),public.hr_save_leave_plan(date,numeric,text),public.hr_notices(),public.hr_read_notice(uuid) from public,anon;
grant execute on function public.hr_portal_documents(),public.hr_monthly_attendance(uuid,date),public.hr_my_leave_plans(integer),public.hr_save_leave_plan(date,numeric,text),public.hr_notices(),public.hr_read_notice(uuid) to authenticated;
