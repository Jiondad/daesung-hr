-- Monthly self-review; ERP actuals remain empty until authoritative import.
create table hr_work.attendance_actuals (
 employee_id uuid not null references public.employees(id),
 work_date date not null,
 clock_in time, clock_out time,
 late_minutes integer check (late_minutes between 0 and 1440),
 early_minutes integer check (early_minutes between 0 and 1440),
 out_minutes integer check (out_minutes between 0 and 1440),
 overtime_hours numeric(7,3) check (overtime_hours between 0 and 24),
 overnight_hours numeric(7,3) check (overnight_hours between 0 and 24),
 night_hours numeric(7,3) check (night_hours between 0 and 24),
 special_15_hours numeric(7,3) check (special_15_hours between 0 and 24),
 special_20_hours numeric(7,3) check (special_20_hours between 0 and 24),
 special_25_hours numeric(7,3) check (special_25_hours between 0 and 24),
 primary key(employee_id,work_date)
);
alter table hr_work.attendance_actuals enable row level security;
revoke all on hr_work.attendance_actuals from public,anon,authenticated;
comment on table hr_work.attendance_actuals is 'Authoritative ERP daily actuals; NULL means not supplied, 0 means explicit zero. Hours are decimal hours, late/early/out minutes. No browser write access.';
create table hr_work.attendance_confirmations (
 id bigint generated always as identity primary key,
 employee_id uuid not null references public.employees(id),
 report_month date not null check (extract(day from report_month)=1),
 fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
 confirmed_at timestamptz not null default clock_timestamp(),
 confirmed_by uuid not null,
 snapshot jsonb not null
);
create index attendance_confirmations_latest on hr_work.attendance_confirmations(employee_id,report_month,confirmed_at desc,id desc);
alter table hr_work.attendance_confirmations enable row level security;
revoke all on hr_work.attendance_confirmations from public,anon,authenticated;
-- Private helper: existing monthly function enforces own/admin read authorization.
create function hr_work.attendance_review_snapshot(p_employee uuid,p_month date)
returns jsonb language plpgsql stable set search_path to ''
as $$
declare v_days jsonb; v_summary jsonb; v_fingerprint text; v_last record;
begin
 if p_employee is null or p_month is null or not isfinite(p_month) or extract(day from p_month)<>1
    or not exists(select 1 from public.employees where id=p_employee) then
  raise exception 'Attendance unavailable';
 end if;
 with days as (
  select d.work_date,d.is_workday,d.calendar_label,d.approved_kinds,
    a.clock_in,a.clock_out,a.late_minutes,a.early_minutes,a.out_minutes,a.overtime_hours,a.overnight_hours,a.night_hours,a.special_15_hours,a.special_20_hours,a.special_25_hours,
    (case when '연차휴가'=any(d.approved_kinds) then 1 else
      (case when '오전 반차'=any(d.approved_kinds) then 0.5 else 0 end)+
      (case when '오후 반차'=any(d.approved_kinds) then 0.5 else 0 end) end)::numeric as annual_days
  from public.hr_monthly_attendance(p_employee,p_month) d
  left join hr_work.attendance_actuals a on a.employee_id=p_employee and a.work_date=d.work_date
 )
 select jsonb_agg(to_jsonb(d) order by d.work_date),
   jsonb_build_object('annual_days',coalesce(sum(d.annual_days),0),
     'overtime_hours',sum(d.overtime_hours),'overtime_known_days',count(d.overtime_hours),
     'special_hours',sum(case when d.special_15_hours is not null or d.special_20_hours is not null or d.special_25_hours is not null
       then coalesce(d.special_15_hours,0)+coalesce(d.special_20_hours,0)+coalesce(d.special_25_hours,0) end),
     'special_known_days',count(*) filter(where d.special_15_hours is not null and d.special_20_hours is not null and d.special_25_hours is not null),
     'calendar_days',count(*))
 into v_days,v_summary from days d;
 v_fingerprint:=encode(sha256(convert_to(jsonb_build_object('employee',p_employee,'month',p_month,'days',v_days)::text,'UTF8')),'hex');
 select c.fingerprint,c.confirmed_at into v_last from hr_work.attendance_confirmations c
 where c.employee_id=p_employee and c.report_month=p_month order by c.confirmed_at desc,c.id desc limit 1;
 return jsonb_build_object('days',v_days,'summary',v_summary,'fingerprint',v_fingerprint,
   'confirmation',jsonb_build_object('state',case when v_last.confirmed_at is null then 'unconfirmed'
     when v_last.fingerprint=v_fingerprint then 'confirmed' else 'changed' end,'confirmed_at',v_last.confirmed_at));
end $$;
revoke all on function hr_work.attendance_review_snapshot(uuid,date) from public,anon,authenticated;

create function public.hr_monthly_attendance_review(p_employee uuid,p_month date)
returns jsonb language plpgsql stable security definer set search_path to ''
as $$
declare me uuid:=hr_work.actor(); target uuid:=coalesce(p_employee,me);
begin
 if me is null or (target<>me and not exists(select 1 from public.user_roles r where r.user_id=auth.uid() and r.enabled and r.role in ('admin','super_admin'))) then
   raise exception 'Attendance unavailable';
 end if;
 return hr_work.attendance_review_snapshot(target,p_month);
end $$;
revoke all on function public.hr_monthly_attendance_review(uuid,date) from public,anon,authenticated;
grant execute on function public.hr_monthly_attendance_review(uuid,date) to authenticated;

-- No employee-id parameter: administrators cannot confirm on behalf of another person.
create function public.hr_confirm_monthly_attendance(p_month date,p_fingerprint text)
returns jsonb language plpgsql volatile security definer set search_path to ''
as $$
declare me uuid:=hr_work.actor(); v_review jsonb;
begin
 if me is null or p_month is null or not isfinite(p_month) or extract(day from p_month)<>1
   or p_month>date_trunc('month',now() at time zone 'Asia/Seoul')::date or p_fingerprint is null then
  raise exception 'Confirmation unavailable';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(me::text||':'||p_month::text,0));
 v_review:=hr_work.attendance_review_snapshot(me,p_month);
 if v_review->>'fingerprint' is distinct from p_fingerprint then raise exception 'Attendance changed';end if;
 if v_review->'confirmation'->>'state'<>'confirmed' then
  insert into hr_work.attendance_confirmations(employee_id,report_month,fingerprint,confirmed_by,snapshot)
  values(me,p_month,p_fingerprint,auth.uid(),jsonb_build_object('days',v_review->'days','summary',v_review->'summary'));
 end if;
 return hr_work.attendance_review_snapshot(me,p_month);
end $$;
revoke all on function public.hr_confirm_monthly_attendance(date,text) from public,anon,authenticated;
grant execute on function public.hr_confirm_monthly_attendance(date,text) to authenticated;
