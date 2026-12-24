-- Retirement registration: retain history; register only an effective (not future) retirement.
-- Termination date is the first non-employed day (matches hr_work.actor()).
BEGIN;
-- Prevent the normal employee editor (or direct REST client) bypassing retirement validation.
REVOKE INSERT(termination_date), UPDATE(termination_date) ON public.employees FROM PUBLIC,authenticated,anon;
-- Existing date records must not be annual-leave management targets. No rows are deleted.
UPDATE public.employees SET leave_management_applies=false
WHERE termination_date IS NOT NULL AND termination_date <= (now() AT TIME ZONE 'Asia/Seoul')::date AND leave_management_applies;
CREATE FUNCTION hr_work.retirement_leave_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.termination_date IS NOT NULL AND NEW.leave_management_applies THEN
   NEW.leave_management_applies:=false;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hr_work.retirement_leave_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER retirement_leave_guard BEFORE INSERT OR UPDATE OF termination_date,leave_management_applies
 ON public.employees FOR EACH ROW EXECUTE FUNCTION hr_work.retirement_leave_guard();

CREATE SCHEMA hr_retirement;
REVOKE ALL ON SCHEMA hr_retirement FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA hr_retirement TO authenticated;
CREATE FUNCTION hr_retirement.register_retirement(p_id uuid,p_date date,p_expected_date date)
 RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor_role text; target public.employees%rowtype; target_role text;
        today date:=(now() AT TIME ZONE 'Asia/Seoul')::date;
BEGIN
 SELECT r.role INTO actor_role FROM public.user_roles r
 JOIN public.employees e ON e.auth_user_id=r.user_id
 WHERE r.user_id=auth.uid() AND r.enabled AND e.archived_at IS NULL
 AND (e.termination_date IS NULL OR e.termination_date>today);
 IF actor_role IS NULL OR actor_role NOT IN ('admin','super_admin') THEN
  RAISE EXCEPTION 'Staff administration permission required' USING ERRCODE='42501';
 END IF;
 SELECT * INTO target FROM public.employees WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR target.archived_at IS NOT NULL THEN RETURN 'not_found'; END IF;
 SELECT role INTO target_role FROM public.user_roles WHERE user_id=target.auth_user_id FOR UPDATE;
 IF target.auth_user_id=auth.uid() OR target.intended_role='super_admin' OR target_role='super_admin'
  OR (actor_role='admin' AND (target.intended_role='admin' OR target_role='admin')) THEN RETURN 'protected'; END IF;
 IF target.termination_date IS DISTINCT FROM p_expected_date THEN RETURN 'state_changed'; END IF;
 IF p_date IS NULL OR NOT isfinite(p_date) OR p_date<=target.hire_date OR p_date>today THEN RETURN 'invalid_date'; END IF;
 IF EXISTS(SELECT 1 FROM hr_work.requests d WHERE d.status='진행' AND (d.owner_id=p_id OR p_id=ANY(d.route))) THEN RETURN 'pending_documents'; END IF;
 IF EXISTS(SELECT 1 FROM hr_work.routes r JOIN public.employees e ON e.id=r.employee
  WHERE e.id<>p_id AND e.archived_at IS NULL AND (e.termination_date IS NULL OR e.termination_date>today)
  AND p_id=ANY(r.approvers)) THEN RETURN 'approval_route'; END IF;
 IF EXISTS(SELECT 1 FROM hr_work.requests d CROSS JOIN LATERAL unnest(coalesce(d.work_dates,ARRAY[d.work_date])) x(day)
  WHERE d.owner_id=p_id AND d.kind='근태' AND d.status='승인' AND x.day>=p_date) THEN RETURN 'approved_after_retirement'; END IF;
 -- The employee audit trigger records previous/new date and leave applicability.
 UPDATE public.employees SET termination_date=p_date,leave_management_applies=false WHERE id=p_id;
 -- Disabled role also stops existing-session API access; never delete an account or historical documents.
 UPDATE public.user_roles SET enabled=false WHERE user_id=target.auth_user_id AND enabled;
 RETURN 'registered';
