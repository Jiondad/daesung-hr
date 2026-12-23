-- Attendance observers: snapshot recipients at submission, separate read-only event feed.
CREATE SCHEMA hr_reference_api;
REVOKE ALL ON SCHEMA hr_reference_api FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA hr_reference_api TO authenticated;
ALTER TABLE hr_work.routes ADD COLUMN reference_ids uuid[] NOT NULL DEFAULT '{}',
 ADD CONSTRAINT hr_route_reference_disjoint CHECK (NOT (approvers && reference_ids) AND NOT (employee=ANY(reference_ids)) AND array_position(reference_ids,NULL::uuid) IS NULL AND cardinality(reference_ids)<=59);
ALTER TABLE hr_work.requests ADD COLUMN reference_ids uuid[] NOT NULL DEFAULT '{}',
 ADD CONSTRAINT hr_request_reference_disjoint CHECK (NOT (route && reference_ids) AND NOT (owner_id=ANY(reference_ids)) AND array_position(reference_ids,NULL::uuid) IS NULL AND cardinality(reference_ids)<=59 AND (kind='근태' OR cardinality(reference_ids)=0));
CREATE TABLE hr_work.reference_events(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 request_id uuid NOT NULL REFERENCES hr_work.requests(id),
 recipient_id uuid NOT NULL REFERENCES public.employees(id),
 actor_id uuid NOT NULL REFERENCES public.employees(id),
 step integer NOT NULL CHECK(step>=0),
 event_type text NOT NULL CHECK(event_type IN ('신청','중간승인','최종승인','반려','취소')),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 read_at timestamptz,
 UNIQUE(request_id,recipient_id,event_type,step)
);
CREATE INDEX reference_events_recipient_idx ON hr_work.reference_events(recipient_id,request_id,id);
CREATE INDEX reference_events_unread_idx ON hr_work.reference_events(recipient_id) WHERE read_at IS NULL;
ALTER TABLE hr_work.reference_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON hr_work.reference_events FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE hr_work.reference_events_id_seq FROM PUBLIC,anon,authenticated;

CREATE FUNCTION hr_reference_api.route_members() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT CASE WHEN hr_work.actor() IS NULL THEN NULL ELSE jsonb_build_object(
 'approvers',coalesce((SELECT approvers FROM hr_work.routes WHERE employee=hr_work.actor()),'{}'::uuid[]),
 'references',coalesce((SELECT reference_ids FROM hr_work.routes WHERE employee=hr_work.actor()),'{}'::uuid[])) END $$;
CREATE FUNCTION hr_reference_api.save_route(p_approvers uuid[],p_references uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE me uuid:=hr_work.actor(); old_approvers uuid[];
BEGIN
 IF me IS NULL OR p_approvers IS NULL OR p_references IS NULL OR cardinality(p_approvers) NOT BETWEEN 1 AND 59 OR cardinality(p_references)>59 OR array_position(p_approvers,NULL::uuid) IS NOT NULL OR array_position(p_references,NULL::uuid) IS NOT NULL OR me=ANY(p_references) OR p_approvers && p_references THEN RAISE EXCEPTION 'Invalid approval or reference route' USING ERRCODE='22023';END IF;
 PERFORM 1 FROM public.employees e WHERE e.id=me OR e.id=ANY(p_approvers||p_references) ORDER BY e.id FOR UPDATE;
 IF hr_work.actor() IS DISTINCT FROM me THEN RAISE EXCEPTION 'Inactive employee' USING ERRCODE='42501';END IF;
 SELECT approvers INTO old_approvers FROM hr_work.routes WHERE employee=me FOR UPDATE;
 IF me=ANY(p_approvers) AND NOT (old_approvers IS NOT DISTINCT FROM p_approvers AND cardinality(p_approvers)=1 AND EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=auth.uid() AND r.enabled AND r.role='super_admin')) THEN RAISE EXCEPTION 'Invalid self approval' USING ERRCODE='22023';END IF;
 IF (SELECT count(DISTINCT e.id) FROM public.employees e JOIN public.user_roles r ON r.user_id=e.auth_user_id AND r.enabled WHERE e.archived_at IS NULL AND e.id=ANY(p_approvers||p_references) AND (e.termination_date IS NULL OR e.termination_date>(now() AT TIME ZONE 'Asia/Seoul')::date))<>cardinality(p_approvers)+cardinality(p_references) THEN RAISE EXCEPTION 'Inactive or duplicate route member' USING ERRCODE='22023';END IF;
 INSERT INTO hr_work.routes(employee,approvers,reference_ids) VALUES(me,p_approvers,p_references) ON CONFLICT(employee) DO UPDATE SET approvers=excluded.approvers,reference_ids=excluded.reference_ids;
 RETURN jsonb_build_object('approvers',p_approvers,'references',p_references);
