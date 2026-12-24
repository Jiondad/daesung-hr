-- CANDIDATE ONLY: isolated staging first, not a production migration or auto-deploy.
-- Separate NOLOGIN role then DBA provisions credential and grants only these functions.
BEGIN;
CREATE SCHEMA hr_erp_read;
REVOKE ALL ON SCHEMA hr_erp_read FROM PUBLIC,anon,authenticated,service_role;
CREATE ROLE hr_erp_reader NOLOGIN NOINHERIT;
GRANT USAGE ON SCHEMA hr_erp_read TO authenticated,hr_erp_reader;
CREATE TABLE hr_erp_read.settings (
 kind text PRIMARY KEY CHECK(kind IN ('attendance','payroll','certificate')),
 enabled boolean NOT NULL DEFAULT false
);
INSERT INTO hr_erp_read.settings(kind) VALUES ('attendance'),('payroll'),('certificate');
CREATE TABLE hr_erp_read.jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL REFERENCES hr_erp_read.settings,
 auth_id uuid NOT NULL, actor_id uuid NOT NULL, employee_id uuid NOT NULL,
 employee_no text NOT NULL CHECK(employee_no ~ '^[0-9]{6}$'),
 report_month date, document_id uuid,
 include_address boolean NOT NULL DEFAULT false, include_birth_date boolean NOT NULL DEFAULT false,
 public_key text, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '2 minutes',
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','leased','ready','no_data','failed','consumed')),
 token uuid, lease_until timestamptz, attempts integer NOT NULL DEFAULT 0,
 error_code text, envelope jsonb,
 CHECK((kind='certificate' AND document_id IS NOT NULL AND report_month IS NULL) OR (kind<>'certificate' AND document_id IS NULL AND report_month IS NOT NULL)),
 CHECK((kind='attendance' AND public_key IS NULL) OR (kind<>'attendance' AND public_key IS NOT NULL))
);
CREATE INDEX erp_read_jobs_claim ON hr_erp_read.jobs(status,created_at);
CREATE INDEX erp_read_jobs_owner ON hr_erp_read.jobs(auth_id,created_at);
CREATE TABLE hr_erp_read.attendance_snapshot (
 employee_id uuid NOT NULL, report_month date NOT NULL, requested_at timestamptz NOT NULL,
 PRIMARY KEY(employee_id,report_month)
);
ALTER TABLE hr_erp_read.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_erp_read.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_erp_read.attendance_snapshot ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA hr_erp_read FROM PUBLIC,anon,authenticated,service_role,hr_erp_reader;

-- Recheck live role, employee identity and approval at every boundary, not JWT user metadata.
CREATE FUNCTION hr_erp_read.allowed(j hr_erp_read.jobs) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS (
  SELECT 1 FROM public.employees a JOIN public.user_roles r ON r.user_id=a.auth_user_id
  JOIN public.employees e ON e.id=j.employee_id
  JOIN hr_erp_read.settings s ON s.kind=j.kind AND s.enabled
  WHERE a.id=j.actor_id AND a.auth_user_id=j.auth_id AND r.enabled
    AND a.archived_at IS NULL AND (a.termination_date IS NULL OR a.termination_date>(now() AT TIME ZONE 'Asia/Seoul')::date)
    AND e.employee_no=j.employee_no AND e.archived_at IS NULL
    AND (j.employee_id=j.actor_id OR (j.kind='attendance' AND r.role IN ('admin','super_admin')))
    AND (j.kind<>'certificate' OR EXISTS (
      SELECT 1 FROM hr_work.requests d JOIN hr_work.decisions h ON h.request_id=d.id AND h.step=cardinality(d.route)
      WHERE d.id=j.document_id AND d.owner_id=j.actor_id AND d.status='승인'
      AND d.kind IN ('재직증명서','경력증명서')
    ))
 )
$$;
CREATE FUNCTION hr_erp_read.capabilities() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN hr_work.actor() IS NULL OR auth.uid() IS NULL THEN '{}'::jsonb ELSE
 (SELECT jsonb_object_agg(kind,enabled) FROM hr_erp_read.settings) END
