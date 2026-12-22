create or replace function hr_work.hr_submit(p_key uuid,p_kind text,p_date date,p_description text)
returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid:=hr_work.actor(); route_ids uuid[]; result hr_work.requests%rowtype;
begin
 if me is null or p_kind not in ('재직증명서','경력증명서','근태') or p_date is null or p_description is null or length(trim(p_description)) not between 1 and 500 then raise exception 'Invalid request'; end if;
 select approvers into strict route_ids from hr_work.routes where employee=me;
 if (me=any(route_ids) and not (cardinality(route_ids)=1 and exists(select 1 from public.user_roles r where r.user_id=auth.uid() and r.enabled and r.role='super_admin'))) or (select count(distinct e.id) from public.employees e join public.user_roles r on e.auth_user_id=r.user_id and r.enabled where e.id=any(route_ids) and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date))<>cardinality(route_ids) then raise exception 'Invalid approval route'; end if;
 insert into hr_work.requests(request_key,owner_id,kind,description,work_date,route) values(p_key,me,p_kind,trim(p_description),p_date,route_ids) on conflict(owner_id,request_key) do nothing;
 select * into strict result from hr_work.requests where owner_id=me and request_key=p_key;
 if (result.kind,result.description,result.work_date) is distinct from (p_kind,trim(p_description),p_date) then raise exception 'Request key conflict'; end if;
 return result.id;
end $$;

