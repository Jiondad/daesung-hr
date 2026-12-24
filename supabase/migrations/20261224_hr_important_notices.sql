-- Important announcement and durable per-device push outbox. No data backfill or notification on migration.
ALTER TABLE hr_work.notices ADD COLUMN is_important boolean NOT NULL DEFAULT false;
ALTER TABLE hr_work.push_jobs ADD COLUMN notice_id uuid;
ALTER TABLE hr_work.push_jobs DROP CONSTRAINT push_jobs_event_type_check,
 ADD CONSTRAINT push_jobs_event_type_check CHECK(event_type IN ('approval','reference_submit','reference_progress','reference_approved','reference_rejected','reference_cancelled','owner_approved','owner_rejected','owner_cancelled','test','important_notice')),
 ADD CONSTRAINT push_jobs_notice_event_check CHECK((event_type='important_notice')=(notice_id IS NOT NULL));
CREATE UNIQUE INDEX push_jobs_notice_device_unique ON hr_work.push_jobs(device_id,notice_id) WHERE notice_id IS NOT NULL;

CREATE FUNCTION hr_notice_admin.list_portal()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE me uuid:=hr_work.actor(); admin boolean:=hr_notice_admin.file_is_admin(); result jsonb;
BEGIN
 IF me IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',n.id,'title',n.title,'body',n.body,'published_at',n.published_at,
   'is_important',n.is_important,'is_read',exists(SELECT 1 FROM hr_work.notice_reads r WHERE r.notice_id=n.id AND r.employee_id=me))
   ||CASE WHEN admin THEN jsonb_build_object('updated_at',n.updated_at) ELSE '{}'::jsonb END ORDER BY n.published_at DESC,n.id),'[]'::jsonb)
 INTO result FROM hr_work.notices n WHERE n.published_at<=now() AND n.removed_at IS NULL;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION hr_notice_admin.list_portal() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION hr_notice_admin.list_portal() TO authenticated;
CREATE FUNCTION public.hr_notice_listing()
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO '' AS $$ SELECT hr_notice_admin.list_portal() $$;
REVOKE ALL ON FUNCTION public.hr_notice_listing() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hr_notice_listing() TO authenticated;

