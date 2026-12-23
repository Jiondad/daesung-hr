-- Web push is independent of Oracle delivery; existing documents are not replayed.
CREATE SCHEMA hr_push_api;
REVOKE ALL ON SCHEMA hr_push_api FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA hr_push_api TO authenticated,service_role;
CREATE TABLE hr_work.push_config(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), public_key text);
INSERT INTO hr_work.push_config DEFAULT VALUES;
CREATE TABLE hr_work.push_devices(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
 auth_user_id uuid NOT NULL, endpoint text UNIQUE NOT NULL, p256dh text NOT NULL, auth_key text NOT NULL,
 enabled boolean NOT NULL DEFAULT true, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE hr_work.push_jobs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), device_id uuid NOT NULL REFERENCES hr_work.push_devices(id) ON DELETE CASCADE,
 recipient_id uuid NOT NULL, request_id uuid, event_type text NOT NULL CHECK(event_type IN ('approval','reference_submit','reference_progress','reference_approved','reference_rejected','reference_cancelled','owner_approved','owner_rejected','owner_cancelled','test')),
 step integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','sent','failed','skipped')),
 attempts integer NOT NULL DEFAULT 0, next_attempt timestamptz NOT NULL DEFAULT now(), lease uuid, lease_until timestamptz, completed_at timestamptz,
 UNIQUE(device_id,request_id,event_type,step)
);
CREATE INDEX push_jobs_due ON hr_work.push_jobs(next_attempt) WHERE state IN ('pending','sending');
CREATE INDEX push_jobs_device ON hr_work.push_jobs(device_id,created_at DESC);
ALTER TABLE hr_work.push_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_work.push_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_work.push_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hr_work.push_config,hr_work.push_devices,hr_work.push_jobs FROM PUBLIC,anon,authenticated,service_role;
-- Secret never returned to the client or stored in the source repository.
DO $$ BEGIN PERFORM vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'hr_webpush_dispatch_token'); END $$;

-- Browser endpoint allowlist: exact approved hosts; no credentials, ports, redirects or arbitrary URL.
CREATE FUNCTION hr_work.push_endpoint_allowed(p_endpoint text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(length(p_endpoint) BETWEEN 30 AND 2048 AND p_endpoint ~ '^https://(fcm[.]googleapis[.]com|updates[.]push[.]services[.]mozilla[.]com|push[.]services[.]mozilla[.]com|web[.]push[.]apple[.]com|[a-z0-9-]+[.]push[.]apple[.]com|[a-z0-9-]+[.]notify[.]windows[.]com|[a-z0-9-]+[.]wns[.]windows[.]com)/[^[:space:]#]+$',false)
$$;
REVOKE ALL ON FUNCTION hr_work.push_endpoint_allowed(text) FROM PUBLIC,anon,authenticated;

-- Wake immediately after a committed event, with cron as a durable fallback.
CREATE FUNCTION hr_work.push_wake() RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM hr_work.push_config WHERE public_key IS NULL)
 AND NOT EXISTS(SELECT 1 FROM hr_work.push_jobs WHERE (state='pending' AND next_attempt<=now()) OR (state='sending' AND lease_until<=now())) THEN RETURN; END IF;
 PERFORM net.http_post(url:='https://eglcxrzbycpqxyhszimt.supabase.co/functions/v1/hr-webpush',
 headers:=jsonb_build_object('Content-Type','application/json','x-hr-push-key',(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='hr_webpush_dispatch_token')),
 body:='{}'::jsonb,timeout_milliseconds:=30000);