END $$;
REVOKE ALL ON FUNCTION hr_retirement.register_retirement(uuid,date,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION hr_retirement.register_retirement(uuid,date,date) TO authenticated;
CREATE FUNCTION public.hr_register_retirement(p_id uuid,p_date date,p_expected_date date DEFAULT NULL)
 RETURNS text LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT hr_retirement.register_retirement(p_id,p_date,p_expected_date)
$$;
REVOKE ALL ON FUNCTION public.hr_register_retirement(uuid,date,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.hr_register_retirement(uuid,date,date) TO authenticated;

-- Independent retirement lookup: active annual-leave employees AND retired employees,
-- even though leave_management_applies=false. Read-only via existing RLS.
CREATE FUNCTION public.hr_retirement_settlement_summary(p_employee_no text DEFAULT NULL)
RETURNS TABLE(employee_no text,name text,hire_date date,termination_date date,last_work_date date,balance_as_of date,as_of date,opening numeric,used numeric,balance numeric)
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT e.employee_no,e.name,e.hire_date,e.termination_date,
  CASE WHEN e.termination_date IS NULL THEN k.today ELSE e.termination_date-1 END,
  dates.cutoff,CASE WHEN b.annual_year IS NULL THEN b.as_of ELSE b.as_of+1 END,b.days,
  CASE WHEN b.as_of IS NOT NULL THEN greatest(0,-coalesce(m.use_delta,0)) END,
  b.days+coalesce(m.delta,0)
 FROM public.employees e
 CROSS JOIN LATERAL (SELECT (now() AT TIME ZONE 'Asia/Seoul')::date AS today) k
 CROSS JOIN LATERAL (SELECT least(k.today,coalesce(e.termination_date-1,k.today)) AS cutoff) dates
 LEFT JOIN LATERAL (
  SELECT lb.as_of,lb.days,lb.annual_year FROM public.leave_opening_balances lb
  WHERE lb.employee_id=e.id AND lb.as_of<=dates.cutoff
   AND (lb.annual_year=extract(year FROM dates.cutoff) OR
     (extract(year FROM dates.cutoff)<2027 AND lb.annual_year IS NULL AND extract(year FROM lb.as_of)=extract(year FROM dates.cutoff)))
  ORDER BY lb.as_of DESC LIMIT 1
 ) b ON true
 LEFT JOIN LATERAL (
  SELECT sum(le.days) delta,sum(le.days) FILTER(WHERE le.event_type IN ('use','reversal')) use_delta
  FROM public.leave_events le WHERE le.employee_id=e.id AND le.effective_date>b.as_of AND le.effective_date<=dates.cutoff
 ) m ON true
 WHERE (p_employee_no IS NULL OR e.employee_no=p_employee_no)
 AND ((e.leave_management_applies AND e.archived_at IS NULL) OR e.termination_date IS NOT NULL)
 AND EXISTS(SELECT 1 FROM public.user_roles r JOIN public.employees a ON a.auth_user_id=r.user_id
  WHERE r.user_id=(SELECT auth.uid()) AND r.enabled AND r.role IN ('admin','super_admin')
   AND a.archived_at IS NULL AND (a.termination_date IS NULL OR a.termination_date>k.today))
 ORDER BY e.position_rank,e.promotion_date,e.original_hire_date,e.employee_no
$$;
REVOKE ALL ON FUNCTION public.hr_retirement_settlement_summary(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.hr_retirement_settlement_summary(text) TO authenticated;
CREATE OR REPLACE FUNCTION public.hr_annual_leave_ledger(p_year integer)
 RETURNS TABLE(employee_no text, name text, hire_date date, as_of date, opening numeric, used numeric, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
 WHERE p_year BETWEEN 2026 AND 2100 AND e.leave_management_applies AND e.archived_at IS NULL AND e.termination_date IS NULL
 AND EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=(SELECT auth.uid()) AND r.enabled AND r.role IN ('admin','super_admin'))
 ORDER BY e.position_rank,e.promotion_date,e.original_hire_date,e.employee_no
$function$
;
COMMIT;
