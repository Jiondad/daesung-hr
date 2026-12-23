-- Use the same closed-period and posted-event rules as post_approved_leave.
-- Future approved debits are counted immediately; future new grants are not spendable.
CREATE FUNCTION hr_work.leave_request_capacity(p_employee uuid, p_first_date date, p_exclude uuid DEFAULT NULL)
RETURNS TABLE(opening_as_of date, confirmed_balance numeric, pending_days numeric, available_days numeric, capacity_state text)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=''
AS $$
DECLARE kst_today date:=(now() AT TIME ZONE 'Asia/Seoul')::date; opening public.leave_opening_balances%rowtype; date_balance numeric;
BEGIN
  SELECT * INTO opening FROM public.leave_opening_balances b
  WHERE b.employee_id=p_employee AND b.as_of<=kst_today ORDER BY b.as_of DESC LIMIT 1;
  SELECT coalesce(sum(c.leave_days*cardinality(coalesce(r.work_dates,array[r.work_date]))),0)
  INTO pending_days FROM hr_work.requests r JOIN hr_work.attendance_codebook() c ON c.attendance_kind=r.attendance_kind
  WHERE r.owner_id=p_employee AND r.kind='근태' AND r.status='진행' AND r.id IS DISTINCT FROM p_exclude;
  IF opening.as_of IS NULL THEN capacity_state:='opening_required'; RETURN NEXT; RETURN; END IF;
  opening_as_of:=opening.as_of;
  SELECT opening.days+coalesce(sum(e.days) FILTER(WHERE e.effective_date<=kst_today OR e.days<0 OR (e.event_type='reversal' AND e.source_key LIKE 'hr-cancel:%')),0),
         opening.days+coalesce(sum(e.days) FILTER(WHERE e.effective_date<=least(kst_today,coalesce(p_first_date,kst_today)) OR e.days<0 OR (e.event_type='reversal' AND e.source_key LIKE 'hr-cancel:%')),0)
  INTO confirmed_balance,date_balance FROM public.leave_events e
  WHERE e.employee_id=p_employee AND e.effective_date>opening.as_of;
  available_days:=greatest(0,least(confirmed_balance,date_balance)-pending_days);
  IF p_first_date IS NULL OR NOT isfinite(p_first_date) THEN capacity_state:='invalid_date';
  ELSIF EXISTS(SELECT 1 FROM public.leave_opening_balances b WHERE b.employee_id=p_employee AND b.as_of>=p_first_date) THEN capacity_state:='closed_period';
  ELSE capacity_state:='ready'; END IF;
  RETURN NEXT;
END
$$;
REVOKE ALL ON FUNCTION hr_work.leave_request_capacity(uuid,date,uuid) FROM PUBLIC,anon,authenticated;

-- The client can request its own read-only quote, never another employee's balance.
CREATE FUNCTION public.hr_my_leave_application_capacity(p_first_date date)
RETURNS TABLE(opening_as_of date, confirmed_balance numeric, pending_days numeric, available_days numeric, capacity_state text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE me uuid:=hr_work.actor();
BEGIN
  IF me IS NULL OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Leave unavailable'; END IF;
  RETURN QUERY SELECT * FROM hr_work.leave_request_capacity(me,p_first_date,NULL);
END
$$;
REVOKE ALL ON FUNCTION public.hr_my_leave_application_capacity(date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.hr_my_leave_application_capacity(date) TO authenticated;

-- The existing submit/approve RPCs hold the employee row lock; take that same lock here
-- before reading the ledger and other requests, including direct single-day RPC calls.
CREATE FUNCTION hr_work.guard_leave_application()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=''
AS $$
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
$$;
REVOKE ALL ON FUNCTION hr_work.guard_leave_application() FROM PUBLIC,anon,authenticated;
-- Sorts before post_approved_leave; preserves its final debit/ERP-outbox atomicity.
CREATE TRIGGER annual_leave_application_guard
BEFORE INSERT OR UPDATE OF attendance_kind,work_dates,work_date,owner_id,kind,status ON hr_work.requests
FOR EACH ROW EXECUTE FUNCTION hr_work.guard_leave_application();
