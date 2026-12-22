
alter table hr_work.enrollment
 add column code_kind text not null default 'legacy' check(code_kind in ('legacy','pin')),
 add column failed_attempts integer not null default 0 check(failed_attempts between 0 and 5),
 add column issued_at timestamptz,
 add column issued_by uuid,
 add column retired_auth_id uuid;

create table hr_work.enrollment_audit (
 id uuid primary key default gen_random_uuid(),
 employee_id uuid not null references public.employees(id),
 actor_id uuid not null,
 event text not null check(event in ('issue','reissue','reset')),
 created_at timestamptz not null default now()
);
alter table hr_work.enrollment_audit enable row level security;
revoke all on hr_work.enrollment_audit from public,anon,authenticated;

create function public.hr_admin_enrollment_status(p_actor uuid)
returns table(employee_id uuid, state text, expires_at timestamptz, can_manage boolean)
language plpgsql security definer set search_path='' as $$
declare actor_role text;
begin
 select r.role into actor_role from public.user_roles r join public.employees e on e.auth_user_id=r.user_id
 where r.user_id=p_actor and r.enabled and e.archived_at is null
 and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date);
 if actor_role is null or actor_role not in ('admin','super_admin') then raise exception 'Admin required' using errcode='42501'; end if;
 return query select e.id,
 case when e.archived_at is not null or (e.termination_date is not null and e.termination_date<=(now() at time zone 'Asia/Seoul')::date) then 'inactive'
 when e.auth_user_id is not null then case when r.enabled then 'active' else 'disabled' end
 when v.failed_attempts>=5 then 'locked'
 when v.expires_at<=now() then 'expired'
 when v.claim_until>now() then 'processing'
 when v.activated_at is null and v.code_kind='pin' then 'pin_issued'
 when v.activated_at is null and v.code_kind='legacy' then 'legacy'
 else 'unissued' end, v.expires_at,
 (e.auth_user_id is distinct from p_actor and e.intended_role<>'super_admin' and coalesce(r.role,'')<>'super_admin'
 and (actor_role='super_admin' or (e.intended_role<>'admin' and coalesce(r.role,'')<>'admin'))
 and e.archived_at is null and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date))
 from public.employees e left join hr_work.enrollment v on v.employee_id=e.id left join public.user_roles r on r.user_id=e.auth_user_id;
end $$;
revoke all on function public.hr_admin_enrollment_status(uuid) from public,anon,authenticated;
grant execute on function public.hr_admin_enrollment_status(uuid) to service_role;

create function public.hr_admin_issue_pin(p_actor uuid,p_employee_id uuid,p_employee_no text,p_hash text,p_reset boolean)
returns text language plpgsql security definer set search_path='' as $$
declare actor_role text; target public.employees%rowtype; v hr_work.enrollment%rowtype; target_role text; audit_event text;
begin
 select r.role into actor_role from public.user_roles r join public.employees e on e.auth_user_id=r.user_id
 where r.user_id=p_actor and r.enabled and e.archived_at is null
 and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date);
 if actor_role is null or actor_role not in ('admin','super_admin') then raise exception 'Admin required' using errcode='42501'; end if;
 if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_reset is null then return 'invalid'; end if;
 -- Same enrollment-before-employee lock order as completion.
 select * into v from hr_work.enrollment where employee_id=p_employee_id for update;
 select * into target from public.employees where id=p_employee_id and employee_no=p_employee_no for update;
 if not found then return 'not_found'; end if;
 if v.employee_id is null then select * into v from hr_work.enrollment where employee_id=p_employee_id for update; end if;
 select role into target_role from public.user_roles where user_id=target.auth_user_id;
 if target.archived_at is not null or (target.termination_date is not null and target.termination_date<=(now() at time zone 'Asia/Seoul')::date) then return 'inactive'; end if;
 if target.auth_user_id=p_actor or target.intended_role='super_admin' or target_role='super_admin'
 or (actor_role='admin' and (target.intended_role='admin' or target_role='admin')) then return 'protected'; end if;
 if v.claim_until>now() then return 'processing'; end if;
 if (target.auth_user_id is not null)<>p_reset then return 'state_changed'; end if;
 if v.issued_at>now()-interval '10 seconds' then return 'wait'; end if;
 audit_event:=case when p_reset then 'reset' when v.employee_id is not null then 'reissue' else 'issue' end;
 if p_reset then
   -- Retire the old identity immediately. Never re-enable an old JWT by reusing its user ID.
   update public.user_roles set enabled=false where user_id=target.auth_user_id;
   update public.employees set auth_user_id=null where id=target.id;
 end if;
 insert into hr_work.enrollment(employee_id,code_hash,code_kind,failed_attempts,expires_at,issued_at,issued_by,retired_auth_id)
 values(target.id,p_hash,'pin',0,now()+interval '24 hours',now(),p_actor,case when p_reset then target.auth_user_id else v.retired_auth_id end)
 on conflict(employee_id) do update set code_hash=excluded.code_hash,code_kind='pin',failed_attempts=0,
 expires_at=excluded.expires_at,issued_at=excluded.issued_at,issued_by=excluded.issued_by,retired_auth_id=excluded.retired_auth_id,
 claim_id=null,claim_until=null,activated_at=null,
 enrollment_id=case when p_reset then gen_random_uuid() else hr_work.enrollment.enrollment_id end;
 insert into hr_work.enrollment_audit(employee_id,actor_id,event) values(target.id,p_actor,audit_event);
 return 'issued';
