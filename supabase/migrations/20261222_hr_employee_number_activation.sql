create table hr_work.enrollment (
 employee_id uuid primary key references public.employees(id),
 code_hash text not null check(code_hash ~ '^[0-9a-f]{64}$'),
 enrollment_id uuid not null default gen_random_uuid() unique,
 expires_at timestamptz not null default now()+interval '30 days',
 claim_id uuid, claim_until timestamptz, activated_at timestamptz
);
revoke all on hr_work.enrollment from public,anon,authenticated;
create function public.hr_claim_enrollment(p_employee_no text,p_hash text)
returns table(claim_id uuid,enrollment_id uuid,auth_id uuid)
language plpgsql security definer set search_path='' as $$
declare c uuid:=gen_random_uuid(); enrollment uuid; emp uuid; existing uuid; alias text;
begin
 update hr_work.enrollment v set claim_id=c,claim_until=now()+interval '5 minutes'
 from public.employees e where v.employee_id=e.id and e.employee_no=p_employee_no
 and v.code_hash=p_hash and v.expires_at>now() and v.activated_at is null
 and (v.claim_until is null or v.claim_until<now()) and e.auth_user_id is null
 and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date)
 returning v.enrollment_id,v.employee_id into enrollment,emp;
 if not found then return; end if;
 alias:=p_employee_no||'@hr.daesung.invalid';
 select id into existing from auth.users where email=alias and raw_app_meta_data->>'hr_enrollment'=enrollment::text;
 return query select c,enrollment,existing;
end $$;
create function public.hr_complete_enrollment(p_claim uuid,p_auth_user uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare v hr_work.enrollment%rowtype; e public.employees%rowtype;
begin
 select * into strict v from hr_work.enrollment where claim_id=p_claim and claim_until>now() and activated_at is null for update;
 select * into strict e from public.employees where id=v.employee_id for update;
 if e.auth_user_id is not null or (e.termination_date is not null and e.termination_date<=(now() at time zone 'Asia/Seoul')::date) or not exists(select from auth.users where id=p_auth_user and email=e.employee_no||'@hr.daesung.invalid' and email_confirmed_at is not null and raw_app_meta_data->>'hr_enrollment'=v.enrollment_id::text) then raise exception 'Enrollment confirmation failed'; end if;
 update public.employees set auth_user_id=p_auth_user where id=e.id;
 insert into public.user_roles(user_id,role,enabled) values(p_auth_user,e.intended_role,true);
 update hr_work.enrollment set activated_at=now(),claim_id=null,claim_until=null where employee_id=e.id;
 return true;
end $$;
create function public.hr_release_enrollment(p_claim uuid) returns void language sql security definer set search_path='' as $$
 update hr_work.enrollment set claim_id=null,claim_until=null where claim_id=p_claim and activated_at is null
$$;
revoke all on function public.hr_claim_enrollment(text,text),public.hr_complete_enrollment(uuid,uuid),public.hr_release_enrollment(uuid) from public,anon,authenticated;
grant execute on function public.hr_claim_enrollment(text,text),public.hr_complete_enrollment(uuid,uuid),public.hr_release_enrollment(uuid) to service_role;