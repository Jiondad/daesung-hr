-- Employee master lifecycle. Archive rather than physically remove historical staff.
ALTER TABLE public.employees ADD COLUMN archived_at timestamptz, ADD COLUMN archived_role_enabled boolean;
GRANT SELECT(archived_at) ON public.employees TO authenticated;
ALTER POLICY admin_insert ON public.employees WITH CHECK (
  employee_no ~ '^[0-9]{6}$' AND length(btrim(name)) BETWEEN 1 AND 80
  AND archived_at IS NULL
  AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id=(SELECT auth.uid()) AND r.enabled AND r.role IN ('admin','super_admin'))
);
ALTER POLICY admin_update ON public.employees USING (
 archived_at IS NULL AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id=(SELECT auth.uid()) AND r.enabled AND r.role IN ('admin','super_admin'))
) WITH CHECK (
 archived_at IS NULL AND length(btrim(name)) BETWEEN 1 AND 80 AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id=(SELECT auth.uid()) AND r.enabled AND r.role IN ('admin','super_admin'))
);

CREATE OR REPLACE FUNCTION public.hr_staff_set_archived(p_id uuid,p_archive boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $fn$
DECLARE actor_role text; target public.employees%rowtype; target_role text; was_enabled boolean;
BEGIN
  SELECT r.role INTO actor_role FROM public.user_roles r JOIN public.employees e ON e.auth_user_id=r.user_id
    WHERE r.user_id=auth.uid() AND r.enabled AND e.archived_at IS NULL
      AND (e.termination_date IS NULL OR e.termination_date>(now() AT TIME ZONE 'Asia/Seoul')::date);
  IF actor_role IS NULL OR actor_role NOT IN ('admin','super_admin') OR p_archive IS NULL THEN
    RAISE EXCEPTION 'Staff administration permission required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO target FROM public.employees WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  SELECT role,enabled INTO target_role,was_enabled FROM public.user_roles WHERE user_id=target.auth_user_id FOR UPDATE;
  IF target.auth_user_id=auth.uid() OR target.intended_role='super_admin' OR target_role='super_admin'
      OR (actor_role='admin' AND (target.intended_role='admin' OR target_role='admin')) THEN RETURN 'protected'; END IF;
  IF p_archive THEN
    IF target.archived_at IS NOT NULL THEN RETURN 'already_archived'; END IF;
    IF EXISTS(SELECT 1 FROM hr_work.requests d WHERE d.status='진행' AND (d.owner_id=p_id OR p_id=ANY(d.route))) THEN RETURN 'pending_documents'; END IF;
    IF EXISTS(SELECT 1 FROM hr_work.routes r JOIN public.employees e ON e.id=r.employee
       WHERE e.id<>p_id AND e.archived_at IS NULL
       AND (e.termination_date IS NULL OR e.termination_date>(now() AT TIME ZONE 'Asia/Seoul')::date)
       AND p_id=ANY(r.approvers)) THEN RETURN 'approval_route'; END IF;
    UPDATE public.employees SET archived_at=now(),archived_role_enabled=was_enabled WHERE id=p_id;
    UPDATE public.user_roles SET enabled=false WHERE user_id=target.auth_user_id;
    RETURN 'archived';
  ELSE
    IF target.archived_at IS NULL THEN RETURN 'already_active'; END IF;
    -- Restore a formerly enabled account only if its role still matches the intended role.
    IF target.archived_role_enabled IS TRUE AND (target_role IS DISTINCT FROM target.intended_role OR target.auth_user_id IS NULL) THEN RETURN 'role_conflict'; END IF;
    UPDATE public.employees SET archived_at=NULL,archived_role_enabled=NULL WHERE id=p_id;
    IF target.archived_role_enabled IS TRUE AND (target.termination_date IS NULL OR target.termination_date>(now() AT TIME ZONE 'Asia/Seoul')::date) THEN
      UPDATE public.user_roles SET enabled=true WHERE user_id=target.auth_user_id;
    END IF;
    RETURN 'restored';
  END IF;
END $fn$;
REVOKE ALL ON FUNCTION public.hr_staff_set_archived(uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.hr_staff_set_archived(uuid,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION hr_work.actor()
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select e.id from public.employees e join public.user_roles r on r.user_id=e.auth_user_id
 where r.user_id=auth.uid() and r.enabled and e.archived_at is null and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date)
$function$;

CREATE OR REPLACE FUNCTION public.hr_organization()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ select case when hr_work.actor() is null then null else jsonb_build_object('departments',(select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'parent_id',d.parent_id) order by d.name),'[]'::jsonb) from public.departments d),'employees',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'department_id',e.department_id,'position_rank',e.position_rank,'can_approve',exists(select 1 from public.user_roles r where r.user_id=e.auth_user_id and r.enabled)) order by e.position_rank,e.promotion_date nulls last,e.original_hire_date nulls last,e.employee_no),'[]'::jsonb) from public.employees e where e.archived_at is null and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date))) end $function$;

