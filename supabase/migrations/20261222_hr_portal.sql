-- Verified employee/account pairing is performed by the trusted onboarding operator.
create or replace function public.link_hr_account(p_employee_no text, p_user uuid, p_verified_email text)
returns void language plpgsql security invoker set search_path='' as $$
declare e public.employees%rowtype;
begin
 select * into strict e from public.employees where employee_no=p_employee_no for update;
 if e.termination_date <= (now() at time zone 'Asia/Seoul')::date or (e.auth_user_id is not null and e.auth_user_id<>p_user) then
   raise exception 'Inactive employee or conflicting account';
 end if;
 if not exists(select 1 from auth.users where id=p_user and email_confirmed_at is not null and lower(email)=lower(trim(p_verified_email))) then
   raise exception 'Confirmed account required';
 end if;
 update public.employees set auth_user_id=p_user where id=e.id and auth_user_id is null;
 insert into public.user_roles(user_id,role,enabled) values(p_user,e.intended_role,true) on conflict(user_id) do nothing;
 if not exists(select 1 from public.user_roles where user_id=p_user and role=e.intended_role and enabled) then raise exception 'Existing role conflict'; end if;
end $$;
revoke all on function public.link_hr_account(text,uuid,text) from public,anon,authenticated;
-- Administrator-only aggregate avoids truncating the history to one API page.
create or replace function public.hr_leave_ledger()
returns table(employee_no text, name text, hire_date date, as_of date, opening numeric, movement numeric, balance numeric)
language sql stable security invoker set search_path='' as $$
 select e.employee_no,e.name,e.hire_date,b.as_of,b.days,
 case when b.as_of is not null then coalesce(m.delta,0) end,b.days+coalesce(m.delta,0)
 from public.employees e
 left join lateral(select lb.as_of,lb.days from public.leave_opening_balances lb
   where lb.employee_id=e.id and lb.as_of<=(now() at time zone 'Asia/Seoul')::date order by lb.as_of desc limit 1)b on true
 left join lateral(select sum(le.days) delta from public.leave_events le where le.employee_id=e.id
   and le.effective_date>b.as_of and le.effective_date<=(now() at time zone 'Asia/Seoul')::date)m on true
 where exists(select 1 from public.user_roles r where r.user_id=auth.uid() and r.enabled and r.role in ('admin','super_admin'))
 order by e.position_rank,e.promotion_date,e.original_hire_date,e.employee_no
$$;
revoke all on function public.hr_leave_ledger() from public,anon;
grant execute on function public.hr_leave_ledger() to authenticated;
