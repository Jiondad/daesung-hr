-- Payroll statement format and versioned, administrator-managed formula rates.
-- No employee data, sample amounts or rate values are seeded.
alter table hr_work.pay_statements
 add column statement_details jsonb not null default '{}'::jsonb
 check (jsonb_typeof(statement_details) = 'object');

create table public.hr_pay_rate_sets (
 id uuid primary key default gen_random_uuid(),
 effective_from date not null,
 created_at timestamptz not null default clock_timestamp(),
 created_by uuid not null default auth.uid(),
 overtime numeric(8,4) check (overtime >= 0 and overtime <= 1000),
 overnight numeric(8,4) check (overnight >= 0 and overnight <= 1000),
 night numeric(8,4) check (night >= 0 and night <= 1000),
 special_15 numeric(8,4) check (special_15 >= 0 and special_15 <= 1000),
 special_20 numeric(8,4) check (special_20 >= 0 and special_20 <= 1000),
 special_25 numeric(8,4) check (special_25 >= 0 and special_25 <= 1000),
 local_tax numeric(8,4) check (local_tax >= 0 and local_tax <= 100),
 health numeric(8,4) check (health >= 0 and health <= 100),
 long_care numeric(8,4) check (long_care >= 0 and long_care <= 100),
 pension numeric(8,4) check (pension >= 0 and pension <= 100),
 employment numeric(8,4) check (employment >= 0 and employment <= 100),
 check (overtime is not null or overnight is not null or night is not null or special_15 is not null or special_20 is not null or special_25 is not null or local_tax is not null or health is not null or long_care is not null or pension is not null or employment is not null)
);
create index hr_pay_rate_sets_effective_idx on public.hr_pay_rate_sets(effective_from desc,created_at desc,id desc);
alter table public.hr_pay_rate_sets enable row level security;
revoke all on public.hr_pay_rate_sets from public,anon,authenticated;
grant select (id,effective_from,created_at,overtime,overnight,night,special_15,special_20,special_25,local_tax,health,long_care,pension,employment) on public.hr_pay_rate_sets to authenticated;
grant insert (effective_from,overtime,overnight,night,special_15,special_20,special_25,local_tax,health,long_care,pension,employment) on public.hr_pay_rate_sets to authenticated;
create policy hr_pay_rate_read on public.hr_pay_rate_sets for select to authenticated
 using (exists (select 1 from public.user_roles r where r.user_id=(select auth.uid()) and r.enabled)
 and exists (select 1 from public.employees e where e.auth_user_id=(select auth.uid()) and e.archived_at is null and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date)));
create policy hr_pay_rate_admin_insert on public.hr_pay_rate_sets for insert to authenticated
 with check (created_by=(select auth.uid()) and exists (select 1 from public.user_roles r where r.user_id=(select auth.uid()) and r.enabled and r.role in ('admin','super_admin'))
 and exists (select 1 from public.employees e where e.auth_user_id=(select auth.uid()) and e.archived_at is null and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date)));

-- Retain prior hr_my_pay() contract. Rates are selected as of publication and pay date:
-- later revisions, even backdated ones, never change an already published statement.
create function public.hr_my_pay_a4()
returns table(pay_date date,earnings jsonb,deductions jsonb,net_pay numeric,statement_details jsonb,formula_rates jsonb)
language sql stable security definer set search_path to ''
as $$
 select s.pay_date,s.earnings,s.deductions,s.net_pay,s.statement_details,
   (select to_jsonb(r)-'created_by'-'id'-'created_at'
    from public.hr_pay_rate_sets r
    where r.effective_from<=s.pay_date and r.created_at<=s.published_at
    order by r.effective_from desc,r.created_at desc,r.id desc limit 1)
 from hr_work.pay_statements s
 where s.employee_id=hr_work.actor() and s.published_at<=now()
 order by s.pay_date desc
$$;
revoke all on function public.hr_my_pay_a4() from public,anon,authenticated;
grant execute on function public.hr_my_pay_a4() to authenticated;
comment on column hr_work.pay_statements.statement_details is
 'Optional payroll-period facts from ERP: pay_month (YYYY-MM), department_name, birth_date, opening_leave, used_leave, remaining_leave, work_days, work_hours, overtime_hours, overnight_hours, night_hours, special_15_hours, special_20_hours, special_25_hours, absence_unpaid_days, late_early_out, gross_pay, taxable_total, nontaxable_total, deduction_total. Do not populate current leave values for historical statements.';
