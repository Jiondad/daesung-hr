-- CANDIDATE ONLY. Apply after staging tests and DBA review. Never add to auto-deploy.
BEGIN;
CREATE ROLE hr_erp_bridge NOLOGIN NOINHERIT;
GRANT USAGE ON SCHEMA hr_work TO hr_erp_bridge;
ALTER TABLE hr_work.erp_outbox
 ADD COLUMN bridge_payload jsonb,
 ADD COLUMN bridge_token uuid,
 ADD COLUMN bridge_lease_until timestamptz,
 ADD COLUMN bridge_attempts integer NOT NULL DEFAULT 0,
 ADD COLUMN bridge_retry_at timestamptz,
 ADD COLUMN bridge_blocked boolean NOT NULL DEFAULT false,
 ADD COLUMN bridge_error text;
-- Once dispatched, cancellation must reconcile Oracle first, even after a crash.
CREATE FUNCTION hr_work.guard_erp_dispatch_delete() RETURNS trigger
 LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.bridge_payload IS NOT NULL OR OLD.delivered_at IS NOT NULL THEN
   RAISE EXCEPTION 'ERP transfer already started; reconcile ERP before cancellation';
 END IF;
 RETURN OLD;
END $$;
CREATE TRIGGER guard_erp_dispatch_delete BEFORE DELETE ON hr_work.erp_outbox
 FOR EACH ROW EXECUTE FUNCTION hr_work.guard_erp_dispatch_delete();
-- Prevent cancellation bypass through a direct request state change. Existing cancellation
-- deletes the outbox before updating the request, so undispatched cancellation still works.
CREATE FUNCTION hr_work.guard_erp_dispatch_cancel() RETURNS trigger
 LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.status='승인' AND NEW.status IS DISTINCT FROM OLD.status AND EXISTS (
  SELECT 1 FROM hr_work.erp_outbox WHERE request_id=OLD.id
    AND (bridge_payload IS NOT NULL OR delivered_at IS NOT NULL)) THEN
  RAISE EXCEPTION 'ERP transfer already started; reconcile ERP before cancellation';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_erp_dispatch_cancel BEFORE UPDATE OF status ON hr_work.requests
 FOR EACH ROW EXECUTE FUNCTION hr_work.guard_erp_dispatch_cancel();
CREATE FUNCTION hr_work.bridge_claim(p_not_before timestamptz)
 RETURNS TABLE(request_id uuid,token uuid,payload jsonb) LANGUAGE plpgsql
 SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id uuid; v_token uuid; v_payload jsonb;
BEGIN
 IF p_not_before IS NULL OR p_not_before='-infinity'::timestamptz THEN RAISE EXCEPTION 'Explicit cutoff required'; END IF;
 SELECT q.request_id INTO v_id FROM hr_work.erp_outbox q
 JOIN hr_work.requests d ON d.id=q.request_id
 WHERE q.delivered_at IS NULL AND q.created_at>=p_not_before AND d.status='승인' AND d.kind='근태'
 AND NOT q.bridge_blocked AND coalesce(q.bridge_retry_at,'-infinity')<=now()
 AND coalesce(q.bridge_lease_until,'-infinity')<=now()
 ORDER BY q.created_at,q.request_id LIMIT 1 FOR UPDATE OF q SKIP LOCKED;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT q.bridge_payload INTO v_payload FROM hr_work.erp_outbox q WHERE q.request_id=v_id;
 IF v_payload IS NULL THEN
  SELECT jsonb_agg(to_jsonb(v) ORDER BY v.dt_day) INTO v_payload
  FROM hr_work.pending_erp_attendance v WHERE v.request_id=v_id;
  IF v_payload IS NULL OR jsonb_array_length(v_payload)<>(SELECT cardinality(coalesce(d.work_dates,array[d.work_date])) FROM hr_work.requests d WHERE d.id=v_id) THEN
   UPDATE hr_work.erp_outbox SET bridge_blocked=true,bridge_error='PAYLOAD_MISSING' WHERE erp_outbox.request_id=v_id;
   RETURN;
  END IF;
 END IF;
 v_token:=gen_random_uuid();
 UPDATE hr_work.erp_outbox SET bridge_payload=v_payload,bridge_token=v_token,
   bridge_lease_until=now()+interval '3 minutes',bridge_attempts=bridge_attempts+1,bridge_error=NULL
 WHERE erp_outbox.request_id=v_id;
 RETURN QUERY SELECT v_id,v_token,v_payload;
