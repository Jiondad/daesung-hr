-- Run in ephemeral fixture DB, after setup/postgres.sql.
DO $$
BEGIN
 IF has_function_privilege('anon','hr_work.bridge_claim(timestamptz)','EXECUTE') OR has_function_privilege('authenticated','hr_work.bridge_finish(uuid,uuid,text)','EXECUTE') OR has_table_privilege('hr_erp_bridge','hr_work.erp_outbox','SELECT,INSERT,UPDATE,DELETE') THEN
  RAISE EXCEPTION 'Privilege leak';
 END IF;
 -- undispatched cancellation stays permitted
 DELETE FROM hr_work.erp_outbox WHERE request_id='00000000-0000-4000-a000-000000000002';
 UPDATE hr_work.requests SET status='취소' WHERE id='00000000-0000-4000-a000-000000000002';
END $$;
SET ROLE hr_erp_bridge;
DO $$
DECLARE job record;
BEGIN
 SELECT * INTO job FROM hr_work.bridge_claim('2026-12-22'::timestamptz);
 IF job.request_id::text IS DISTINCT FROM '00000000-0000-4000-a000-000000000001' OR job.payload->0->>'input_cls' IS DISTINCT FROM 'Y' THEN RAISE EXCEPTION 'Claim failed'; END IF;
 IF EXISTS(SELECT 1 FROM hr_work.bridge_claim('2026-12-22'::timestamptz)) THEN RAISE EXCEPTION 'Duplicate or excluded claim'; END IF;
 IF hr_work.bridge_finish(job.request_id,gen_random_uuid(),'ORACLE:'||repeat('a',64)) THEN RAISE EXCEPTION 'Stale token accepted'; END IF;
 IF NOT hr_work.bridge_fail(job.request_id,job.token,'ORACLE_RETRY',false) THEN RAISE EXCEPTION 'Retry failed'; END IF;
 IF EXISTS(SELECT 1 FROM hr_work.bridge_claim('2026-12-22'::timestamptz)) THEN RAISE EXCEPTION 'Retry cooldown ignored'; END IF;
END $$;
RESET ROLE;
DO $$
BEGIN
 IF (SELECT delivered_at IS NOT NULL FROM hr_work.erp_outbox WHERE request_id='00000000-0000-4000-a000-000000000001') THEN RAISE EXCEPTION 'Premature ACK'; END IF;
 BEGIN
 DELETE FROM hr_work.erp_outbox WHERE request_id='00000000-0000-4000-a000-000000000001';
 RAISE EXCEPTION 'Cancel unexpectedly succeeded' USING ERRCODE='XX000';
 EXCEPTION WHEN raise_exception THEN NULL;
 END;
 IF NOT EXISTS(SELECT 1 FROM hr_work.erp_outbox WHERE request_id='00000000-0000-4000-a000-000000000001') THEN RAISE EXCEPTION 'Deletion did not roll back'; END IF;
 UPDATE hr_work.erp_outbox SET bridge_retry_at=now()-interval '1 second' WHERE request_id='00000000-0000-4000-a000-000000000001';
 UPDATE public.employees SET employee_no='000102';
END $$;
SET ROLE hr_erp_bridge;
DO $$
DECLARE job record;
BEGIN
 SELECT * INTO job FROM hr_work.bridge_claim('2026-12-22'::timestamptz);
 IF job.payload->0->>'cd_emp' IS DISTINCT FROM '000101' THEN RAISE EXCEPTION 'Payload snapshot changed on retry'; END IF;
 IF NOT hr_work.bridge_finish(job.request_id,job.token,'ORACLE:'||repeat('a',64)) THEN RAISE EXCEPTION 'ACK failed'; END IF;
 IF EXISTS(SELECT 1 FROM hr_work.bridge_claim('2026-12-22'::timestamptz)) THEN RAISE EXCEPTION 'Delivered job reclaimed'; END IF;
END $$;
RESET ROLE;
DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM hr_work.erp_outbox WHERE request_id='00000000-0000-4000-a000-000000000001' AND delivered_at IS NOT NULL AND bridge_attempts=2) THEN RAISE EXCEPTION 'ACK state incorrect'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.hr_portal_documents() WHERE id='00000000-0000-4000-a000-000000000001' AND erp_status='ERP전송완료' AND NOT can_cancel) THEN RAISE EXCEPTION 'UI state incorrect'; END IF;
END $$;
SELECT 'ERP_BRIDGE_PG_PASS' AS result;