END $$;
REVOKE ALL ON FUNCTION hr_work.push_wake() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION hr_push_api.config(p_token text,p_public text,p_private text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE pub text; priv text;
BEGIN
 IF p_token IS NULL OR p_token IS DISTINCT FROM (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='hr_webpush_dispatch_token') THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
 SELECT public_key INTO pub FROM hr_work.push_config WHERE singleton FOR UPDATE;
 IF pub IS NULL AND p_public IS NOT NULL AND p_private IS NOT NULL THEN
   IF p_public !~ '^[A-Za-z0-9_-]{87}$' OR p_private !~ '^[A-Za-z0-9_-]{43}$' THEN RAISE EXCEPTION 'Invalid config'; END IF;
   PERFORM vault.create_secret(p_private,'hr_webpush_vapid_private');
   UPDATE hr_work.push_config SET public_key=p_public WHERE singleton;
   pub:=p_public;
 END IF;
 SELECT decrypted_secret INTO priv FROM vault.decrypted_secrets WHERE name='hr_webpush_vapid_private';
 RETURN jsonb_build_object('public_key',pub,'private_key',priv);
END $$;

CREATE FUNCTION hr_push_api.my_key() RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF hr_work.actor() IS NULL OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
 RETURN (SELECT public_key FROM hr_work.push_config WHERE singleton);
END $$;
CREATE FUNCTION hr_push_api.register_device(p_endpoint text,p_p256dh text,p_auth text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE me uuid:=hr_work.actor(); aid uuid:=auth.uid(); dev uuid;
BEGIN
 IF me IS NULL OR aid IS NULL OR NOT hr_work.push_endpoint_allowed(p_endpoint) OR coalesce(p_p256dh,'') !~ '^[A-Za-z0-9_-]{87}$' OR coalesce(p_auth,'') !~ '^[A-Za-z0-9_-]{22}$' THEN RAISE EXCEPTION 'Invalid subscription'; END IF;
 IF NOT EXISTS(SELECT 1 FROM hr_work.push_config WHERE public_key IS NOT NULL) THEN RAISE EXCEPTION 'Not configured'; END IF;
 INSERT INTO hr_work.push_devices(employee_id,auth_user_id,endpoint,p256dh,auth_key)
 VALUES(me,aid,p_endpoint,p_p256dh,p_auth)
 ON CONFLICT(endpoint) DO UPDATE SET employee_id=excluded.employee_id,auth_user_id=excluded.auth_user_id,p256dh=excluded.p256dh,auth_key=excluded.auth_key,enabled=true,updated_at=now()
 WHERE hr_work.push_devices.p256dh=excluded.p256dh AND hr_work.push_devices.auth_key=excluded.auth_key
 RETURNING id INTO dev;
 IF dev IS NULL THEN RAISE EXCEPTION 'Subscription conflict'; END IF;
 -- A shared browser changing accounts must not receive its former account's queued messages.
 UPDATE hr_work.push_jobs SET state='skipped',completed_at=now(),lease=NULL,lease_until=NULL
 WHERE device_id=dev AND recipient_id<>me AND state IN ('pending','sending');
 RETURN dev;
END $$;
CREATE FUNCTION hr_push_api.disable_device(p_device uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE me uuid:=hr_work.actor();
BEGIN
 IF me IS NULL OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
 UPDATE hr_work.push_devices SET enabled=false,updated_at=now() WHERE id=p_device AND employee_id=me AND auth_user_id=auth.uid();
 RETURN FOUND;
END $$;
CREATE FUNCTION hr_push_api.status(p_device uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE me uuid:=hr_work.actor(); d hr_work.push_devices%rowtype; latest text;
BEGIN
 IF me IS NULL OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
 SELECT * INTO d FROM hr_work.push_devices WHERE id=p_device AND employee_id=me AND auth_user_id=auth.uid();
 IF NOT FOUND OR NOT d.enabled THEN RETURN jsonb_build_object('registered',false); END IF;
 SELECT j.state INTO latest FROM hr_work.push_jobs j WHERE j.device_id=d.id AND j.recipient_id=me ORDER BY j.created_at DESC LIMIT 1;
 RETURN jsonb_build_object('registered',true,'last_result',latest);
END $$;
CREATE FUNCTION hr_push_api.test(p_device uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE me uuid:=hr_work.actor();
BEGIN
 IF me IS NULL OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
 PERFORM 1 FROM hr_work.push_devices WHERE id=p_device AND employee_id=me AND auth_user_id=auth.uid() AND enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Device not registered'; END IF;
 IF EXISTS(SELECT 1 FROM hr_work.push_jobs WHERE device_id=p_device AND recipient_id=me AND event_type='test' AND created_at>now()-interval '1 minute') THEN RAISE EXCEPTION 'Try again in one minute'; END IF;
 INSERT INTO hr_work.push_jobs(device_id,recipient_id,event_type,step) VALUES(p_device,me,'test',0);
 BEGIN PERFORM hr_work.push_wake(); EXCEPTION WHEN OTHERS THEN NULL; END;
 RETURN true;
END $$;

-- Capture only the current approver, references, and the applicant's result; no old request replay.
CREATE FUNCTION hr_work.enqueue_push() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE ref_event text; owner_event text; approval boolean:=false; added integer;
BEGIN
 IF new.kind<>'근태' THEN RETURN new; END IF;
 IF TG_OP='INSERT' THEN
  IF new.status<>'진행' THEN RETURN new; END IF;
  approval:=true;ref_event:='reference_submit';
 ELSIF new.status='진행' AND old.status='진행' AND new.step>old.step THEN approval:=true;ref_event:='reference_progress';
 ELSIF new.status='승인' AND old.status='진행' THEN ref_event:='reference_approved';owner_event:='owner_approved';
 ELSIF new.status='반려' AND old.status='진행' THEN ref_event:='reference_rejected';owner_event:='owner_rejected';
 ELSIF new.status='취소' AND old.status<>'취소' THEN ref_event:='reference_cancelled';owner_event:='owner_cancelled';
 ELSE RETURN new; END IF;
 INSERT INTO hr_work.push_jobs(device_id,recipient_id,request_id,event_type,step)
 SELECT d.id,d.employee_id,new.id,t.event_type,new.step
 FROM (
   SELECT new.route[new.step] AS recipient,'approval'::text AS event_type WHERE approval
   UNION ALL SELECT unnest(new.reference_ids),ref_event WHERE ref_event IS NOT NULL
   UNION ALL SELECT new.owner_id,owner_event WHERE owner_event IS NOT NULL
 ) t JOIN hr_work.push_devices d ON d.employee_id=t.recipient AND d.enabled
 JOIN public.employees e ON e.id=d.employee_id AND e.auth_user_id=d.auth_user_id AND e.archived_at IS NULL
 JOIN public.user_roles r ON r.user_id=e.auth_user_id AND r.enabled
 WHERE e.termination_date IS NULL OR e.termination_date>(now() AT TIME ZONE 'Asia/Seoul')::date
 ON CONFLICT(device_id,request_id,event_type,step) DO NOTHING;
 GET DIAGNOSTICS added=ROW_COUNT;
 IF added>0 THEN BEGIN PERFORM hr_work.push_wake(); EXCEPTION WHEN OTHERS THEN NULL; END; END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION hr_work.enqueue_push() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER push_notifications AFTER INSERT OR UPDATE OF status,step ON hr_work.requests FOR EACH ROW EXECUTE FUNCTION hr_work.enqueue_push();

CREATE FUNCTION hr_push_api.claim(p_token text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
END $$;
CREATE FUNCTION hr_push_api.finish(p_token text,p_id uuid,p_lease uuid,p_outcome text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j hr_work.push_jobs%rowtype;
BEGIN
 IF p_token IS NULL OR p_token IS DISTINCT FROM (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='hr_webpush_dispatch_token') THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
 IF p_outcome NOT IN ('sent','expired','retry','failed') THEN RAISE EXCEPTION 'Invalid outcome'; END IF;
 SELECT * INTO j FROM hr_work.push_jobs WHERE id=p_id AND lease=p_lease AND state='sending' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE hr_work.push_jobs SET state=CASE WHEN p_outcome='sent' THEN 'sent' WHEN p_outcome='retry' AND j.attempts<5 THEN 'pending' ELSE 'failed' END,
 next_attempt=now()+make_interval(secs=>30*power(2,j.attempts-1)::integer), lease=NULL,lease_until=NULL,
 completed_at=CASE WHEN p_outcome='retry' AND j.attempts<5 THEN NULL ELSE now() END WHERE id=j.id;
 IF p_outcome='expired' THEN UPDATE hr_work.push_devices SET enabled=false,updated_at=now() WHERE id=j.device_id AND employee_id=j.recipient_id; END IF;
 RETURN true;
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA hr_push_api FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION hr_push_api.my_key(),hr_push_api.register_device(text,text,text),hr_push_api.disable_device(uuid),hr_push_api.status(uuid),hr_push_api.test(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION hr_push_api.config(text,text,text),hr_push_api.claim(text),hr_push_api.finish(text,uuid,uuid,text) TO service_role;
CREATE FUNCTION public.hr_push_key() RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT hr_push_api.my_key() $$;
CREATE FUNCTION public.hr_push_register(p_endpoint text,p_p256dh text,p_auth text) RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT hr_push_api.register_device(p_endpoint,p_p256dh,p_auth) $$;
CREATE FUNCTION public.hr_push_disable(p_device uuid) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT hr_push_api.disable_device(p_device) $$;
CREATE FUNCTION public.hr_push_status(p_device uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT hr_push_api.status(p_device) $$;
CREATE FUNCTION public.hr_push_test(p_device uuid) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT hr_push_api.test(p_device) $$;
CREATE FUNCTION public.hr_push_dispatch_config(p_token text,p_public text DEFAULT NULL,p_private text DEFAULT NULL) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT hr_push_api.config(p_token,p_public,p_private) $$;
CREATE FUNCTION public.hr_push_dispatch_claim(p_token text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT hr_push_api.claim(p_token) $$;
CREATE FUNCTION public.hr_push_dispatch_finish(p_token text,p_id uuid,p_lease uuid,p_outcome text) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT hr_push_api.finish(p_token,p_id,p_lease,p_outcome) $$;
REVOKE ALL ON FUNCTION public.hr_push_key(),public.hr_push_register(text,text,text),public.hr_push_disable(uuid),public.hr_push_status(uuid),public.hr_push_test(uuid),public.hr_push_dispatch_config(text,text,text),public.hr_push_dispatch_claim(text),public.hr_push_dispatch_finish(text,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.hr_push_key(),public.hr_push_register(text,text,text),public.hr_push_disable(uuid),public.hr_push_status(uuid),public.hr_push_test(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hr_push_dispatch_config(text,text,text),public.hr_push_dispatch_claim(text),public.hr_push_dispatch_finish(text,uuid,uuid,text) TO service_role;
-- Cron only wakes a queued batch or initializes missing VAPID keys. Purge completed job history after 30 days.
SELECT cron.schedule('hr-webpush-delivery','* * * * *',$job$ SELECT hr_work.push_wake(); DELETE FROM hr_work.push_jobs WHERE completed_at<now()-interval '30 days'; $job$);
