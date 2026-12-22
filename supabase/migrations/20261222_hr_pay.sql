create table hr_work.pay_statements (
 employee_id uuid not null references public.employees(id), pay_date date not null,
 earnings jsonb not null check(jsonb_typeof(earnings)='array'),
 deductions jsonb not null check(jsonb_typeof(deductions)='array'),
 net_pay numeric(14,0) not null, published_at timestamptz, primary key(employee_id,pay_date)
);
revoke all on hr_work.pay_statements from public,anon,authenticated;
create function public.hr_my_pay() returns table(pay_date date,earnings jsonb,deductions jsonb,net_pay numeric)
language sql stable security definer set search_path='' as $$
 select s.pay_date,s.earnings,s.deductions,s.net_pay from hr_work.pay_statements s
 where s.employee_id=hr_work.actor() and s.published_at<=now() order by s.pay_date desc
$$;
revoke all on function public.hr_my_pay() from public,anon;
grant execute on function public.hr_my_pay() to authenticated;
