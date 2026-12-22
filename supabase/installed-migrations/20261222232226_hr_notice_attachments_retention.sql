-- Private announcement file storage. File bytes stay in Supabase Storage, not the HR database.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES ('hr-notice-files','hr-notice-files',false,10485760,ARRAY['application/octet-stream']);
CREATE TABLE hr_work.notice_attachments(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 notice_id uuid REFERENCES hr_work.notices(id),
 uploaded_by uuid NOT NULL REFERENCES public.employees(id),
 object_path text NOT NULL UNIQUE,
 filename text NOT NULL CHECK(char_length(filename) BETWEEN 1 AND 180),
 size_bytes bigint NOT NULL CHECK(size_bytes BETWEEN 1 AND 10485760),
 created_at timestamptz NOT NULL DEFAULT now(),
 attached_at timestamptz,
 expires_at timestamptz,
 removed_at timestamptz,
 purged_at timestamptz,
 CHECK ((notice_id IS NULL AND attached_at IS NULL AND expires_at IS NULL) OR
        (notice_id IS NOT NULL AND attached_at IS NOT NULL AND expires_at IS NOT NULL))
);
ALTER TABLE hr_work.notice_attachments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hr_work.notice_attachments FROM PUBLIC,anon,authenticated;
CREATE INDEX notice_attachments_notice_idx ON hr_work.notice_attachments(notice_id);
CREATE INDEX notice_attachments_owner_idx ON hr_work.notice_attachments(uploaded_by,created_at);

