\set ON_ERROR_STOP on
-- Isolated synthetic database only. Never run against the live ERP or HR database.
BEGIN;
CREATE ROLE anon; CREATE ROLE authenticated;
CREATE SCHEMA auth; CREATE SCHEMA hr_work; CREATE SCHEMA hr_notice_admin; CREATE SCHEMA hr_push_api; CREATE SCHEMA storage; CREATE SCHEMA vault;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE TABLE public.employees(id uuid PRIMARY KEY,auth_user_id uuid,archived_at timestamptz,termination_date date);
CREATE TABLE public.user_roles(user_id uuid PRIMARY KEY,enabled boolean,role text);
CREATE TABLE hr_work.notices(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),title text,body text,published_at timestamptz,updated_at timestamptz,removed_at timestamptz);
CREATE TABLE hr_work.notice_reads(notice_id uuid,employee_id uuid);
CREATE TABLE hr_work.notice_attachments(id uuid PRIMARY KEY,notice_id uuid,uploaded_by uuid,object_path text,filename text,size_bytes bigint,created_at timestamptz,attached_at timestamptz,expires_at timestamptz,removed_at timestamptz,purged_at timestamptz);
CREATE TABLE storage.objects(bucket_id text,name text,metadata jsonb);
CREATE TABLE hr_work.push_devices(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),employee_id uuid,auth_user_id uuid,enabled boolean,endpoint text,p256dh text,auth_key text);
CREATE TABLE hr_work.push_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),device_id uuid,recipient_id uuid,request_id uuid,event_type text NOT NULL,step int,created_at timestamptz DEFAULT now(),state text DEFAULT 'pending',attempts int DEFAULT 0,next_attempt timestamptz DEFAULT now(),lease uuid,lease_until timestamptz,completed_at timestamptz,
 CONSTRAINT push_jobs_event_type_check CHECK(event_type IN ('approval','reference_submit','reference_progress','reference_approved','reference_rejected','reference_cancelled','owner_approved','owner_rejected','owner_cancelled','test')),UNIQUE(device_id,request_id,event_type,step));
CREATE TABLE hr_work.requests(id uuid,status text,step int,route uuid[]);
CREATE TABLE vault.decrypted_secrets(name text,decrypted_secret text);
INSERT INTO vault.decrypted_secrets VALUES('hr_webpush_dispatch_token','synthetic-token');
CREATE TABLE hr_work.wake_count(n int);INSERT INTO hr_work.wake_count VALUES(0);
CREATE FUNCTION hr_work.push_wake() RETURNS void LANGUAGE sql AS $$ UPDATE hr_work.wake_count SET n=n+1 $$;
GRANT USAGE ON SCHEMA hr_notice_admin TO authenticated;
CREATE OR REPLACE FUNCTION hr_work.actor()
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select e.id from public.employees e join public.user_roles r on r.user_id=e.auth_user_id
 where r.user_id=auth.uid() and r.enabled and e.archived_at is null and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date)
