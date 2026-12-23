-- Synthetic database only. Never run on Supabase.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA hr_work;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT '00000000-0000-4000-a000-000000000010'::uuid $$;
CREATE FUNCTION hr_work.actor() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT auth.uid() $$;
CREATE TABLE public.employees(id uuid PRIMARY KEY, name text, employee_no text);
CREATE TABLE public.user_roles(user_id uuid, enabled bool, role text);
CREATE TABLE hr_work.requests(id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES public.employees, kind text, attendance_kind text, description text, status text, work_date date, work_dates date[], route uuid[], step integer, created_at timestamptz DEFAULT now());
CREATE TABLE hr_work.erp_outbox(request_id uuid PRIMARY KEY REFERENCES hr_work.requests,created_at timestamptz NOT NULL DEFAULT now(),delivered_at timestamptz,receipt text);
CREATE VIEW hr_work.pending_erp_attendance AS
 SELECT q.request_id,e.employee_no AS cd_emp,to_char(d.work_date,'YYYYMM') dt_yymm,to_char(d.work_date,'YYYYMMDD') dt_day,
 '02'::text cd_dilig,'0'::text fg_work,'0'::text fg_penal,'Y'::text input_cls,'4'::text week_cls,e.employee_no AS user_id,
 '20261223090000'::text use_date,'1'::text fg_money,d.description AS e_descr
 FROM hr_work.erp_outbox q JOIN hr_work.requests d ON q.request_id=d.id JOIN public.employees e ON e.id=d.owner_id
 WHERE q.delivered_at IS NULL AND d.status='승인' AND d.kind='근태';
INSERT INTO public.employees VALUES('00000000-0000-4000-a000-000000000010','test','000101');
INSERT INTO public.user_roles VALUES('00000000-0000-4000-a000-000000000010',true,'super_admin');
INSERT INTO hr_work.requests(id,owner_id,kind,attendance_kind,description,status,work_date)
 SELECT ('00000000-0000-4000-a000-00000000000'||i)::uuid,'00000000-0000-4000-a000-000000000010',CASE WHEN i=4 THEN '재직증명서' ELSE '근태' END,'연차휴가','synthetic',CASE WHEN i=3 THEN '진행' ELSE '승인' END,'2026-12-30' FROM generate_series(1,5) i;
INSERT INTO hr_work.erp_outbox(request_id,created_at)
 SELECT id,CASE WHEN id::text LIKE '%005' THEN '2026-01-01'::timestamptz ELSE '2026-12-23'::timestamptz END FROM hr_work.requests;