end $$;
revoke all on function public.hr_admin_issue_pin(uuid,uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.hr_admin_issue_pin(uuid,uuid,text,text,boolean) to service_role;

create function public.hr_claim_pin_enrollment(p_employee_no text,p_hash text)
returns table(claim_id uuid,enrollment_id uuid,auth_id uuid,retired_auth_id uuid)
language plpgsql security definer set search_path='' as $$
declare v hr_work.enrollment%rowtype; c uuid:=gen_random_uuid(); existing uuid;
begin
 select a.* into v from hr_work.enrollment a join public.employees e on e.id=a.employee_id
 where e.employee_no=p_employee_no and e.auth_user_id is null and e.archived_at is null
 and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date)
 and a.code_kind='pin' and a.activated_at is null and a.expires_at>now() and a.failed_attempts<5
 and (a.claim_until is null or a.claim_until<now()) for update of a;
 if not found then return; end if;
 if p_hash is distinct from v.code_hash then
   update hr_work.enrollment set failed_attempts=failed_attempts+1 where employee_id=v.employee_id;
   return;
 end if;
 update hr_work.enrollment set claim_id=c,claim_until=now()+interval '5 minutes' where employee_id=v.employee_id;
 select id into existing from auth.users where email=p_employee_no||'@hr.daesung.invalid' and raw_app_meta_data->>'hr_enrollment'=v.enrollment_id::text;
 return query select c,v.enrollment_id,existing,v.retired_auth_id;
end $$;
revoke all on function public.hr_claim_pin_enrollment(text,text) from public,anon,authenticated;
grant execute on function public.hr_claim_pin_enrollment(text,text) to service_role;
-- Existing long codes remain valid only until reissued, for backward compatibility.
create or replace function public.hr_claim_enrollment(p_employee_no text,p_hash text)
returns table(claim_id uuid,enrollment_id uuid,auth_id uuid)
language plpgsql security definer set search_path='' as $$
declare c uuid:=gen_random_uuid(); enrollment uuid; emp uuid; existing uuid; alias text;
begin
 update hr_work.enrollment v set claim_id=c,claim_until=now()+interval '5 minutes'
 from public.employees e where v.employee_id=e.id and e.employee_no=p_employee_no
 and v.code_kind='legacy' and v.code_hash=p_hash and v.expires_at>now() and v.activated_at is null
 and (v.claim_until is null or v.claim_until<now()) and e.auth_user_id is null and e.archived_at is null
 and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date)
 returning v.enrollment_id,v.employee_id into enrollment,emp;
 if not found then return; end if;
 alias:=p_employee_no||'@hr.daesung.invalid';
 select id into existing from auth.users where email=alias and raw_app_meta_data->>'hr_enrollment'=enrollment::text;
 return query select c,enrollment,existing;
end $$;
revoke all on function public.hr_claim_enrollment(text,text) from public,anon,authenticated;
grant execute on function public.hr_claim_enrollment(text,text) to service_role;