$function$
;
CREATE OR REPLACE FUNCTION hr_notice_admin.file_is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ SELECT hr_work.actor() IS NOT NULL AND EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=auth.uid() AND r.enabled AND r.role IN ('admin','super_admin')) $function$
;
CREATE OR REPLACE FUNCTION hr_notice_admin.manage(p_action text, p_id uuid, p_title text, p_body text, p_expected timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 me uuid:=hr_work.actor();
 result jsonb;
 changed_id uuid;
 changed_at timestamptz;
begin
 if me is null or not exists(select 1 from public.user_roles r where r.user_id=auth.uid() and r.enabled and r.role in ('admin','super_admin')) then
   raise exception 'Admin required' using errcode='42501';
 end if;
 if p_action='list' then
   select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'title',n.title,'body',n.body,'published_at',n.published_at,'updated_at',n.updated_at,'is_read',exists(select 1 from hr_work.notice_reads r where r.notice_id=n.id and r.employee_id=me)) order by n.published_at desc,n.id),'[]'::jsonb)
   into result from hr_work.notices n where n.published_at<=now() and n.removed_at is null;
   return result;
 end if;
 if p_action is null or p_action not in ('create','update','remove') then
   raise exception 'Invalid notice action' using errcode='22023';
 end if;
 if p_action in ('create','update') and (p_title is null or char_length(btrim(p_title)) not between 1 and 160 or p_body is null or char_length(btrim(p_body)) not between 1 and 10000) then
   raise exception 'Notice title or body invalid' using errcode='22023';
 end if;
 if p_action='create' then
   insert into hr_work.notices(title,body,published_at,updated_at)
     values(btrim(p_title),btrim(p_body),now(),clock_timestamp()) returning id,updated_at into changed_id,changed_at;
 else
   if p_id is null or p_expected is null then raise exception 'Notice id or version required' using errcode='22023'; end if;
   if p_action='update' then
     update hr_work.notices set title=btrim(p_title),body=btrim(p_body),updated_at=clock_timestamp()
       where id=p_id and updated_at=p_expected and removed_at is null and published_at<=now()
       returning id,updated_at into changed_id,changed_at;
   else
     update hr_work.notices set removed_at=clock_timestamp(),updated_at=clock_timestamp()
       where id=p_id and updated_at=p_expected and removed_at is null and published_at<=now()
       returning id,updated_at into changed_id,changed_at;
   end if;
   if not found then return jsonb_build_object('ok',false,'reason','stale_or_missing'); end if;
 end if;
 return jsonb_build_object('ok',true,'id',changed_id,'updated_at',changed_at);
end $function$
;
CREATE OR REPLACE FUNCTION hr_notice_admin.save_with_files(p_action text, p_id uuid, p_title text, p_body text, p_expected timestamp with time zone, p_add uuid[], p_remove uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE me uuid:=hr_work.actor(); result jsonb; nid uuid; fid uuid; f hr_work.notice_attachments%rowtype; ts timestamptz:=clock_timestamp();
BEGIN
 IF NOT hr_notice_admin.file_is_admin() THEN RAISE EXCEPTION 'Admin required' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN ('create','update') OR p_add IS NULL OR p_remove IS NULL OR cardinality(p_add)>5 OR cardinality(p_remove)>5
 OR array_position(p_add,NULL::uuid) IS NOT NULL OR array_position(p_remove,NULL::uuid) IS NOT NULL
 OR (SELECT count(DISTINCT v) FROM unnest(p_add) v)<>cardinality(p_add) OR (SELECT count(DISTINCT v) FROM unnest(p_remove) v)<>cardinality(p_remove)
 OR (p_action='create' AND cardinality(p_remove)>0) THEN RAISE EXCEPTION 'Invalid files' USING ERRCODE='22023';END IF;
 result:=hr_notice_admin.manage(p_action,p_id,p_title,p_body,p_expected);
 IF result->>'ok'<>'true' THEN RETURN result;END IF;
 nid:=(result->>'id')::uuid;
 FOREACH fid IN ARRAY p_remove LOOP
  UPDATE hr_work.notice_attachments SET removed_at=ts WHERE id=fid AND notice_id=nid AND removed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attachment changed';END IF;
 END LOOP;
 FOREACH fid IN ARRAY p_add LOOP
  SELECT * INTO f FROM hr_work.notice_attachments a WHERE a.id=fid FOR UPDATE;
  IF NOT FOUND OR f.uploaded_by<>me OR f.notice_id IS NOT NULL OR f.removed_at IS NOT NULL OR f.purged_at IS NOT NULL OR f.created_at<=now()-interval '1 hour' THEN RAISE EXCEPTION 'Attachment unavailable'; END IF;
  IF NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='hr-notice-files' AND o.name=f.object_path AND o.metadata->>'size'=f.size_bytes::text) THEN RAISE EXCEPTION 'Attachment upload incomplete'; END IF;
  UPDATE hr_work.notice_attachments SET notice_id=nid,attached_at=ts,expires_at=ts+interval '30 days' WHERE id=fid;
 END LOOP;
 IF (SELECT count(*) FROM hr_work.notice_attachments a WHERE a.notice_id=nid AND a.removed_at IS NULL AND a.purged_at IS NULL AND a.expires_at>now())>5 THEN RAISE EXCEPTION 'Attachment limit';END IF;
 RETURN result;