END $$;

-- Keep the original submission validation and idempotency. Capture both member arrays from the same route row.
CREATE OR REPLACE FUNCTION hr_work.hr_submit(p_key uuid,p_kind text,p_date date,p_description text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE me uuid:=hr_work.actor(); route_ids uuid[]; ref_ids uuid[]; result hr_work.requests%rowtype;
BEGIN
 IF me IS NULL OR p_kind NOT IN ('재직증명서','경력증명서','근태') OR p_date IS NULL OR p_description IS NULL OR length(trim(p_description)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Invalid request';END IF;
 SELECT approvers,CASE WHEN p_kind='근태' THEN reference_ids ELSE '{}'::uuid[] END INTO STRICT route_ids,ref_ids FROM hr_work.routes WHERE employee=me;
 PERFORM 1 FROM public.employees e WHERE e.id=me OR e.id=ANY(route_ids||ref_ids) ORDER BY e.id FOR SHARE;
 IF hr_work.actor() IS DISTINCT FROM me THEN RAISE EXCEPTION 'Inactive employee';END IF;
 IF (me=ANY(route_ids) AND NOT (cardinality(route_ids)=1 AND EXISTS(SELECT 1 FROM public.user_roles r WHERE r.user_id=auth.uid() AND r.enabled AND r.role='super_admin'))) OR
 (SELECT count(DISTINCT e.id) FROM public.employees e JOIN public.user_roles r ON e.auth_user_id=r.user_id AND r.enabled WHERE e.archived_at IS NULL AND e.id=ANY(route_ids) AND (e.termination_date IS NULL OR e.termination_date>(now() AT TIME ZONE 'Asia/Seoul')::date))<>cardinality(route_ids) THEN RAISE EXCEPTION 'Invalid approval route';END IF;
 -- A former employee must not receive a new reference grant. Existing documents keep their snapshot.
 IF (SELECT count(DISTINCT e.id) FROM public.employees e JOIN public.user_roles r ON e.auth_user_id=r.user_id AND r.enabled WHERE e.archived_at IS NULL AND e.id=ANY(ref_ids) AND (e.termination_date IS NULL OR e.termination_date>(now() AT TIME ZONE 'Asia/Seoul')::date))<>cardinality(ref_ids) THEN RAISE EXCEPTION 'Invalid reference route';END IF;
 INSERT INTO hr_work.requests(request_key,owner_id,kind,description,work_date,route,reference_ids) VALUES(p_key,me,p_kind,trim(p_description),p_date,route_ids,ref_ids) ON CONFLICT(owner_id,request_key) DO NOTHING;
 SELECT * INTO STRICT result FROM hr_work.requests WHERE owner_id=me AND request_key=p_key;
 IF (result.kind,result.description,result.work_date) IS DISTINCT FROM (p_kind,trim(p_description),p_date) THEN RAISE EXCEPTION 'Request key conflict';END IF;
 RETURN result.id;
END $$;

CREATE FUNCTION hr_work.emit_reference_events() RETURNS trigger LANGUAGE plpgsql SET search_path TO ''
AS $$
DECLARE label text; event_step integer; actor uuid; stamp timestamptz;
BEGIN
 IF new.kind<>'근태' OR cardinality(new.reference_ids)=0 THEN RETURN new;END IF;
 IF TG_OP='INSERT' THEN
  label:='신청';event_step:=0;actor:=new.owner_id;stamp:=new.created_at;
 ELSIF new.status='취소' AND old.status<>'취소' THEN
  label:='취소';event_step:=old.step;SELECT actor_id,cancelled_at INTO actor,stamp FROM hr_work.cancellations WHERE request_id=new.id;
 ELSIF new.status='반려' AND old.status='진행' THEN
  label:='반려';event_step:=old.step;SELECT d.actor,d.decided_at INTO actor,stamp FROM hr_work.decisions d WHERE d.request_id=new.id AND d.step=event_step;
 ELSIF new.status='승인' AND old.status='진행' THEN
  label:='최종승인';event_step:=old.step;SELECT d.actor,d.decided_at INTO actor,stamp FROM hr_work.decisions d WHERE d.request_id=new.id AND d.step=event_step;
 ELSIF new.status='진행' AND old.status='진행' AND new.step>old.step THEN
  label:='중간승인';event_step:=old.step;SELECT d.actor,d.decided_at INTO actor,stamp FROM hr_work.decisions d WHERE d.request_id=new.id AND d.step=event_step;
 ELSE RETURN new;
 END IF;
 IF actor IS NULL OR stamp IS NULL THEN RAISE EXCEPTION 'Missing approval event';END IF;
 INSERT INTO hr_work.reference_events(request_id,recipient_id,actor_id,step,event_type,occurred_at)
 SELECT new.id,recipient,actor,event_step,label,stamp FROM unnest(new.reference_ids) recipient
 ON CONFLICT(request_id,recipient_id,event_type,step) DO NOTHING;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION hr_work.emit_reference_events() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER reference_notifications AFTER INSERT OR UPDATE OF status,step ON hr_work.requests FOR EACH ROW EXECUTE FUNCTION hr_work.emit_reference_events();

CREATE FUNCTION hr_reference_api.inbox() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
 WITH me AS (SELECT hr_work.actor() AS id),
 grouped AS (
 SELECT d.id,d.created_at,d.owner_id,coalesce(d.attendance_kind,d.kind) kind,d.description,d.status,coalesce(d.work_dates,array[d.work_date]) work_dates,
 d.step,cardinality(d.route) route_length,e.name owner_name,e.employee_no owner_no,
 count(*) FILTER(WHERE v.read_at IS NULL) unread_count,
 jsonb_agg(jsonb_build_object('id',v.id::text,'event',v.event_type,'step',v.step,'actor_name',a.name,'occurred_at',v.occurred_at,'read_at',v.read_at) ORDER BY v.id) events
 FROM me JOIN hr_work.reference_events v ON v.recipient_id=me.id JOIN hr_work.requests d ON d.id=v.request_id AND me.id=ANY(d.reference_ids)
 JOIN public.employees e ON e.id=d.owner_id JOIN public.employees a ON a.id=v.actor_id
 WHERE me.id IS NOT NULL AND d.kind='근태'
 GROUP BY d.id,e.name,e.employee_no
 )
 SELECT coalesce(jsonb_agg(to_jsonb(grouped) ORDER BY created_at DESC),'[]'::jsonb) FROM grouped
$$;
CREATE FUNCTION hr_reference_api.unread() RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT count(*) FROM hr_work.reference_events v JOIN hr_work.requests d ON d.id=v.request_id WHERE v.recipient_id=hr_work.actor() AND v.recipient_id=ANY(d.reference_ids) AND v.read_at IS NULL $$;
CREATE FUNCTION hr_reference_api.mark_read(p_ids bigint[]) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE me uuid:=hr_work.actor(); changed bigint;
BEGIN
 IF me IS NULL OR p_ids IS NULL OR cardinality(p_ids)>2000 OR array_position(p_ids,NULL::bigint) IS NOT NULL THEN RAISE EXCEPTION 'Invalid reference read' USING ERRCODE='42501';END IF;
 UPDATE hr_work.reference_events v SET read_at=clock_timestamp() FROM hr_work.requests d WHERE d.id=v.request_id AND v.recipient_id=me AND me=ANY(d.reference_ids) AND v.id=ANY(p_ids) AND v.read_at IS NULL;
 GET DIAGNOSTICS changed=ROW_COUNT;RETURN changed;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA hr_reference_api FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA hr_reference_api TO authenticated;

CREATE FUNCTION public.hr_my_route_members() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$ SELECT hr_reference_api.route_members() $$;
CREATE FUNCTION public.hr_save_route_members(p_approvers uuid[],p_references uuid[]) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO '' AS $$ SELECT hr_reference_api.save_route(p_approvers,p_references) $$;
CREATE FUNCTION public.hr_reference_inbox() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$ SELECT hr_reference_api.inbox() $$;
CREATE FUNCTION public.hr_reference_unread() RETURNS bigint LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$ SELECT hr_reference_api.unread() $$;
CREATE FUNCTION public.hr_reference_mark_read(p_ids bigint[]) RETURNS bigint LANGUAGE sql SECURITY INVOKER SET search_path TO '' AS $$ SELECT hr_reference_api.mark_read(p_ids) $$;
REVOKE ALL ON FUNCTION public.hr_my_route_members(),public.hr_save_route_members(uuid[],uuid[]),public.hr_reference_inbox(),public.hr_reference_unread(),public.hr_reference_mark_read(bigint[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hr_my_route_members(),public.hr_save_route_members(uuid[],uuid[]),public.hr_reference_inbox(),public.hr_reference_unread(),public.hr_reference_mark_read(bigint[]) TO authenticated;
