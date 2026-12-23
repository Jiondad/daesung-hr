BEGIN;
CREATE TEMP TABLE employees(id uuid PRIMARY KEY) ON COMMIT DROP;
CREATE TEMP TABLE leave_opening_balances(employee_id uuid,as_of date,days numeric) ON COMMIT DROP;
CREATE TEMP TABLE leave_events(employee_id uuid,effective_date date,event_type text,days numeric,source_key text) ON COMMIT DROP;
CREATE TEMP TABLE requests(id uuid PRIMARY KEY,owner_id uuid,kind text,attendance_kind text,status text,work_date date,work_dates date[]) ON COMMIT DROP;
CREATE FUNCTION pg_temp.leave_request_capacity(p_employee uuid, p_first_date date, p_exclude uuid DEFAULT NULL)
RETURNS TABLE(opening_as_of date, confirmed_balance numeric, pending_days numeric, available_days numeric, capacity_state text)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=''
AS $$
DECLARE kst_today date:=(now() AT TIME ZONE 'Asia/Seoul')::date; opening pg_temp.leave_opening_balances%rowtype; date_balance numeric;
BEGIN
  SELECT * INTO opening FROM pg_temp.leave_opening_balances b
  WHERE b.employee_id=p_employee AND b.as_of<=kst_today ORDER BY b.as_of DESC LIMIT 1;
  SELECT coalesce(sum(c.leave_days*cardinality(coalesce(r.work_dates,array[r.work_date]))),0)
  INTO pending_days FROM pg_temp.requests r JOIN hr_work.attendance_codebook() c ON c.attendance_kind=r.attendance_kind
  WHERE r.owner_id=p_employee AND r.kind='근태' AND r.status='진행' AND r.id IS DISTINCT FROM p_exclude;
  IF opening.as_of IS NULL THEN capacity_state:='opening_required'; RETURN NEXT; RETURN; END IF;
  opening_as_of:=opening.as_of;
  SELECT opening.days+coalesce(sum(e.days) FILTER(WHERE e.effective_date<=kst_today OR e.days<0 OR (e.event_type='reversal' AND e.source_key LIKE 'hr-cancel:%')),0),
         opening.days+coalesce(sum(e.days) FILTER(WHERE e.effective_date<=least(kst_today,coalesce(p_first_date,kst_today)) OR e.days<0 OR (e.event_type='reversal' AND e.source_key LIKE 'hr-cancel:%')),0)
  INTO confirmed_balance,date_balance FROM pg_temp.leave_events e
  WHERE e.employee_id=p_employee AND e.effective_date>opening.as_of;
  available_days:=greatest(0,least(confirmed_balance,date_balance)-pending_days);
  IF p_first_date IS NULL OR NOT isfinite(p_first_date) THEN capacity_state:='invalid_date';
  ELSIF EXISTS(SELECT 1 FROM pg_temp.leave_opening_balances b WHERE b.employee_id=p_employee AND b.as_of>=p_first_date) THEN capacity_state:='closed_period';
  ELSE capacity_state:='ready'; END IF;
  RETURN NEXT;
END
$$;
CREATE FUNCTION pg_temp.guard_leave_application()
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
  PERFORM 1 FROM pg_temp.employees e WHERE e.id=new.owner_id FOR UPDATE;
  SELECT * INTO STRICT q FROM pg_temp.leave_request_capacity(new.owner_id,first_day,new.id);
  IF q.capacity_state='opening_required' THEN RAISE EXCEPTION '연차 기초잔액이 등록되지 않았습니다.' USING ERRCODE='23514'; END IF;
  IF q.capacity_state='closed_period' THEN RAISE EXCEPTION '마감된 연차 기간은 신청할 수 없습니다.' USING ERRCODE='23514'; END IF;
  IF q.capacity_state<>'ready' OR needed IS NULL OR needed<=0 OR q.available_days IS NULL OR needed>q.available_days THEN
    RAISE EXCEPTION '신청가능 연차가 부족합니다.' USING ERRCODE='23514';
  END IF;
  RETURN new;
END
$$;

