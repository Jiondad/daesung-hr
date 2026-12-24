ALTER TABLE public.leave_opening_balances ADD COLUMN annual_year integer;
ALTER TABLE public.leave_opening_balances ADD CONSTRAINT leave_opening_annual_year_ck CHECK (annual_year IS NULL OR (annual_year BETWEEN 2027 AND 2100 AND as_of=make_date(annual_year,1,1)-1 AND days>=0));
CREATE SCHEMA hr_annual_private;
REVOKE ALL ON SCHEMA hr_annual_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA hr_annual_private TO authenticated;
CREATE TABLE hr_annual_private.opening_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 employee_id uuid NOT NULL REFERENCES public.employees(id),
 annual_year integer NOT NULL,
 previous_days numeric(8,2),
 new_days numeric(8,2) NOT NULL,
 actor_id uuid,
 reason text NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE hr_annual_private.opening_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE hr_annual_private.opening_audit FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.hr_leave_ledger()
 RETURNS TABLE(employee_no text, name text, hire_date date, as_of date, opening numeric, movement numeric, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select e.employee_no,e.name,e.hire_date,CASE WHEN b.annual_year IS NOT NULL THEN b.as_of+1 ELSE b.as_of END,b.days,
 case when b.as_of is not null then coalesce(m.delta,0) end,b.days+coalesce(m.delta,0)
 from public.employees e
 left join lateral(select lb.as_of,lb.days,lb.annual_year from public.leave_opening_balances lb
   where lb.employee_id=e.id and ((lb.annual_year IS NULL AND extract(year FROM (now() AT TIME ZONE 'Asia/Seoul')::date)<2027 AND lb.as_of<=(now() AT TIME ZONE 'Asia/Seoul')::date) OR lb.annual_year=extract(year FROM (now() AT TIME ZONE 'Asia/Seoul')::date)) order by lb.as_of desc limit 1)b on true
 left join lateral(select sum(le.days) delta from public.leave_events le where le.employee_id=e.id
   and le.effective_date>b.as_of and le.effective_date<=(now() at time zone 'Asia/Seoul')::date)m on true
 where exists(select 1 from public.user_roles r where r.user_id=auth.uid() and r.enabled and r.role in ('admin','super_admin'))
 order by e.position_rank,e.promotion_date,e.original_hire_date,e.employee_no
$function$
;
CREATE OR REPLACE FUNCTION public.hr_my_leave()
 RETURNS TABLE(as_of date, opening numeric, movement numeric, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ SELECT CASE WHEN b.annual_year IS NOT NULL THEN b.as_of+1 ELSE b.as_of END,b.days,CASE WHEN b.as_of IS NOT NULL THEN COALESCE(m.delta,0) END,b.days+COALESCE(m.delta,0) FROM public.employees e LEFT JOIN LATERAL (SELECT lb.as_of,lb.days,lb.annual_year FROM public.leave_opening_balances lb WHERE lb.employee_id=e.id AND ((lb.annual_year IS NULL AND extract(year FROM (now() AT TIME ZONE 'Asia/Seoul')::date)<2027 AND lb.as_of<=(now() AT TIME ZONE 'Asia/Seoul')::date) OR lb.annual_year=extract(year FROM (now() AT TIME ZONE 'Asia/Seoul')::date)) ORDER BY lb.as_of DESC LIMIT 1) b ON true LEFT JOIN LATERAL (SELECT sum(le.days) delta FROM public.leave_events le WHERE le.employee_id=e.id AND le.effective_date>b.as_of AND le.effective_date<=(now() AT TIME ZONE 'Asia/Seoul')::date) m ON true WHERE e.auth_user_id=auth.uid() AND (e.termination_date IS NULL OR e.termination_date>(now() AT TIME ZONE 'Asia/Seoul')::date) AND EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=auth.uid() AND r.enabled) $function$
;
CREATE OR REPLACE FUNCTION public.hr_leave_usage_summary(p_all boolean DEFAULT false)
 RETURNS TABLE(employee_no text, name text, hire_date date, as_of date, opening numeric, used numeric, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT e.employee_no,e.name,e.hire_date,CASE WHEN b.annual_year IS NOT NULL THEN b.as_of+1 ELSE b.as_of END,b.days,
    CASE WHEN b.as_of IS NOT NULL THEN greatest(0,-coalesce(m.use_delta,0)) END,
    b.days+coalesce(m.delta,0)
  FROM public.employees e
  LEFT JOIN LATERAL(
    SELECT lb.as_of,lb.days,lb.annual_year FROM public.leave_opening_balances lb
    WHERE lb.employee_id=e.id AND ((lb.annual_year IS NULL AND extract(year FROM (now() AT TIME ZONE 'Asia/Seoul')::date)<2027 AND lb.as_of<=(now() AT TIME ZONE 'Asia/Seoul')::date) OR lb.annual_year=extract(year FROM (now() AT TIME ZONE 'Asia/Seoul')::date))
    ORDER BY lb.as_of DESC LIMIT 1
  ) b ON true
  LEFT JOIN LATERAL(
    SELECT sum(le.days) AS delta,
      sum(le.days) FILTER (WHERE le.event_type IN ('use','reversal')) AS use_delta
    FROM public.leave_events le
    WHERE le.employee_id=e.id AND le.effective_date>b.as_of
      AND le.effective_date<=(now() AT TIME ZONE 'Asia/Seoul')::date
  ) m ON true
  WHERE EXISTS (
    SELECT 1 FROM public.user_roles r WHERE r.user_id=(SELECT auth.uid()) AND r.enabled
      AND ((p_all IS TRUE AND r.role IN ('admin','super_admin') AND e.leave_management_applies)
        OR (p_all IS FALSE AND e.auth_user_id=(SELECT auth.uid()) AND e.archived_at IS NULL
          AND (e.termination_date IS NULL OR e.termination_date>(now() AT TIME ZONE 'Asia/Seoul')::date)))
  )
  ORDER BY e.position_rank,e.promotion_date,e.original_hire_date,e.employee_no;
$function$
;
CREATE OR REPLACE FUNCTION hr_work.leave_request_capacity(p_employee uuid, p_first_date date, p_exclude uuid DEFAULT NULL::uuid)
 RETURNS TABLE(opening_as_of date, confirmed_balance numeric, pending_days numeric, available_days numeric, capacity_state text)
 LANGUAGE plpgsql SET search_path TO '' AS $function$
DECLARE kst_today date:=(now() AT TIME ZONE 'Asia/Seoul')::date; opening public.leave_opening_balances%rowtype; date_balance numeric; period_end date; target_year int;
BEGIN
 IF p_first_date IS NULL OR NOT isfinite(p_first_date) THEN capacity_state:='invalid_date'; RETURN NEXT; RETURN; END IF;
 target_year:=extract(year FROM p_first_date);
 IF target_year<extract(year FROM kst_today) AND extract(year FROM kst_today)>=2027 THEN capacity_state:='closed_period'; RETURN NEXT; RETURN; END IF;
 SELECT * INTO opening FROM public.leave_opening_balances b WHERE b.employee_id=p_employee
 AND ((target_year>=2027 AND b.annual_year=target_year) OR (target_year<2027 AND b.annual_year IS NULL AND b.as_of<=kst_today))
 ORDER BY b.as_of DESC LIMIT 1;
 IF opening.as_of IS NULL THEN capacity_state:='opening_required'; RETURN NEXT; RETURN; END IF;
 IF p_first_date<=opening.as_of THEN capacity_state:='closed_period'; RETURN NEXT; RETURN; END IF;
 period_end:=CASE WHEN opening.annual_year IS NULL THEN date '2026-12-31' ELSE make_date(opening.annual_year,12,31) END;
 SELECT coalesce(sum(c.leave_days),0) INTO pending_days
 FROM hr_work.requests r JOIN hr_work.attendance_codebook() c ON c.attendance_kind=r.attendance_kind
 CROSS JOIN LATERAL unnest(coalesce(r.work_dates,array[r.work_date])) d(day)
 WHERE r.owner_id=p_employee AND r.kind='근태' AND r.status='진행' AND r.id IS DISTINCT FROM p_exclude
 AND d.day>opening.as_of AND d.day<=period_end;
 opening_as_of:=CASE WHEN opening.annual_year IS NULL THEN opening.as_of ELSE opening.as_of+1 END;
 SELECT opening.days+coalesce(sum(e.days) FILTER(WHERE e.effective_date<=kst_today OR e.days<0 OR (e.event_type='reversal' AND e.source_key LIKE 'hr-cancel:%')),0),
 opening.days+coalesce(sum(e.days) FILTER(WHERE e.effective_date<=least(kst_today,p_first_date) OR e.days<0 OR (e.event_type='reversal' AND e.source_key LIKE 'hr-cancel:%')),0)
 INTO confirmed_balance,date_balance FROM public.leave_events e
 WHERE e.employee_id=p_employee AND e.effective_date>opening.as_of AND e.effective_date<=period_end;
 available_days:=greatest(0,least(confirmed_balance,date_balance)-pending_days);
 capacity_state:='ready'; RETURN NEXT;
END $function$;
CREATE OR REPLACE FUNCTION hr_work.guard_leave_application()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE day_unit numeric; ds date[]; first_day date; needed numeric; q record;
BEGIN
  IF new.kind<>'근태' OR new.attendance_kind IS NULL OR new.status NOT IN ('진행','승인') THEN RETURN new; END IF;
  IF TG_OP='UPDATE' THEN
    IF (new.kind,new.owner_id,new.attendance_kind,new.work_date,new.work_dates,new.status)
       IS NOT DISTINCT FROM (old.kind,old.owner_id,old.attendance_kind,old.work_date,old.work_dates,old.status) THEN RETURN new; END IF;
  END IF;
  SELECT c.leave_days INTO day_unit FROM hr_work.attendance_codebook() c WHERE c.attendance_kind=new.attendance_kind;
  IF day_unit IS NULL THEN RAISE EXCEPTION 'Unmapped attendance'; END IF;
  IF day_unit=0 THEN RETURN new; END IF;
  ds:=coalesce(new.work_dates,array[new.work_date]);
  SELECT min(d.day) INTO first_day FROM unnest(ds) d(day);
  IF EXISTS(SELECT 1 FROM unnest(ds) d(day) WHERE extract(year FROM d.day)<>extract(year FROM first_day)) THEN RAISE EXCEPTION '연차는 연도를 나누어 신청해 주세요.' USING ERRCODE='23514'; END IF;
  needed:=day_unit*cardinality(ds);
  PERFORM 1 FROM public.employees e WHERE e.id=new.owner_id FOR UPDATE;
  SELECT * INTO STRICT q FROM hr_work.leave_request_capacity(new.owner_id,first_day,new.id);
  IF q.capacity_state='opening_required' THEN RAISE EXCEPTION '연차 기초잔액이 등록되지 않았습니다.' USING ERRCODE='23514'; END IF;
  IF q.capacity_state='closed_period' THEN RAISE EXCEPTION '마감된 연차 기간은 신청할 수 없습니다.' USING ERRCODE='23514'; END IF;
  IF q.capacity_state<>'ready' OR needed IS NULL OR needed<=0 OR q.available_days IS NULL OR needed>q.available_days THEN
    RAISE EXCEPTION '신청가능 연차가 부족합니다.' USING ERRCODE='23514';
  END IF;
  RETURN new;
END
$function$
;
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
  select * into opening from public.leave_opening_balances where employee_id=new.owner_id and ((extract(year FROM selected_day)>=2027 AND annual_year=extract(year FROM selected_day)) OR (extract(year FROM selected_day)<2027 AND annual_year IS NULL AND as_of<selected_day)) order by as_of desc limit 1;
  if not found then raise exception 'Opening balance required';end if;
  if exists(select from public.leave_opening_balances where employee_id=new.owner_id and as_of>=selected_day and (annual_year IS NULL OR as_of+1<=(now() AT TIME ZONE 'Asia/Seoul')::date)) then raise exception 'Closed leave period';end if;
  select opening.days+coalesce(sum(le.days),0) into available from public.leave_events le
   where le.employee_id=new.owner_id and le.effective_date>opening.as_of and le.effective_date<=CASE WHEN opening.annual_year IS NULL THEN date '2026-12-31' ELSE make_date(opening.annual_year,12,31) END and (le.effective_date<=selected_day or le.days<0 or (le.event_type='reversal' and le.source_key like 'hr-cancel:%'));
  if available<qty then raise exception 'Insufficient leave';end if;
  if exists(select from hr_work.requests d where d.id<>new.id and d.owner_id=new.owner_id and d.status='승인'
   and d.kind='근태' and selected_day=any(coalesce(d.work_dates,array[d.work_date]))) then raise exception 'Overlapping leave';end if;
  event_key:='hr-request:'||new.id||case when cardinality(days)>1 then ':'||to_char(selected_day,'YYYYMMDD') else '' end;
  insert into public.leave_events(employee_id,effective_date,event_type,days,source_key,reason)
   values(new.owner_id,selected_day,'use',-qty,event_key,new.attendance_kind);
 end loop;
 return new;
end $function$
;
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
 if exists(select 1 from public.leave_opening_balances where employee_id=doc.owner_id and as_of>=d and (annual_year IS NULL OR as_of+1<=(now() AT TIME ZONE 'Asia/Seoul')::date)) then raise exception 'Closed leave period'; end if;
 k:='hr-request:'||doc.id||case when cardinality(ds)>1 then ':'||to_char(d,'YYYYMMDD') else '' end;
 select * into ev from public.leave_events where source_key=k and employee_id=doc.owner_id and effective_date=d and event_type='use' and days=-qty;
 if not found then raise exception 'Original leave event missing'; end if;
 insert into public.leave_events(employee_id,effective_date,event_type,days,source_key,reason) values(doc.owner_id,d,'reversal',qty,'hr-cancel:'||ev.id,trim(p_reason));
 end loop; end if;
 delete from hr_work.erp_outbox where request_id=p_id and delivered_at is null;
else raise exception 'Cancellation unavailable'; end if;
insert into hr_work.cancellations(request_id,actor_id,reason) values(p_id,me,trim(p_reason));
update hr_work.requests set status='취소' where id=p_id;
end $function$
;
CREATE FUNCTION public.hr_annual_leave_ledger(p_year integer)
RETURNS TABLE(employee_no text,name text,hire_date date,as_of date,opening numeric,used numeric,balance numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$
 SELECT e.employee_no,e.name,e.hire_date,CASE WHEN b.annual_year IS NULL THEN b.as_of ELSE b.as_of+1 END,b.days,
 CASE WHEN b.as_of IS NOT NULL THEN greatest(0,-coalesce(m.use_delta,0)) END,
 b.days+coalesce(m.delta,0)
 FROM public.employees e
 LEFT JOIN LATERAL (
  SELECT lb.as_of,lb.days,lb.annual_year FROM public.leave_opening_balances lb WHERE lb.employee_id=e.id
  AND (lb.annual_year=p_year OR (p_year<2027 AND lb.annual_year IS NULL AND extract(year FROM lb.as_of)=p_year))
  ORDER BY lb.as_of DESC LIMIT 1
 ) b ON true
 LEFT JOIN LATERAL (
 SELECT sum(le.days) delta,sum(le.days) FILTER(WHERE le.event_type IN ('use','reversal')) use_delta
 FROM public.leave_events le WHERE le.employee_id=e.id AND le.effective_date>b.as_of AND le.effective_date<=least(make_date(p_year,12,31),(now() AT TIME ZONE 'Asia/Seoul')::date)
 ) m ON true
 WHERE p_year BETWEEN 2026 AND 2100 AND e.leave_management_applies AND e.archived_at IS NULL
 AND EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=(SELECT auth.uid()) AND r.enabled AND r.role IN ('admin','super_admin'))
 ORDER BY e.position_rank,e.promotion_date,e.original_hire_date,e.employee_no
$$;
REVOKE ALL ON FUNCTION public.hr_annual_leave_ledger(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hr_annual_leave_ledger(integer) TO authenticated;
CREATE FUNCTION hr_annual_private.save_opening(p_employee_no text,p_year integer,p_days numeric,p_expected_days numeric,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE employee uuid; old_days numeric; reserved numeric; delta numeric; cutoff date; period_end date;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=auth.uid() AND r.enabled AND r.role IN ('admin','super_admin')) THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 IF p_year IS NULL OR p_year NOT BETWEEN 2027 AND 2100 OR p_days IS NULL OR NOT (p_days BETWEEN 0 AND 999999.99) OR p_days<>round(p_days,2) OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Invalid opening balance or reason'; END IF;
 SELECT e.id INTO employee FROM public.employees e WHERE e.employee_no=p_employee_no AND e.leave_management_applies AND e.archived_at IS NULL FOR UPDATE;
 IF employee IS NULL THEN RAISE EXCEPTION 'Employee unavailable'; END IF;
 cutoff:=make_date(p_year,1,1)-1; period_end:=make_date(p_year,12,31);
 SELECT b.days INTO old_days FROM public.leave_opening_balances b WHERE b.employee_id=employee AND b.annual_year=p_year;
 IF old_days IS DISTINCT FROM p_expected_days THEN RAISE EXCEPTION 'Opening changed; reload'; END IF;
 IF old_days=p_days THEN RETURN; END IF;
 SELECT coalesce(sum(c.leave_days),0) INTO reserved
 FROM hr_work.requests r JOIN hr_work.attendance_codebook() c ON c.attendance_kind=r.attendance_kind
 CROSS JOIN LATERAL unnest(coalesce(r.work_dates,array[r.work_date])) d(day)
 WHERE r.owner_id=employee AND r.kind='근태' AND r.status='진행' AND d.day>cutoff AND d.day<=period_end;
 SELECT coalesce(sum(le.days),0) INTO delta FROM public.leave_events le WHERE le.employee_id=employee AND le.effective_date>cutoff AND le.effective_date<=period_end
 AND (le.days<0 OR le.effective_date<=(now() AT TIME ZONE 'Asia/Seoul')::date OR (le.event_type='reversal' AND le.source_key LIKE 'hr-cancel:%'));
 IF p_days+delta<reserved THEN RAISE EXCEPTION 'Opening would be below committed or reserved leave'; END IF;
 INSERT INTO public.leave_opening_balances(employee_id,as_of,days,annual_year) VALUES(employee,cutoff,p_days,p_year)
 ON CONFLICT(employee_id,as_of) DO UPDATE SET days=excluded.days WHERE public.leave_opening_balances.annual_year=excluded.annual_year;
 IF NOT FOUND THEN RAISE EXCEPTION 'Opening conflict'; END IF;
 INSERT INTO hr_annual_private.opening_audit(employee_id,annual_year,previous_days,new_days,actor_id,reason)
 VALUES(employee,p_year,old_days,p_days,auth.uid(),trim(p_reason));
END $$;
REVOKE ALL ON FUNCTION hr_annual_private.save_opening(text,integer,numeric,numeric,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION hr_annual_private.save_opening(text,integer,numeric,numeric,text) TO authenticated;
CREATE FUNCTION public.hr_save_annual_leave_opening(p_employee_no text,p_year integer,p_days numeric,p_expected_days numeric,p_reason text)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path TO '' AS $$
 SELECT hr_annual_private.save_opening(p_employee_no,p_year,p_days,p_expected_days,p_reason)
$$;
REVOKE ALL ON FUNCTION public.hr_save_annual_leave_opening(text,integer,numeric,numeric,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hr_save_annual_leave_opening(text,integer,numeric,numeric,text) TO authenticated;