END $function$
;
\ir ../supabase/migrations/20261224_hr_important_notices.sql
INSERT INTO public.employees VALUES
 ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',NULL,NULL),
 ('00000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002',NULL,NULL),
 ('00000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003',NULL,current_date-1),
 ('00000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000004',now(),NULL),
 ('00000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000005',NULL,NULL);
INSERT INTO public.user_roles SELECT auth_user_id,id<>'00000000-0000-4000-8000-000000000005',CASE WHEN id='00000000-0000-4000-8000-000000000001' THEN 'admin' ELSE 'employee' END FROM public.employees;
INSERT INTO hr_work.push_devices(employee_id,auth_user_id,enabled,endpoint,p256dh,auth_key) SELECT id,auth_user_id,true,'synthetic','synthetic','synthetic' FROM public.employees;
INSERT INTO hr_work.push_devices(employee_id,auth_user_id,enabled) SELECT id,auth_user_id,false FROM public.employees WHERE id='00000000-0000-4000-8000-000000000002';
SET LOCAL ROLE authenticated;
SELECT set_config('test.uid','10000000-0000-4000-8000-000000000001',true);
DO $$ DECLARE r jsonb; n jsonb; BEGIN
 r:=public.hr_save_notice_with_alert('create',p_title=>'일반',p_body=>'fixture');
 IF r->>'queued_devices'<>'0' THEN RAISE EXCEPTION 'ordinary notice sent';END IF;
 r:=public.hr_save_notice_with_alert('create',p_title=>'중요',p_body=>'fixture',p_important=>true);
 IF r->>'queued_devices'<>'2' THEN RAISE EXCEPTION 'wrong recipient count: %',r;END IF;
 n:=(SELECT value FROM jsonb_array_elements(public.hr_notice_listing()) WHERE value->>'id'=r->>'id');
 IF n->>'is_important'<>'true' OR n->>'updated_at' IS NULL THEN RAISE EXCEPTION 'admin detail invalid';END IF;
 r:=public.hr_save_notice_with_alert('update',(r->>'id')::uuid,'수정','fixture',(r->>'updated_at')::timestamptz,p_important=>true);
 IF r->>'queued_devices'<>'0' THEN RAISE EXCEPTION 'edit resent notice';END IF;
END $$;
SELECT set_config('test.uid','10000000-0000-4000-8000-000000000002',true);
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.hr_notice_listing()) n WHERE n->>'is_important'='true' AND NOT n?'updated_at') THEN RAISE EXCEPTION 'employee notice missing'; END IF;
 BEGIN PERFORM public.hr_save_notice_with_alert('create',p_title=>'forbidden',p_body=>'fixture',p_important=>true);RAISE EXCEPTION 'employee broadcast allowed';EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ DECLARE jobs jsonb;BEGIN
 IF (SELECT count(*) FROM hr_work.push_jobs)<>2 OR (SELECT n FROM hr_work.wake_count)<>1 THEN RAISE EXCEPTION 'queue mismatch';END IF;
 jobs:=hr_push_api.claim('synthetic-token');
 IF jsonb_array_length(jobs)<>2 OR EXISTS(SELECT 1 FROM jsonb_array_elements(jobs) j WHERE j->>'event_type'<>'important_notice') THEN RAISE EXCEPTION 'claim mismatch';END IF;
END $$;
ROLLBACK;
\echo IMPORTANT_NOTICE_SQL_PASS