CREATE TRIGGER annual_leave_application_guard BEFORE INSERT OR UPDATE OF attendance_kind,work_dates,work_date,owner_id,kind,status ON pg_temp.requests FOR EACH ROW EXECUTE FUNCTION pg_temp.guard_leave_application();
DO $test$
DECLARE emp uuid:='00000000-0000-4000-a000-000000000001'; missing uuid:='00000000-0000-4000-a000-000000000002'; d date:=(now() AT TIME ZONE 'Asia/Seoul')::date; q record; a uuid:='00000000-0000-4000-a000-000000000010'; b uuid:='00000000-0000-4000-a000-000000000011'; c uuid:='00000000-0000-4000-a000-000000000012';
BEGIN
 INSERT INTO pg_temp.employees VALUES(emp),(missing);
 INSERT INTO pg_temp.leave_opening_balances VALUES(emp,d-100,1);
 -- 0.75 pending reserves 0.75; 0.5 is refused, 0.25 succeeds.
 INSERT INTO pg_temp.requests VALUES(a,emp,'근태','오전 반차','진행',d+1,NULL),(b,emp,'근태','반반차','진행',d+2,NULL);
 SELECT * INTO q FROM pg_temp.leave_request_capacity(emp,d+3,NULL);
 IF q.available_days<>0.25 OR q.pending_days<>0.75 THEN RAISE EXCEPTION 'reservation failed'; END IF;
 BEGIN INSERT INTO pg_temp.requests VALUES(c,emp,'근태','오후 반차','진행',d+3,NULL); RAISE EXCEPTION 'over-application accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO pg_temp.requests VALUES(c,emp,'근태','반반차','진행',d+3,NULL);
 SELECT * INTO q FROM pg_temp.leave_request_capacity(emp,d+4,NULL);
 IF q.available_days<>0 THEN RAISE EXCEPTION 'exact balance failed'; END IF;
 BEGIN UPDATE pg_temp.requests SET work_dates=ARRAY[d+3,d+4] WHERE id=c; RAISE EXCEPTION 'multi-day accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 UPDATE pg_temp.requests SET status='취소' WHERE id=a;
 UPDATE pg_temp.requests SET status='반려' WHERE id=b;
 SELECT * INTO q FROM pg_temp.leave_request_capacity(emp,d+4,NULL);
 IF q.available_days<>0.75 THEN RAISE EXCEPTION 'release failed'; END IF;
 -- Approved future leave is booked, and a future grant is not spendable today.
 INSERT INTO pg_temp.leave_events VALUES(emp,d+5,'use',-0.5,'hr-request:fixture'),(emp,d+10,'grant',5,'future-grant');
 SELECT * INTO q FROM pg_temp.leave_request_capacity(emp,d+20,NULL);
 IF q.confirmed_balance<>0.5 OR q.available_days<>0.25 THEN RAISE EXCEPTION 'future ledger failed'; END IF;
 INSERT INTO pg_temp.leave_events VALUES(emp,d+5,'reversal',0.5,'hr-cancel:fixture');
 SELECT * INTO q FROM pg_temp.leave_request_capacity(emp,d+20,NULL);
 IF q.available_days<>0.75 THEN RAISE EXCEPTION 'reversal failed'; END IF;
 -- Other types do not consume leave, even without an opening balance.
 INSERT INTO pg_temp.requests VALUES(gen_random_uuid(),missing,'근태','병가','진행',d+1,NULL);
 BEGIN INSERT INTO pg_temp.requests VALUES(gen_random_uuid(),missing,'근태','연차휴가','진행',d+1,NULL); RAISE EXCEPTION 'opening guard failed'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO pg_temp.requests VALUES(gen_random_uuid(),emp,'근태','반반차','진행',d-100,NULL); RAISE EXCEPTION 'closed period accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 -- Final approver rechecks after a subsequent manual debit.
 INSERT INTO pg_temp.leave_events VALUES(emp,d,'adjustment',-1,'fixture-adjustment');
 BEGIN UPDATE pg_temp.requests SET status='승인' WHERE id=c; RAISE EXCEPTION 'approval accepted despite shortage'; EXCEPTION WHEN check_violation THEN NULL; END;
 IF (SELECT status FROM pg_temp.requests WHERE id=c)<>'진행' THEN RAISE EXCEPTION 'approval rollback failed'; END IF;
END $test$;
SELECT 'LEAVE_CAPACITY_SYNTHETIC_PASS' AS state;
ROLLBACK;