$$;
CREATE FUNCTION hr_erp_read.start_request(
 p_kind text,p_employee uuid,p_month date,p_document uuid,p_public_key text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE me uuid:=hr_work.actor(); target uuid; rec hr_erp_read.jobs; no text; description text;
BEGIN
 IF me IS NULL OR auth.uid() IS NULL OR p_kind IS NULL OR p_kind NOT IN ('attendance','payroll','certificate') THEN RAISE EXCEPTION 'Read unavailable' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM hr_erp_read.settings s WHERE s.kind=p_kind AND s.enabled) THEN RAISE EXCEPTION 'Read disabled'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(auth.uid()::text||':erp-read',0));
 DELETE FROM hr_erp_read.jobs WHERE expires_at<=clock_timestamp();
 IF (SELECT count(*) FROM hr_erp_read.jobs WHERE auth_id=auth.uid() AND created_at>clock_timestamp()-interval '1 minute')>=12
 OR (SELECT count(*) FROM hr_erp_read.jobs WHERE auth_id=auth.uid() AND status IN ('queued','leased'))>=3 THEN RAISE EXCEPTION 'Too many requests'; END IF;
 target:=CASE WHEN p_kind='attendance' THEN coalesce(p_employee,me) ELSE me END;
 IF (p_kind<>'attendance' AND p_employee IS NOT NULL AND p_employee<>me) OR (p_kind='attendance' AND p_public_key IS NOT NULL) THEN RAISE EXCEPTION 'Read unavailable' USING ERRCODE='42501'; END IF;
 IF p_kind IN ('attendance','payroll') THEN
  IF p_document IS NOT NULL OR p_month IS NULL OR NOT isfinite(p_month) OR extract(day FROM p_month)<>1 OR extract(year FROM p_month) NOT BETWEEN 2000 AND 2099
  OR p_month>date_trunc('month',now() AT TIME ZONE 'Asia/Seoul')::date THEN RAISE EXCEPTION 'Invalid month'; END IF;
 ELSE
  IF p_month IS NOT NULL OR p_document IS NULL THEN RAISE EXCEPTION 'Invalid certificate'; END IF;
  SELECT d.description INTO description FROM hr_work.requests d WHERE d.id=p_document AND d.owner_id=me AND d.status='승인' AND d.kind IN ('재직증명서','경력증명서');
  IF NOT FOUND THEN RAISE EXCEPTION 'Read unavailable' USING ERRCODE='42501'; END IF;
 END IF;
 IF p_kind<>'attendance' AND (p_public_key IS NULL OR length(p_public_key) NOT BETWEEN 380 AND 450 OR p_public_key !~ '^[A-Za-z0-9+/]+={0,2}$') THEN RAISE EXCEPTION 'Invalid public key'; END IF;
 SELECT employee_no INTO no FROM public.employees WHERE id=target;
 IF NOT FOUND OR no !~ '^[0-9]{6}$' THEN RAISE EXCEPTION 'Read unavailable' USING ERRCODE='42501'; END IF;
 rec.kind:=p_kind;rec.auth_id:=auth.uid();rec.actor_id:=me;rec.employee_id:=target;rec.employee_no:=no;rec.report_month:=p_month;rec.document_id:=p_document;
 IF NOT hr_erp_read.allowed(rec) THEN RAISE EXCEPTION 'Read unavailable' USING ERRCODE='42501'; END IF;
 INSERT INTO hr_erp_read.jobs(kind,auth_id,actor_id,employee_id,employee_no,report_month,document_id,include_address,include_birth_date,public_key)
 VALUES(p_kind,auth.uid(),me,target,no,p_month,p_document,
  coalesce(split_part(description,E'\n',1)='주소 기재: 예',false),
  coalesce(split_part(description,E'\n',2)='생년월일 기재: 예',false),p_public_key) RETURNING id INTO rec.id;
 RETURN rec.id;
