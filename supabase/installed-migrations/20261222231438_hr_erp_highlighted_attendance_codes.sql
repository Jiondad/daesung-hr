-- ERP E_DILIG: the 13 highlighted codes. 17 keeps distinct AM/PM request labels.
-- The private codebook is the source for approval, leave debit, and outgoing expected FG_MONEY.
CREATE FUNCTION hr_work.attendance_codebook()
 RETURNS TABLE(attendance_kind text,cd_dilig text,fg_money text,leave_days numeric)
 LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path TO ''
 AS $function$
 VALUES
 ('연차휴가'::text,'02'::text,'1'::text,1::numeric),
 ('보건휴가'::text,'03'::text,'0'::text,0::numeric),
 ('산재병가'::text,'06'::text,'0'::text,0::numeric),
 ('유급휴가'::text,'07'::text,'1'::text,0::numeric),
 ('무급휴가'::text,'08'::text,'0'::text,0::numeric),
 ('사외근무'::text,'09'::text,'1'::text,0::numeric),
 ('교육/훈련'::text,'13'::text,'1'::text,0::numeric),
 ('휴직'::text,'14'::text,'0'::text,0::numeric),
 ('병가'::text,'15'::text,'0'::text,0::numeric),
 ('오전 반차'::text,'17'::text,'1'::text,0.5::numeric),
 ('오후 반차'::text,'17'::text,'1'::text,0.5::numeric),
 ('육아휴직'::text,'19'::text,'1'::text,0::numeric),
 ('출산유급'::text,'20'::text,'1'::text,0::numeric),
 ('반반차'::text,'22'::text,'1'::text,0.25::numeric)
 $function$;
