-- Isolated synthetic fixture only. No original employee data.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA hr_work;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE public.employees(id uuid PRIMARY KEY, name text, employee_no text, auth_user_id uuid, archived_at timestamptz, termination_date date);
CREATE TABLE public.user_roles(user_id uuid, enabled bool, role text);
CREATE FUNCTION hr_work.actor() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT e.id FROM public.employees e JOIN public.user_roles r ON r.user_id=e.auth_user_id WHERE r.enabled AND e.auth_user_id=auth.uid()
$$;
CREATE TABLE hr_work.requests(id uuid PRIMARY KEY, owner_id uuid NOT NULL, kind text, description text, status text, route uuid[]);
CREATE TABLE hr_work.decisions(request_id uuid, step integer);
CREATE TABLE hr_work.erp_outbox(request_id uuid);
CREATE TABLE hr_work.attendance_actuals(employee_id uuid, work_date date, clock_in time, clock_out time, late_minutes int, early_minutes int, out_minutes int,
 overtime_hours numeric, overnight_hours numeric, night_hours numeric, special_15_hours numeric, special_20_hours numeric, special_25_hours numeric,
 PRIMARY KEY(employee_id,work_date));
INSERT INTO public.employees(id,name,employee_no,auth_user_id) VALUES
 ('00000000-0000-4000-a000-000000000001','Synthetic A','000001','00000000-0000-4000-a000-000000000011'),
 ('00000000-0000-4000-a000-000000000002','Synthetic B','000002','00000000-0000-4000-a000-000000000012'),
 ('00000000-0000-4000-a000-000000000003','Synthetic Admin','000003','00000000-0000-4000-a000-000000000013');
INSERT INTO public.user_roles SELECT auth_user_id,true,CASE WHEN employee_no='000003' THEN 'admin' ELSE 'employee' END FROM public.employees;
INSERT INTO hr_work.requests VALUES
 ('00000000-0000-4000-a000-000000000021','00000000-0000-4000-a000-000000000001','재직증명서',E'주소 기재: 예\n생년월일 기재: 아니오\n용도: 시험','승인',ARRAY['00000000-0000-4000-a000-000000000003'::uuid]),
 ('00000000-0000-4000-a000-000000000022','00000000-0000-4000-a000-000000000001','경력증명서','synthetic','진행',ARRAY['00000000-0000-4000-a000-000000000003'::uuid]),
 ('00000000-0000-4000-a000-000000000023','00000000-0000-4000-a000-000000000002','경력증명서','synthetic','승인',ARRAY['00000000-0000-4000-a000-000000000003'::uuid]);
INSERT INTO hr_work.decisions VALUES ('00000000-0000-4000-a000-000000000021',1),('00000000-0000-4000-a000-000000000023',1);