CREATE FUNCTION hr_notice_admin.save_with_alert(p_action text,p_id uuid,p_title text,p_body text,p_expected timestamptz,p_add uuid[],p_remove uuid[],p_important boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE result jsonb; nid uuid; added integer:=0;
BEGIN
 IF NOT hr_notice_admin.file_is_admin() THEN RAISE EXCEPTION 'Admin required' USING ERRCODE='42501'; END IF;
 IF p_important IS NULL THEN RAISE EXCEPTION 'Importance required' USING ERRCODE='22023'; END IF;
 result:=hr_notice_admin.save_with_files(p_action,p_id,p_title,p_body,p_expected,p_add,p_remove);
 IF result->>'ok'<>'true' THEN RETURN result; END IF;
 nid:=(result->>'id')::uuid;
 UPDATE hr_work.notices SET is_important=p_important WHERE id=nid;
 -- Only on creation, never resend on edit. One job per enabled device.
 IF p_action='create' AND p_important THEN
  INSERT INTO hr_work.push_jobs(device_id,recipient_id,notice_id,event_type,step)
  SELECT d.id,d.employee_id,nid,'important_notice',0
  FROM hr_work.push_devices d
  JOIN public.employees e ON e.id=d.employee_id AND e.auth_user_id=d.auth_user_id AND e.archived_at IS NULL
  JOIN public.user_roles r ON r.user_id=e.auth_user_id AND r.enabled
  WHERE d.enabled AND (e.termination_date IS NULL OR e.termination_date>(now() AT TIME ZONE 'Asia/Seoul')::date)
  ON CONFLICT(device_id,notice_id) WHERE notice_id IS NOT NULL DO NOTHING;
  GET DIAGNOSTICS added=ROW_COUNT;
  IF added>0 THEN BEGIN PERFORM hr_work.push_wake(); EXCEPTION WHEN OTHERS THEN NULL; END; END IF;
 END IF;
 RETURN result||jsonb_build_object('important',p_important,'queued_devices',added);
END $$;
REVOKE ALL ON FUNCTION hr_notice_admin.save_with_alert(text,uuid,text,text,timestamptz,uuid[],uuid[],boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION hr_notice_admin.save_with_alert(text,uuid,text,text,timestamptz,uuid[],uuid[],boolean) TO authenticated;
CREATE FUNCTION public.hr_save_notice_with_alert(p_action text,p_id uuid DEFAULT NULL,p_title text DEFAULT NULL,p_body text DEFAULT NULL,p_expected timestamptz DEFAULT NULL,p_add uuid[] DEFAULT '{}',p_remove uuid[] DEFAULT '{}',p_important boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql SET search_path TO '' AS $$ SELECT hr_notice_admin.save_with_alert(p_action,p_id,p_title,p_body,p_expected,p_add,p_remove,p_important) $$;
REVOKE ALL ON FUNCTION public.hr_save_notice_with_alert(text,uuid,text,text,timestamptz,uuid[],uuid[],boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hr_save_notice_with_alert(text,uuid,text,text,timestamptz,uuid[],uuid[],boolean) TO authenticated;

CREATE OR REPLACE FUNCTION hr_push_api.claim(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE payload jsonb;
BEGIN
 IF p_token IS NULL OR p_token IS DISTINCT FROM (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='hr_webpush_dispatch_token') THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
 -- Expired leases recover automatically. Skip obsolete approvals and revoked or switched devices.
 UPDATE hr_work.push_jobs j SET state='skipped',completed_at=now(),lease=NULL,lease_until=NULL
 WHERE (j.state='pending' OR (j.state='sending' AND j.lease_until<=now())) AND
 (j.created_at<now()-interval '1 day' OR j.attempts>=5 OR NOT EXISTS(
  SELECT 1 FROM hr_work.push_devices d JOIN public.employees e ON e.id=d.employee_id AND e.auth_user_id=d.auth_user_id
  JOIN public.user_roles r ON r.user_id=e.auth_user_id AND r.enabled
  WHERE d.id=j.device_id AND d.employee_id=j.recipient_id AND d.enabled AND e.archived_at IS NULL AND (e.termination_date IS NULL OR e.termination_date>(now() AT TIME ZONE 'Asia/Seoul')::date))
 OR (j.event_type='important_notice' AND NOT EXISTS(SELECT 1 FROM hr_work.notices n WHERE n.id=j.notice_id AND n.removed_at IS NULL AND n.published_at<=now()))
 OR (j.event_type='approval' AND NOT EXISTS(SELECT 1 FROM hr_work.requests q WHERE q.id=j.request_id AND q.status='진행' AND q.step=j.step AND q.route[q.step]=j.recipient_id)));
 WITH picked AS (
   SELECT j.id FROM hr_work.push_jobs j WHERE j.attempts<5 AND ((j.state='pending' AND j.next_attempt<=now()) OR (j.state='sending' AND j.lease_until<=now()))
   ORDER BY j.created_at LIMIT 20 FOR UPDATE SKIP LOCKED
 ), leased AS (
   UPDATE hr_work.push_jobs j SET state='sending',attempts=attempts+1,lease=gen_random_uuid(),lease_until=now()+interval '3 minutes'
   FROM picked WHERE j.id=picked.id RETURNING j.*
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',j.id,'lease',j.lease,'event_type',j.event_type,'endpoint',d.endpoint,'p256dh',d.p256dh,'auth',d.auth_key)),'[]'::jsonb)
 INTO payload FROM leased j JOIN hr_work.push_devices d ON d.id=j.device_id;
 RETURN payload;
END $function$
;
NOTIFY pgrst,'reload schema';