REVOKE ALL ON FUNCTION hr_work.attendance_codebook() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.hr_submit(p_key uuid, p_kind text, p_date date, p_description text, p_attendance text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid:=hr_work.actor(); result uuid; current_kind text;
begin
 if p_kind='근태' then
  if me is null or not exists(select 1 from hr_work.attendance_codebook() c where c.attendance_kind=p_attendance) then raise exception 'Unmapped attendance';end if;
  perform 1 from public.employees where id=me for update;
 elsif p_attendance is not null then raise exception 'Invalid certificate'; end if;
 result:=hr_work.hr_submit(p_key,p_kind,p_date,p_description);
 select attendance_kind into current_kind from hr_work.requests where id=result for update;
 if current_kind is not null and current_kind is distinct from p_attendance then raise exception 'Request key conflict';end if;
 if p_kind='근태' and current_kind is null and exists(select 1 from hr_work.requests d where d.owner_id=me and d.id<>result and d.kind='근태' and d.status in ('진행','승인') and p_date=any(coalesce(d.work_dates,array[d.work_date]))) then raise exception 'Overlapping attendance';end if;
 update hr_work.requests set attendance_kind=p_attendance where id=result and attendance_kind is null and p_attendance is not null;
 return result;
end $function$;
CREATE OR REPLACE FUNCTION public.hr_submit_range(p_key uuid, p_kind text, p_dates date[], p_description text, p_attendance text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid:=hr_work.actor(); result uuid; original date[]; allowed boolean; 
begin
 if me is null or p_dates is null or cardinality(p_dates) not between 1 and 366 or array_position(p_dates,null) is not null or p_dates is distinct from array(select distinct x from unnest(p_dates) x order by x) or p_dates[cardinality(p_dates)]-p_dates[1]>365 then raise exception 'Invalid dates';end if;
 if p_kind<>'근태' and cardinality(p_dates)<>1 then raise exception 'Certificate requires one date';end if;
 perform 1 from public.employees where id=me for update;
 result:=public.hr_submit(p_key,p_kind,p_dates[1],p_description,p_attendance);
 select work_dates into original from hr_work.requests where id=result for update;
 if original is not null and original is distinct from p_dates then raise exception 'Request key conflict';end if;
 if original is null then
  if p_kind='근태' and exists(select from hr_work.requests d where d.owner_id=me and d.id<>result and d.kind='근태' and d.status in ('진행','승인') and coalesce(d.work_dates,array[d.work_date]) && p_dates) then raise exception 'Overlapping attendance';end if;
  update hr_work.requests set work_dates=p_dates where id=result and status='진행';
  if not found then raise exception 'Request already completed';end if;
 end if;
 return result;
end $function$;
CREATE OR REPLACE FUNCTION hr_work.validate_attendance_workdays()
 RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path TO ''
AS $function$
begin
 if new.kind='근태' and new.status in ('진행','승인') then
   -- hr_submit inserts the initial request before setting attendance_kind.
   if new.attendance_kind is null then
     if new.status='승인' then raise exception 'Unmapped attendance';end if;
     return new;
   end if;
   if not exists(select 1 from hr_work.attendance_codebook() c where c.attendance_kind=new.attendance_kind) then raise exception 'Unmapped attendance';end if;
   if exists(select 1 from unnest(coalesce(new.work_dates,array[new.work_date])) d(day)
      left join public.work_calendar c on c.calendar_date=d.day
      where not isfinite(d.day) or extract(isodow from d.day)>5 or c.is_workday is false) then
     raise exception '휴무일은 해당 근태 신청에 포함할 수 없습니다.' using errcode='23514';
   end if;
   -- Reject conflicting pre-existing requests at approval as well. Do not rewrite their history.
   if new.status='승인' then perform 1 from public.employees where id=new.owner_id for update; end if;
   if new.status='승인' and exists(select 1 from hr_work.requests d
      where d.owner_id=new.owner_id and d.id<>new.id and d.kind='근태' and d.status='승인'
        and coalesce(d.work_dates,array[d.work_date]) && coalesce(new.work_dates,array[new.work_date])) then
     raise exception 'Overlapping attendance';
   end if;
 end if;
 return new;
end $function$;
CREATE OR REPLACE FUNCTION hr_work.post_approved_leave()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare opening public.leave_opening_balances%rowtype; qty numeric; available numeric; selected_day date; days date[]; event_key text;
begin
 if old.status='승인' or new.status<>'승인' or new.kind<>'근태' then return new;end if;
 select c.leave_days into qty from hr_work.attendance_codebook() c where c.attendance_kind=new.attendance_kind;
 if qty is null then raise exception 'Unmapped attendance';end if;
 if qty=0 then return new;end if;
 perform 1 from public.employees where id=new.owner_id for update;
 days:=coalesce(new.work_dates,array[new.work_date]);
 foreach selected_day in array days loop
  select * into opening from public.leave_opening_balances where employee_id=new.owner_id and as_of<selected_day order by as_of desc limit 1;
  if not found then raise exception 'Opening balance required';end if;
  if exists(select from public.leave_opening_balances where employee_id=new.owner_id and as_of>=selected_day) then raise exception 'Closed leave period';end if;
  select opening.days+coalesce(sum(le.days),0) into available from public.leave_events le
   where le.employee_id=new.owner_id and le.effective_date>opening.as_of and (le.effective_date<=selected_day or le.days<0 or (le.event_type='reversal' and le.source_key like 'hr-cancel:%'));
  if available<qty then raise exception 'Insufficient leave';end if;
  if exists(select from hr_work.requests d where d.id<>new.id and d.owner_id=new.owner_id and d.status='승인'
   and d.kind='근태' and selected_day=any(coalesce(d.work_dates,array[d.work_date]))) then raise exception 'Overlapping leave';end if;
  event_key:='hr-request:'||new.id||case when cardinality(days)>1 then ':'||to_char(selected_day,'YYYYMMDD') else '' end;
  insert into public.leave_events(employee_id,effective_date,event_type,days,source_key,reason)
   values(new.owner_id,selected_day,'use',-qty,event_key,new.attendance_kind);
 end loop;
 return new;
end $function$;
CREATE OR REPLACE FUNCTION public.hr_cancel_request(p_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid:=hr_work.actor(); doc hr_work.requests%rowtype; d date; ds date[]; qty numeric; k text; ev public.leave_events%rowtype; sent timestamptz;
begin
if me is null or p_reason is null or length(trim(p_reason)) not between 1 and 500 then raise exception 'Cancellation unavailable'; end if;
select * into doc from hr_work.requests where id=p_id for update;
if not found or doc.kind<>'근태' then raise exception 'Cancellation unavailable'; end if;
if doc.status='진행' then
 if doc.owner_id<>me then raise exception 'Cancellation unavailable'; end if;
elsif doc.status='승인' then
 if not exists(select 1 from public.user_roles where user_id=auth.uid() and enabled and role in ('admin','super_admin')) then raise exception 'Cancellation unavailable'; end if;
 select delivered_at into sent from hr_work.erp_outbox where request_id=p_id for update;
 if not found or sent is not null then raise exception 'ERP cancellation unavailable'; end if;
 perform 1 from public.employees where id=doc.owner_id for update;
 select c.leave_days into qty from hr_work.attendance_codebook() c where c.attendance_kind=doc.attendance_kind;
 if qty is null then raise exception 'Unmapped attendance';end if;
 ds:=coalesce(doc.work_dates,array[doc.work_date]);
 if qty>0 then foreach d in array ds loop
 if exists(select 1 from public.leave_opening_balances where employee_id=doc.owner_id and as_of>=d) then raise exception 'Closed leave period'; end if;
 k:='hr-request:'||doc.id||case when cardinality(ds)>1 then ':'||to_char(d,'YYYYMMDD') else '' end;
 select * into ev from public.leave_events where source_key=k and employee_id=doc.owner_id and effective_date=d and event_type='use' and days=-qty;
 if not found then raise exception 'Original leave event missing'; end if;
 insert into public.leave_events(employee_id,effective_date,event_type,days,source_key,reason) values(doc.owner_id,d,'reversal',qty,'hr-cancel:'||ev.id,trim(p_reason));
 end loop; end if;
 delete from hr_work.erp_outbox where request_id=p_id and delivered_at is null;
else raise exception 'Cancellation unavailable'; end if;
insert into hr_work.cancellations(request_id,actor_id,reason) values(p_id,me,trim(p_reason));
update hr_work.requests set status='취소' where id=p_id;
end $function$;
CREATE OR REPLACE FUNCTION hr_work.attendance_review_snapshot(p_employee uuid, p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare v_days jsonb; v_summary jsonb; v_fingerprint text; v_last record;
begin
 if p_employee is null or p_month is null or not isfinite(p_month) or extract(day from p_month)<>1
    or not exists(select 1 from public.employees where id=p_employee) then
  raise exception 'Attendance unavailable';
 end if;
 with days as (
  select d.work_date,d.is_workday,d.calendar_label,d.approved_kinds,
    a.clock_in,a.clock_out,a.late_minutes,a.early_minutes,a.out_minutes,a.overtime_hours,a.overnight_hours,a.night_hours,a.special_15_hours,a.special_20_hours,a.special_25_hours,
    least(1,coalesce((select sum(c.leave_days) from hr_work.attendance_codebook() c where c.attendance_kind=any(d.approved_kinds)),0))::numeric as annual_days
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
end $function$;
-- Keep the existing output column order and append the expected FG_MONEY and E_DESCR aliases.
-- The Oracle receiver must verify E_DILIG.FG_MONEY and the actual target DB constraints.
CREATE OR REPLACE VIEW hr_work.pending_erp_attendance AS
SELECT q.request_id,e.employee_no AS cd_emp,to_char(selected_day.day::timestamp,'YYYYMM') AS dt_yymm,
 to_char(selected_day.day::timestamp,'YYYYMMDD') AS dt_day,codes.cd_dilig,
 '0'::text AS fg_work,'0'::text AS fg_penal,'Y'::text AS input_cls,
 (extract(dow FROM selected_day.day)::integer+1)::text AS week_cls,e.employee_no AS user_id,
 to_char(d.created_at AT TIME ZONE 'Asia/Seoul','YYYYMMDDHH24MISS') AS use_date,
 d.attendance_kind,d.description,codes.fg_money,d.description AS e_descr
FROM hr_work.erp_outbox q JOIN hr_work.requests d ON d.id=q.request_id JOIN public.employees e ON e.id=d.owner_id
 JOIN hr_work.attendance_codebook() codes ON codes.attendance_kind=d.attendance_kind
 CROSS JOIN LATERAL unnest(coalesce(d.work_dates,array[d.work_date])) selected_day(day)
WHERE q.delivered_at IS NULL AND d.status='승인' AND d.kind='근태';
REVOKE ALL ON hr_work.pending_erp_attendance FROM PUBLIC,anon,authenticated;

REVOKE ALL ON FUNCTION public.hr_submit(uuid,text,date,text,text),public.hr_submit_range(uuid,text,date[],text,text),public.hr_cancel_request(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.hr_submit(uuid,text,date,text,text),public.hr_submit_range(uuid,text,date[],text,text),public.hr_cancel_request(uuid,text) TO authenticated;