END $$;
CREATE FUNCTION hr_erp_read.take_result(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j hr_erp_read.jobs; result jsonb;
BEGIN
 IF auth.uid() IS NULL OR hr_work.actor() IS NULL THEN RAISE EXCEPTION 'Read unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM hr_erp_read.jobs WHERE id=p_id AND auth_id=auth.uid() AND actor_id=hr_work.actor() FOR UPDATE;
 IF NOT FOUND OR NOT hr_erp_read.allowed(j) THEN RAISE EXCEPTION 'Read unavailable' USING ERRCODE='42501'; END IF;
 IF j.expires_at<=clock_timestamp() THEN DELETE FROM hr_erp_read.jobs WHERE id=j.id; RETURN jsonb_build_object('state','expired'); END IF;
 IF j.status='leased' OR j.status='queued' THEN RETURN jsonb_build_object('state','pending'); END IF;
 IF j.status='ready' THEN result:=jsonb_build_object('state','ready','envelope',j.envelope);
 ELSIF j.status='no_data' THEN result:=jsonb_build_object('state','no_data');
 ELSIF j.status='failed' THEN result:=jsonb_build_object('state','failed','code',j.error_code);
 ELSE RETURN jsonb_build_object('state','consumed'); END IF;
 UPDATE hr_erp_read.jobs SET status='consumed',envelope=NULL,token=NULL,lease_until=NULL WHERE id=j.id;
 RETURN result;
END $$;
CREATE FUNCTION hr_erp_read.claim()
RETURNS TABLE(id uuid,token uuid,kind text,employee_no text,month text,include_address boolean,include_birth_date boolean,public_key text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j hr_erp_read.jobs; t uuid;
BEGIN
 DELETE FROM hr_erp_read.jobs q WHERE q.expires_at<=clock_timestamp();
 SELECT q.* INTO j FROM hr_erp_read.jobs q WHERE q.status IN ('queued','leased')
 AND (q.status='queued' OR q.lease_until<=clock_timestamp()) AND q.attempts<3 AND hr_erp_read.allowed(q)
 ORDER BY q.created_at LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN; END IF;
 t:=gen_random_uuid();
 UPDATE hr_erp_read.jobs q SET status='leased',token=t,lease_until=clock_timestamp()+interval '40 seconds',attempts=q.attempts+1 WHERE q.id=j.id;
 RETURN QUERY SELECT j.id,t,j.kind,j.employee_no,to_char(j.report_month,'YYYYMM'),j.include_address,j.include_birth_date,j.public_key;
END $$;
CREATE FUNCTION hr_erp_read.finish(p_id uuid,p_token uuid,p_payload jsonb,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j hr_erp_read.jobs; last_at timestamptz;
BEGIN
 SELECT * INTO j FROM hr_erp_read.jobs WHERE id=p_id AND token=p_token AND status='leased' AND expires_at>clock_timestamp() AND lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND OR NOT hr_erp_read.allowed(j) THEN RETURN false; END IF;
 IF p_state IS NULL OR p_state NOT IN ('ready','no_data') OR p_payload IS NULL THEN RAISE EXCEPTION 'Invalid response'; END IF;
 IF p_state='no_data' THEN
  IF p_payload<>'[]'::jsonb THEN RAISE EXCEPTION 'Invalid empty response'; END IF;
 ELSIF j.kind='attendance' THEN
  IF jsonb_typeof(p_payload)<>'array' OR jsonb_array_length(p_payload) NOT BETWEEN 1 AND 31 THEN RAISE EXCEPTION 'Invalid attendance result'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_payload) e WHERE jsonb_typeof(e)<>'object' OR NOT e ?& ARRAY['work_date','clock_in','clock_out','late_minutes','early_minutes','out_minutes','overtime_hours','overnight_hours','night_hours','special_15_hours','special_20_hours','special_25_hours'] OR (SELECT count(*) FROM jsonb_object_keys(e))<>12) THEN RAISE EXCEPTION 'Invalid attendance fields'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_payload) AS a(work_date date,late_minutes int,early_minutes int,out_minutes int,overtime_hours numeric,overnight_hours numeric,night_hours numeric,special_15_hours numeric,special_20_hours numeric,special_25_hours numeric)
     WHERE a.work_date IS NULL OR date_trunc('month',a.work_date)::date<>j.report_month
      OR least(a.late_minutes,a.early_minutes,a.out_minutes)<0 OR greatest(a.late_minutes,a.early_minutes,a.out_minutes)>1440
      OR least(a.overtime_hours,a.overnight_hours,a.night_hours,a.special_15_hours,a.special_20_hours,a.special_25_hours)<0
      OR greatest(a.overtime_hours,a.overnight_hours,a.night_hours,a.special_15_hours,a.special_20_hours,a.special_25_hours)>48)
     OR (SELECT count(DISTINCT (e->>'work_date')::date) FROM jsonb_array_elements(p_payload) e)<>jsonb_array_length(p_payload)
  THEN RAISE EXCEPTION 'Invalid attendance values'; END IF;
  -- Reuse the existing confirmation/fingerprint snapshot. Only one requested employee/month,
  -- no leave records changed; an older response cannot overwrite a newer request's snapshot.
  PERFORM pg_advisory_xact_lock(hashtextextended(j.employee_id::text||':'||j.report_month::text,0));
  SELECT requested_at INTO last_at FROM hr_erp_read.attendance_snapshot WHERE employee_id=j.employee_id AND report_month=j.report_month;
  IF last_at IS NULL OR last_at<=j.created_at THEN
   DELETE FROM hr_work.attendance_actuals WHERE employee_id=j.employee_id AND work_date>=j.report_month AND work_date<(j.report_month+interval '1 month')::date;
   INSERT INTO hr_work.attendance_actuals(employee_id,work_date,clock_in,clock_out,late_minutes,early_minutes,out_minutes,overtime_hours,overnight_hours,night_hours,special_15_hours,special_20_hours,special_25_hours)
   SELECT j.employee_id,a.* FROM jsonb_to_recordset(p_payload) AS a(work_date date,clock_in time,clock_out time,late_minutes int,early_minutes int,out_minutes int,overtime_hours numeric,overnight_hours numeric,night_hours numeric,special_15_hours numeric,special_20_hours numeric,special_25_hours numeric);
   INSERT INTO hr_erp_read.attendance_snapshot VALUES(j.employee_id,j.report_month,j.created_at) ON CONFLICT(employee_id,report_month) DO UPDATE SET requested_at=excluded.requested_at;
  END IF;
 ELSE
  -- Only a browser-bound encrypted envelope is allowed. No plaintext salary/address fields.
  IF jsonb_typeof(p_payload)<>'object' OR NOT p_payload ?& ARRAY['key','iv','ciphertext'] OR (SELECT count(*) FROM jsonb_object_keys(p_payload))<>3
    OR jsonb_typeof(p_payload->'key')<>'string' OR jsonb_typeof(p_payload->'iv')<>'string' OR jsonb_typeof(p_payload->'ciphertext')<>'string'
    OR length(p_payload->>'key')<>344 OR length(p_payload->>'iv')<>16 OR length(p_payload->>'ciphertext') NOT BETWEEN 24 AND 87500
    OR (p_payload->>'key') !~ '^[A-Za-z0-9+/]+={0,2}$' OR (p_payload->>'iv') !~ '^[A-Za-z0-9+/]+={0,2}$' OR (p_payload->>'ciphertext') !~ '^[A-Za-z0-9+/]+={0,2}$'
  THEN RAISE EXCEPTION 'Invalid encrypted response'; END IF;
 END IF;
 UPDATE hr_erp_read.jobs SET status=p_state,token=NULL,lease_until=NULL,envelope=CASE WHEN p_state='ready' AND j.kind<>'attendance' THEN p_payload ELSE NULL END WHERE id=j.id;
 RETURN true;