END $$;
CREATE FUNCTION hr_work.bridge_finish(p_id uuid,p_token uuid,p_receipt text) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_receipt IS NULL OR p_receipt !~ '^ORACLE:[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Invalid receipt'; END IF;
 UPDATE hr_work.erp_outbox SET delivered_at=now(),receipt=p_receipt,bridge_token=NULL,bridge_lease_until=NULL,bridge_retry_at=NULL,bridge_error=NULL
 WHERE request_id=p_id AND bridge_token=p_token AND delivered_at IS NULL AND bridge_payload IS NOT NULL AND NOT bridge_blocked;
 RETURN FOUND;
END $$;
CREATE FUNCTION hr_work.bridge_fail(p_id uuid,p_token uuid,p_code text,p_blocked boolean) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_code IS NULL OR p_code !~ '^[A-Z0-9_]{1,48}$' OR p_blocked IS NULL THEN RAISE EXCEPTION 'Invalid failure'; END IF;
 UPDATE hr_work.erp_outbox SET bridge_token=NULL,bridge_lease_until=NULL,bridge_error=p_code,bridge_blocked=p_blocked,
 bridge_retry_at=now()+interval '30 seconds' WHERE request_id=p_id AND bridge_token=p_token AND delivered_at IS NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION hr_work.guard_erp_dispatch_delete(),hr_work.guard_erp_dispatch_cancel(),hr_work.bridge_claim(timestamptz),hr_work.bridge_finish(uuid,uuid,text),hr_work.bridge_fail(uuid,uuid,text,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION hr_work.bridge_claim(timestamptz),hr_work.bridge_finish(uuid,uuid,text),hr_work.bridge_fail(uuid,uuid,text,boolean) TO hr_erp_bridge;
-- The role gets no table grants and is NOLOGIN. Provision a password locally, not in Git.
-- Existing public RPC: same return contract/order, add precise status and hide unsafe cancellation.
CREATE OR REPLACE FUNCTION public.hr_portal_documents()
 RETURNS TABLE(id uuid, kind text, category text, work_date date, description text, status text, can_decide boolean, can_print boolean, work_dates date[], is_owner boolean, owner_name text, owner_no text, can_cancel boolean, erp_status text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH actor AS (SELECT hr_work.actor() me,exists(SELECT 1 FROM public.user_roles r WHERE r.user_id=auth.uid() AND r.enabled AND r.role IN ('admin','super_admin')) admin)
 SELECT d.id,coalesce(d.attendance_kind,d.kind),d.kind,d.work_date,d.description,d.status,
 d.status='진행' AND a.me=d.route[d.step],
 a.me=d.owner_id AND d.kind IN ('재직증명서','경력증명서') AND d.status='승인',
 coalesce(d.work_dates,array[d.work_date]),a.me=d.owner_id,e.name,e.employee_no,
 d.kind='근태' AND ((d.status='진행' AND a.me=d.owner_id) OR (d.status='승인' AND a.admin AND q.request_id IS NOT NULL AND q.delivered_at IS NULL AND q.bridge_payload IS NULL)),
 CASE WHEN d.kind='근태' AND q.request_id IS NOT NULL THEN CASE
 WHEN q.delivered_at IS NOT NULL THEN 'ERP전송완료'
 WHEN q.bridge_blocked THEN 'ERP전송보류'
 WHEN q.bridge_error IS NOT NULL THEN 'ERP재전송대기'
 WHEN q.bridge_token IS NOT NULL THEN 'ERP전송처리중'
 ELSE 'ERP연동대기' END END
 FROM hr_work.requests d JOIN public.employees e ON e.id=d.owner_id
 LEFT JOIN hr_work.erp_outbox q ON q.request_id=d.id CROSS JOIN actor a
 WHERE a.me IS NOT NULL AND (d.owner_id=a.me OR a.me=any(d.route) OR (a.admin AND d.kind='근태'))
 ORDER BY d.created_at DESC
$$;
COMMIT;
