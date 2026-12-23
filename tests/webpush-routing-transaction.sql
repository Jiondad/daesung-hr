BEGIN;
CREATE TEMP TABLE employees(id uuid PRIMARY KEY,auth_user_id uuid,archived_at timestamptz,termination_date date) ON COMMIT DROP;
CREATE TEMP TABLE user_roles(user_id uuid,enabled boolean) ON COMMIT DROP;
CREATE TEMP TABLE push_devices(id uuid,employee_id uuid,auth_user_id uuid,enabled boolean) ON COMMIT DROP;
CREATE TEMP TABLE push_jobs(device_id uuid,recipient_id uuid,request_id uuid,event_type text,step integer,UNIQUE(device_id,request_id,event_type,step)) ON COMMIT DROP;
CREATE TEMP TABLE requests(id uuid,kind text,status text,step integer,route uuid[],reference_ids uuid[],owner_id uuid) ON COMMIT DROP;
CREATE FUNCTION pg_temp.push_wake() RETURNS void LANGUAGE plpgsql AS $$ BEGIN RETURN; END $$;
CREATE FUNCTION pg_temp.enqueue_push() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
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
 INSERT INTO pg_temp.push_jobs(device_id,recipient_id,request_id,event_type,step)
 SELECT d.id,d.employee_id,new.id,t.event_type,new.step
 FROM (
   SELECT new.route[new.step] AS recipient,'approval'::text AS event_type WHERE approval
   UNION ALL SELECT unnest(new.reference_ids),ref_event WHERE ref_event IS NOT NULL
   UNION ALL SELECT new.owner_id,owner_event WHERE owner_event IS NOT NULL
 ) t JOIN pg_temp.push_devices d ON d.employee_id=t.recipient AND d.enabled
 JOIN pg_temp.employees e ON e.id=d.employee_id AND e.auth_user_id=d.auth_user_id AND e.archived_at IS NULL
 JOIN pg_temp.user_roles r ON r.user_id=e.auth_user_id AND r.enabled
 WHERE e.termination_date IS NULL OR e.termination_date>(now() AT TIME ZONE 'Asia/Seoul')::date
 ON CONFLICT(device_id,request_id,event_type,step) DO NOTHING;
 GET DIAGNOSTICS added=ROW_COUNT;
 IF added>0 THEN BEGIN PERFORM pg_temp.push_wake(); EXCEPTION WHEN OTHERS THEN NULL; END; END IF;
 RETURN new;
END $$;

CREATE TRIGGER push_notifications AFTER INSERT OR UPDATE OF status,step ON pg_temp.requests FOR EACH ROW EXECUTE FUNCTION pg_temp.enqueue_push();
DO $$
DECLARE maker uuid:=gen_random_uuid(); first_approver uuid:=gen_random_uuid(); second_approver uuid:=gen_random_uuid(); ref uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); person uuid;
BEGIN
 FOREACH person IN ARRAY ARRAY[maker,first_approver,second_approver,ref,outsider] LOOP
 INSERT INTO pg_temp.employees VALUES(person,person,NULL,NULL);
 INSERT INTO pg_temp.user_roles VALUES(person,true);
 INSERT INTO pg_temp.push_devices VALUES(gen_random_uuid(),person,person,true);
 END LOOP;
 INSERT INTO pg_temp.requests VALUES(rid,'근태','진행',1,ARRAY[first_approver,second_approver],ARRAY[ref],maker);
 IF (SELECT count(*) FROM pg_temp.push_jobs)<>2 OR NOT EXISTS(SELECT 1 FROM pg_temp.push_jobs WHERE recipient_id=first_approver AND event_type='approval') OR NOT EXISTS(SELECT 1 FROM pg_temp.push_jobs WHERE recipient_id=ref AND event_type='reference_submit') THEN RAISE EXCEPTION 'submit recipients'; END IF;
 UPDATE pg_temp.requests SET step=2 WHERE id=rid;
 IF (SELECT count(*) FROM pg_temp.push_jobs)<>4 OR NOT EXISTS(SELECT 1 FROM pg_temp.push_jobs WHERE recipient_id=second_approver AND event_type='approval') THEN RAISE EXCEPTION 'next approval recipients'; END IF;
 UPDATE pg_temp.requests SET status='승인' WHERE id=rid;
 IF (SELECT count(*) FROM pg_temp.push_jobs)<>6 OR NOT EXISTS(SELECT 1 FROM pg_temp.push_jobs WHERE recipient_id=maker AND event_type='owner_approved') OR NOT EXISTS(SELECT 1 FROM pg_temp.push_jobs WHERE recipient_id=ref AND event_type='reference_approved') THEN RAISE EXCEPTION 'result recipients'; END IF;
 UPDATE pg_temp.requests SET status='승인' WHERE id=rid;
 IF (SELECT count(*) FROM pg_temp.push_jobs)<>6 OR EXISTS(SELECT 1 FROM pg_temp.push_jobs WHERE recipient_id=outsider) THEN RAISE EXCEPTION 'duplicate/outsider'; END IF;
 UPDATE pg_temp.requests SET status='취소' WHERE id=rid;
 IF (SELECT count(*) FROM pg_temp.push_jobs)<>8 THEN RAISE EXCEPTION 'cancel recipients'; END IF;
END $$;
SELECT 'PUSH_ROUTING_SYNTHETIC_PASS' AS state;
ROLLBACK;