END $$;
CREATE FUNCTION hr_erp_read.fail(p_id uuid,p_token uuid,p_code text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_code IS NULL OR p_code !~ '^[A-Z0-9_]{1,48}$' THEN RAISE EXCEPTION 'Invalid error'; END IF;
 UPDATE hr_erp_read.jobs SET status='failed',token=NULL,lease_until=NULL,error_code=p_code,envelope=NULL
 WHERE id=p_id AND token=p_token AND status='leased' AND expires_at>clock_timestamp() AND lease_until>clock_timestamp();
 RETURN FOUND;
END $$;
-- Public RPCs are invoker wrappers; private definer routines authorize every call.
CREATE FUNCTION public.hr_erp_read_capabilities() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT hr_erp_read.capabilities() $$;
CREATE FUNCTION public.hr_erp_read_start(p_kind text,p_employee uuid DEFAULT NULL,p_month date DEFAULT NULL,p_document uuid DEFAULT NULL,p_public_key text DEFAULT NULL) RETURNS uuid
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT hr_erp_read.start_request(p_kind,p_employee,p_month,p_document,p_public_key) $$;
CREATE FUNCTION public.hr_erp_read_take(p_id uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT hr_erp_read.take_result(p_id) $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA hr_erp_read FROM PUBLIC,anon,authenticated,service_role,hr_erp_reader;
REVOKE ALL ON FUNCTION public.hr_erp_read_capabilities(),public.hr_erp_read_start(text,uuid,date,uuid,text),public.hr_erp_read_take(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION hr_erp_read.capabilities(),hr_erp_read.start_request(text,uuid,date,uuid,text),hr_erp_read.take_result(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.hr_erp_read_capabilities(),public.hr_erp_read_start(text,uuid,date,uuid,text),public.hr_erp_read_take(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION hr_erp_read.claim(),hr_erp_read.finish(uuid,uuid,jsonb,text),hr_erp_read.fail(uuid,uuid,text) TO hr_erp_reader;
COMMIT;