CREATE OR REPLACE FUNCTION public.hr_claim_enrollment(p_employee_no text, p_hash text)
 RETURNS TABLE(claim_id uuid, enrollment_id uuid, auth_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid:=gen_random_uuid(); enrollment uuid; emp uuid; existing uuid; alias text;
begin
 update hr_work.enrollment v set claim_id=c,claim_until=now()+interval '5 minutes'
 from public.employees e where v.employee_id=e.id and e.employee_no=p_employee_no
 and v.code_hash=p_hash and v.expires_at>now() and v.activated_at is null
 and (v.claim_until is null or v.claim_until<now()) and e.auth_user_id is null and e.archived_at is null
 and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date)
 returning v.enrollment_id,v.employee_id into enrollment,emp;
 if not found then return; end if;
 alias:=p_employee_no||'@hr.daesung.invalid';
 select id into existing from auth.users where email=alias and raw_app_meta_data->>'hr_enrollment'=enrollment::text;
 return query select c,enrollment,existing;
end $function$;

CREATE OR REPLACE FUNCTION public.hr_complete_enrollment(p_claim uuid, p_auth_user uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v hr_work.enrollment%rowtype; e public.employees%rowtype;
begin
 select * into strict v from hr_work.enrollment where claim_id=p_claim and claim_until>now() and activated_at is null for update;
 select * into strict e from public.employees where id=v.employee_id for update;
 if e.archived_at is not null or e.auth_user_id is not null or (e.termination_date is not null and e.termination_date<=(now() at time zone 'Asia/Seoul')::date) or not exists(select from auth.users where id=p_auth_user and email=e.employee_no||'@hr.daesung.invalid' and email_confirmed_at is not null and raw_app_meta_data->>'hr_enrollment'=v.enrollment_id::text) then raise exception 'Enrollment confirmation failed'; end if;
 update public.employees set auth_user_id=p_auth_user where id=e.id;
 insert into public.user_roles(user_id,role,enabled) values(p_auth_user,e.intended_role,true);
 update hr_work.enrollment set activated_at=now(),claim_id=null,claim_until=null where employee_id=e.id;
 return true;
end $function$;

CREATE OR REPLACE FUNCTION public.link_hr_account(p_employee_no text, p_user uuid, p_verified_email text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare e public.employees%rowtype;
begin
 select * into strict e from public.employees where employee_no=p_employee_no for update;
 if e.archived_at is not null or e.termination_date <= (now() at time zone 'Asia/Seoul')::date or (e.auth_user_id is not null and e.auth_user_id<>p_user) then
   raise exception 'Inactive employee or conflicting account';
 end if;
 if not exists(select 1 from auth.users where id=p_user and email_confirmed_at is not null and lower(email)=lower(trim(p_verified_email))) then
   raise exception 'Confirmed account required';
 end if;
 update public.employees set auth_user_id=p_user where id=e.id and auth_user_id is null;
 insert into public.user_roles(user_id,role,enabled) values(p_user,e.intended_role,true) on conflict(user_id) do nothing;
 if not exists(select 1 from public.user_roles where user_id=p_user and role=e.intended_role and enabled) then raise exception 'Existing role conflict'; end if;
end $function$;

CREATE OR REPLACE FUNCTION public.hr_save_approval_route(p_approvers uuid[])
 RETURNS uuid[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ declare me uuid:=hr_work.actor(); begin if me is null or p_approvers is null or cardinality(p_approvers) not between 1 and 59 or array_position(p_approvers,null) is not null or me=any(p_approvers) then raise exception 'Invalid approval route'; end if; perform 1 from public.employees e where e.id=me or e.id=any(p_approvers) order by e.id for share; if hr_work.actor() is distinct from me then raise exception 'Inactive employee'; end if; if (select count(distinct e.id) from public.employees e join public.user_roles r on r.user_id=e.auth_user_id and r.enabled where e.archived_at is null and e.id=any(p_approvers) and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date))<>cardinality(p_approvers) then raise exception 'Invalid or duplicate approver'; end if; insert into hr_work.routes(employee,approvers) values(me,p_approvers) on conflict(employee) do update set approvers=excluded.approvers; return p_approvers; end $function$;

CREATE OR REPLACE FUNCTION hr_work.hr_submit(p_key uuid, p_kind text, p_date date, p_description text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid:=hr_work.actor(); route_ids uuid[]; result hr_work.requests%rowtype;
begin
 if me is null or p_kind not in ('재직증명서','경력증명서','근태') or p_date is null or p_description is null or length(trim(p_description)) not between 1 and 500 then raise exception 'Invalid request'; end if;
 select approvers into strict route_ids from hr_work.routes where employee=me;
 perform 1 from public.employees e where e.id=me or e.id=any(route_ids) order by e.id for share;
 if hr_work.actor() is distinct from me then raise exception 'Inactive employee'; end if;
 if (me=any(route_ids) and not (cardinality(route_ids)=1 and exists(select 1 from public.user_roles r where r.user_id=auth.uid() and r.enabled and r.role='super_admin'))) or (select count(distinct e.id) from public.employees e join public.user_roles r on e.auth_user_id=r.user_id and r.enabled where e.archived_at is null and e.id=any(route_ids) and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date))<>cardinality(route_ids) then raise exception 'Invalid approval route'; end if;
 insert into hr_work.requests(request_key,owner_id,kind,description,work_date,route) values(p_key,me,p_kind,trim(p_description),p_date,route_ids) on conflict(owner_id,request_key) do nothing;
 select * into strict result from hr_work.requests where owner_id=me and request_key=p_key;
 if (result.kind,result.description,result.work_date) is distinct from (p_kind,trim(p_description),p_date) then raise exception 'Request key conflict'; end if;
 return result.id;
end $function$;
