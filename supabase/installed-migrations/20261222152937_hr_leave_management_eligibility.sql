-- Eligibility controls the administrative leave ledger only. Employee, login,
-- leave transactions, and individual entitlement calculations remain intact.
ALTER TABLE public.employees
  ADD COLUMN leave_management_applies boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.employees.leave_management_applies IS
  'Include this employee in the administrative leave ledger; does not change individual leave entitlements or history.';
GRANT SELECT(leave_management_applies), INSERT(leave_management_applies), UPDATE(leave_management_applies) ON public.employees TO authenticated;
-- Existing admin-only RLS policies for employee INSERT/UPDATE remain unchanged.
-- Read-only leave summary: actual usage excludes non-use movements.
CREATE OR REPLACE FUNCTION public.hr_leave_usage_summary(p_all boolean DEFAULT false)
RETURNS TABLE(employee_no text, name text, hire_date date, as_of date, opening numeric, used numeric, balance numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO ''
AS $function$
  SELECT e.employee_no,e.name,e.hire_date,b.as_of,b.days,
    CASE WHEN b.as_of IS NOT NULL THEN greatest(0,-coalesce(m.use_delta,0)) END,
    b.days+coalesce(m.delta,0)
  FROM public.employees e
  LEFT JOIN LATERAL(
    SELECT lb.as_of,lb.days FROM public.leave_opening_balances lb
    WHERE lb.employee_id=e.id AND lb.as_of<=(now() AT TIME ZONE 'Asia/Seoul')::date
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
$function$;
REVOKE ALL ON FUNCTION public.hr_leave_usage_summary(boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.hr_leave_usage_summary(boolean) TO authenticated;
