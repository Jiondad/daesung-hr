-- Manage the existing HR announcement store; no demo data and no direct table/API grants.
ALTER TABLE hr_work.notices
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN removed_at timestamptz;

-- Only published, non-removed notices and the current employee's read receipt.
CREATE OR REPLACE FUNCTION public.hr_notices()
 RETURNS TABLE(id uuid, title text, body text, published_at timestamptz, is_read boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
 select n.id,n.title,n.body,n.published_at,exists(select 1 from hr_work.notice_reads r where r.notice_id=n.id and r.employee_id=hr_work.actor())
 from hr_work.notices n where hr_work.actor() is not null and n.published_at<=now() and n.removed_at is null
 order by n.published_at desc,n.id
$function$;
CREATE OR REPLACE FUNCTION public.hr_read_notice(p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
declare me uuid:=hr_work.actor();
begin
 if me is null or not exists(select 1 from hr_work.notices where id=p_id and published_at<=now() and removed_at is null) then raise exception 'Notice unavailable';end if;
 insert into hr_work.notice_reads(notice_id,employee_id) values(p_id,me) on conflict do nothing;
end $function$;
REVOKE ALL ON FUNCTION public.hr_notices(),public.hr_read_notice(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.hr_notices(),public.hr_read_notice(uuid) TO authenticated;

-- Privileged code is in a new non-exposed schema, not the existing hr_work schema.
-- The API wrapper is SECURITY INVOKER; no general HR table privileges are changed.
CREATE SCHEMA hr_notice_admin;
REVOKE ALL ON SCHEMA hr_notice_admin FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA hr_notice_admin TO authenticated;
CREATE FUNCTION hr_notice_admin.manage(p_action text,p_id uuid,p_title text,p_body text,p_expected timestamptz)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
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
end $function$;
REVOKE ALL ON FUNCTION hr_notice_admin.manage(text,uuid,text,text,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION hr_notice_admin.manage(text,uuid,text,text,timestamptz) TO authenticated;

CREATE FUNCTION public.hr_manage_notices(p_action text,p_id uuid DEFAULT NULL,p_title text DEFAULT NULL,p_body text DEFAULT NULL,p_expected timestamptz DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO ''
AS $function$
 select hr_notice_admin.manage(p_action,p_id,p_title,p_body,p_expected);
$function$;
REVOKE ALL ON FUNCTION public.hr_manage_notices(text,uuid,text,text,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.hr_manage_notices(text,uuid,text,text,timestamptz) TO authenticated;
