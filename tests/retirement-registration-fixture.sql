-- Synthetic isolated PostgreSQL fixture (not production).
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA hr_work;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
GRANT USAGE ON SCHEMA auth TO authenticated,anon;
CREATE TABLE public.employees(id uuid PRIMARY KEY, employee_no text,name text,hire_date date,termination_date date,auth_user_id uuid,intended_role text,archived_at timestamptz,leave_management_applies boolean,position_rank int,promotion_date date,original_hire_date date);
CREATE TABLE public.user_roles(user_id uuid, enabled boolean, role text);
CREATE TABLE public.leave_opening_balances(employee_id uuid,as_of date,days numeric,annual_year int);
CREATE TABLE public.leave_events(employee_id uuid,effective_date date,days numeric,event_type text);
CREATE TABLE hr_work.requests(id uuid,owner_id uuid,status text,route uuid[],kind text,work_date date,work_dates date[]);
CREATE TABLE hr_work.routes(employee uuid,approvers uuid[],reference_ids uuid[]);
GRANT SELECT ON public.employees,public.user_roles,public.leave_opening_balances,public.leave_events TO authenticated;
GRANT INSERT(termination_date,leave_management_applies),UPDATE(termination_date,leave_management_applies) ON public.employees TO authenticated;
INSERT INTO public.employees(id,employee_no,name,hire_date,termination_date,auth_user_id,intended_role,leave_management_applies)
VALUES
 ('00000000-0000-4000-a000-000000000001','000001','Synthetic admin','2020-01-01',NULL,'00000000-0000-4000-a000-000000000011','admin',true),
 ('00000000-0000-4000-a000-000000000002','000002','Synthetic employee','2020-01-01',NULL,'00000000-0000-4000-a000-000000000012','employee',true),
 ('00000000-0000-4000-a000-000000000003','000003','Synthetic admin B','2020-01-01',NULL,'00000000-0000-4000-a000-000000000013','admin',true),
 ('00000000-0000-4000-a000-000000000004','000004','Synthetic prior retirement','2020-01-01','2026-02-01',NULL,'employee',true),
 ('00000000-0000-4000-a000-000000000005','000005','Synthetic same-day employment','2026-03-01',NULL,NULL,'employee',true);
INSERT INTO public.user_roles SELECT auth_user_id,true,intended_role FROM public.employees WHERE auth_user_id IS NOT NULL;
INSERT INTO public.leave_opening_balances VALUES ('00000000-0000-4000-a000-000000000002','2026-01-01',20,NULL);
INSERT INTO public.leave_events VALUES ('00000000-0000-4000-a000-000000000002','2026-02-01',-3,'use'),('00000000-0000-4000-a000-000000000002','2026-03-01',-1,'use'),('00000000-0000-4000-a000-000000000002','2026-04-01',-2,'use');
CREATE FUNCTION public.hr_annual_leave_ledger(p_year integer)
RETURNS TABLE(employee_no text,name text,hire_date date,as_of date,opening numeric,used numeric,balance numeric) LANGUAGE sql AS $$ SELECT NULL::text,NULL::text,NULL::date,NULL::date,NULL::numeric,NULL::numeric,NULL::numeric WHERE false $$;
REVOKE ALL ON FUNCTION public.hr_annual_leave_ledger(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.hr_annual_leave_ledger(integer) TO authenticated;