CREATE FUNCTION hr_notice_admin.file_is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO ''
AS $$ SELECT hr_work.actor() IS NOT NULL AND EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=auth.uid() AND r.enabled AND r.role IN ('admin','super_admin')) $$;
REVOKE ALL ON FUNCTION hr_notice_admin.file_is_admin() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION hr_notice_admin.reserve_file(p_name text,p_size bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE me uuid:=hr_work.actor(); fid uuid:=gen_random_uuid(); path text;
BEGIN
 IF NOT hr_notice_admin.file_is_admin() THEN RAISE EXCEPTION 'Admin required' USING ERRCODE='42501'; END IF;
 IF p_name IS NULL OR char_length(p_name) NOT BETWEEN 1 AND 180 OR position('/' IN p_name)>0 OR position(chr(92) IN p_name)>0 OR p_name ~ '[[:cntrl:]]' OR p_name !~* '[.](pdf|doc|docx|xls|xlsx|ppt|pptx|hwp|hwpx|txt|csv|png|jpg|jpeg|webp|gif|zip|7z|odt|ods|odp)$' OR p_size IS NULL OR p_size NOT BETWEEN 1 AND 10485760 THEN
   RAISE EXCEPTION 'Invalid attachment' USING ERRCODE='22023';
 END IF;
 PERFORM 1 FROM public.employees WHERE id=me FOR UPDATE;
 IF (SELECT count(*) FROM hr_work.notice_attachments WHERE uploaded_by=me AND notice_id IS NULL AND removed_at IS NULL AND created_at>now()-interval '1 hour')>=20 THEN RAISE EXCEPTION 'Pending upload limit'; END IF;
 path:=fid::text;
 INSERT INTO hr_work.notice_attachments(id,uploaded_by,object_path,filename,size_bytes) VALUES(fid,me,path,p_name,p_size);
 RETURN jsonb_build_object('id',fid,'object_path',path);
END $$;
REVOKE ALL ON FUNCTION hr_notice_admin.reserve_file(text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION hr_notice_admin.reserve_file(text,bigint) TO authenticated;

CREATE FUNCTION hr_notice_admin.file_access(p_path text,p_action text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE me uuid:=hr_work.actor();
BEGIN
 IF me IS NULL THEN RETURN false; END IF;
 IF p_action='read' AND EXISTS(SELECT 1 FROM hr_work.notice_attachments f JOIN hr_work.notices n ON n.id=f.notice_id
  WHERE f.object_path=p_path AND f.removed_at IS NULL AND f.purged_at IS NULL AND f.expires_at>now() AND n.removed_at IS NULL AND n.published_at<=now()) THEN RETURN true;END IF;
 IF p_action NOT IN ('read','insert','delete') OR NOT hr_notice_admin.file_is_admin() THEN RETURN false; END IF;
 RETURN EXISTS(SELECT 1 FROM hr_work.notice_attachments f WHERE f.object_path=p_path AND f.notice_id IS NULL AND f.uploaded_by=me AND f.removed_at IS NULL AND f.purged_at IS NULL AND (p_action<>'insert' OR f.created_at>now()-interval '1 hour'));
END $$;
REVOKE ALL ON FUNCTION hr_notice_admin.file_access(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION hr_notice_admin.file_access(text,text) TO authenticated;

CREATE POLICY hr_notice_files_read ON storage.objects FOR SELECT TO authenticated USING
 (bucket_id='hr-notice-files' AND hr_notice_admin.file_access(name,'read'));
CREATE POLICY hr_notice_files_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK
 (bucket_id='hr-notice-files' AND hr_notice_admin.file_access(name,'insert'));
CREATE POLICY hr_notice_files_staged_delete ON storage.objects FOR DELETE TO authenticated USING
 (bucket_id='hr-notice-files' AND hr_notice_admin.file_access(name,'delete'));
-- No UPDATE or public/anonymous policy. Objects cannot be overwritten.

CREATE FUNCTION hr_notice_admin.discard_file(p_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
BEGIN
 IF NOT hr_notice_admin.file_is_admin() THEN RAISE EXCEPTION 'Admin required' USING ERRCODE='42501'; END IF;
 UPDATE hr_work.notice_attachments f SET removed_at=now() WHERE id=p_id AND uploaded_by=hr_work.actor() AND notice_id IS NULL AND removed_at IS NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION hr_notice_admin.discard_file(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION hr_notice_admin.discard_file(uuid) TO authenticated;

CREATE FUNCTION hr_notice_admin.visible_files() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',f.id,'notice_id',f.notice_id,'object_path',f.object_path,'filename',f.filename,'size_bytes',f.size_bytes,'expires_at',f.expires_at) ORDER BY f.attached_at,f.id),'[]'::jsonb)
 FROM hr_work.notice_attachments f JOIN hr_work.notices n ON n.id=f.notice_id
 WHERE hr_work.actor() IS NOT NULL AND f.removed_at IS NULL AND f.purged_at IS NULL AND f.expires_at>now() AND n.removed_at IS NULL AND n.published_at<=now()
$$;
REVOKE ALL ON FUNCTION hr_notice_admin.visible_files() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION hr_notice_admin.visible_files() TO authenticated;

CREATE FUNCTION hr_notice_admin.save_with_files(p_action text,p_id uuid,p_title text,p_body text,p_expected timestamptz,p_add uuid[],p_remove uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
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
END $$;
REVOKE ALL ON FUNCTION hr_notice_admin.save_with_files(text,uuid,text,text,timestamptz,uuid[],uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION hr_notice_admin.save_with_files(text,uuid,text,text,timestamptz,uuid[],uuid[]) TO authenticated;

CREATE FUNCTION public.hr_reserve_notice_file(p_name text,p_size bigint) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO '' AS $$ SELECT hr_notice_admin.reserve_file(p_name,p_size) $$;
CREATE FUNCTION public.hr_discard_notice_file(p_id uuid) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path TO '' AS $$ SELECT hr_notice_admin.discard_file(p_id) $$;
CREATE FUNCTION public.hr_notice_files() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$ SELECT hr_notice_admin.visible_files() $$;
CREATE FUNCTION public.hr_save_notice_files(p_action text,p_id uuid DEFAULT NULL,p_title text DEFAULT NULL,p_body text DEFAULT NULL,p_expected timestamptz DEFAULT NULL,p_add uuid[] DEFAULT '{}',p_remove uuid[] DEFAULT '{}') RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO '' AS $$ SELECT hr_notice_admin.save_with_files(p_action,p_id,p_title,p_body,p_expected,p_add,p_remove) $$;
REVOKE ALL ON FUNCTION public.hr_reserve_notice_file(text,bigint),public.hr_discard_notice_file(uuid),public.hr_notice_files(),public.hr_save_notice_files(text,uuid,text,text,timestamptz,uuid[],uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hr_reserve_notice_file(text,bigint),public.hr_discard_notice_file(uuid),public.hr_notice_files(),public.hr_save_notice_files(text,uuid,text,text,timestamptz,uuid[],uuid[]) TO authenticated;

-- Cleanup credentials are generated inside Vault. No secret is included in the source.
SELECT vault.create_secret(replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),'hr_notice_cleanup_token');
GRANT USAGE ON SCHEMA hr_notice_admin TO service_role;

CREATE FUNCTION hr_notice_admin.cleanup_files(p_token text,p_done uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE expected text; result jsonb; removed integer;
BEGIN
 SELECT decrypted_secret INTO expected FROM vault.decrypted_secrets WHERE name='hr_notice_cleanup_token';
 IF p_token IS NULL OR expected IS NULL OR p_token IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Cleanup unavailable' USING ERRCODE='42501';END IF;
 IF p_done IS NULL THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',q.id,'object_path',q.object_path)),'[]'::jsonb) INTO result
  FROM (SELECT f.id,f.object_path FROM hr_work.notice_attachments f LEFT JOIN hr_work.notices n ON n.id=f.notice_id
   WHERE f.purged_at IS NULL AND (f.removed_at IS NOT NULL OR n.removed_at IS NOT NULL OR f.expires_at<=now() OR (f.notice_id IS NULL AND f.created_at<=now()-interval '24 hours'))
   ORDER BY f.created_at,f.id LIMIT 100) q;
  RETURN result;
 END IF;
 IF cardinality(p_done)>100 THEN RAISE EXCEPTION 'Invalid cleanup batch';END IF;
 UPDATE hr_work.notice_attachments f SET purged_at=now()
 WHERE f.id=ANY(p_done) AND f.purged_at IS NULL
 AND (f.removed_at IS NOT NULL OR f.expires_at<=now() OR (f.notice_id IS NULL AND f.created_at<=now()-interval '24 hours') OR EXISTS(SELECT 1 FROM hr_work.notices n WHERE n.id=f.notice_id AND n.removed_at IS NOT NULL))
 AND NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='hr-notice-files' AND o.name=f.object_path);
 GET DIAGNOSTICS removed=ROW_COUNT;
 RETURN jsonb_build_object('purged',removed);
END $$;
REVOKE ALL ON FUNCTION hr_notice_admin.cleanup_files(text,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION hr_notice_admin.cleanup_files(text,uuid[]) TO service_role;
CREATE FUNCTION public.hr_notice_cleanup(p_token text,p_done uuid[] DEFAULT NULL) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path TO '' AS $$ SELECT hr_notice_admin.cleanup_files(p_token,p_done) $$;
REVOKE ALL ON FUNCTION public.hr_notice_cleanup(text,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.hr_notice_cleanup(text,uuid[]) TO service_role;
