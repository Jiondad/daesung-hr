-- Isolated synthetic fixture only.
DO $$
DECLARE a uuid:='00000000-0000-4000-a000-000000000001'; b uuid:='00000000-0000-4000-a000-000000000002';
 auth_a text:='00000000-0000-4000-a000-000000000011'; auth_b text:='00000000-0000-4000-a000-000000000012'; auth_admin text:='00000000-0000-4000-a000-000000000013';
 m date:=date_trunc('month',now() AT TIME ZONE 'Asia/Seoul')::date;
 job record; attendance_id uuid; certificate_id uuid; payroll_id uuid; other_id uuid; k text:=repeat('A',392); payload jsonb;
 envelope jsonb:=jsonb_build_object('key',repeat('A',342)||'==','iv',repeat('A',16),'ciphertext',repeat('A',24));
 denied boolean;
BEGIN
 IF has_table_privilege('authenticated','hr_erp_read.jobs','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('hr_erp_reader','public.employees','SELECT,INSERT,UPDATE,DELETE')
 OR has_function_privilege('authenticated','hr_erp_read.claim()','EXECUTE')
 OR has_function_privilege('anon','public.hr_erp_read_start(text,uuid,date,uuid,text)','EXECUTE')
 OR has_function_privilege('hr_erp_reader','public.hr_erp_read_start(text,uuid,date,uuid,text)','EXECUTE')
 THEN RAISE EXCEPTION 'Privilege leak'; END IF;
 SET LOCAL ROLE authenticated; PERFORM set_config('request.jwt.claim.sub',auth_a,true);
 IF public.hr_erp_read_capabilities() IS DISTINCT FROM '{"attendance":false,"payroll":false,"certificate":false}'::jsonb THEN RAISE EXCEPTION 'Unsafe default'; END IF;
 denied:=false; BEGIN PERFORM public.hr_erp_read_start('attendance',a,m); EXCEPTION WHEN raise_exception THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Disabled start accepted'; END IF;
 RESET ROLE; UPDATE hr_erp_read.settings SET enabled=true;
 SET LOCAL ROLE authenticated;
 denied:=false; BEGIN PERFORM public.hr_erp_read_start('attendance',b,m); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Other attendance accepted'; END IF;
 denied:=false; BEGIN PERFORM public.hr_erp_read_start('payroll',b,m,NULL,k); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Other payroll accepted'; END IF;
 denied:=false; BEGIN PERFORM public.hr_erp_read_start('certificate',NULL,NULL,'00000000-0000-4000-a000-000000000022',k); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Draft certificate accepted'; END IF;
 denied:=false; BEGIN PERFORM public.hr_erp_read_start('certificate',NULL,NULL,'00000000-0000-4000-a000-000000000023',k); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Other certificate accepted'; END IF;
 attendance_id:=public.hr_erp_read_start('attendance',a,m);
 IF public.hr_erp_read_take(attendance_id)->>'state'<>'pending' THEN RAISE EXCEPTION 'Wrong queued state'; END IF;
 SET LOCAL ROLE hr_erp_reader;
 SELECT * INTO job FROM hr_erp_read.claim();
 IF job.id IS DISTINCT FROM attendance_id OR job.employee_no IS DISTINCT FROM '000001' THEN RAISE EXCEPTION 'Wrong attendance claim'; END IF;
 payload:=jsonb_build_array(jsonb_build_object('work_date',m,'clock_in','08:30','clock_out','17:30','late_minutes',30,'early_minutes',0,'out_minutes',0,'overtime_hours',1.5,'overnight_hours',0,'night_hours',0,'special_15_hours',0,'special_20_hours',0,'special_25_hours',0));
 IF hr_erp_read.finish(job.id,gen_random_uuid(),payload,'ready') THEN RAISE EXCEPTION 'Wrong token accepted'; END IF;
 denied:=false; BEGIN PERFORM hr_erp_read.finish(job.id,job.token,jsonb_set(payload,'{0,work_date}',to_jsonb((m+interval '1 month')::date)),'ready'); EXCEPTION WHEN raise_exception THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Wrong month accepted'; END IF;
 IF NOT hr_erp_read.finish(job.id,job.token,payload,'ready') THEN RAISE EXCEPTION 'Attendance finish failed'; END IF;
 RESET ROLE;
 IF (SELECT count(*) FROM hr_work.attendance_actuals WHERE employee_id=a AND work_date=m AND late_minutes=30 AND overtime_hours=1.5)<>1 THEN RAISE EXCEPTION 'Attendance snapshot missing'; END IF;
 SET LOCAL ROLE authenticated; PERFORM set_config('request.jwt.claim.sub',auth_b,true);
 denied:=false; BEGIN PERFORM public.hr_erp_read_take(attendance_id); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Other result accessible'; END IF;
 PERFORM set_config('request.jwt.claim.sub',auth_a,true);
 IF public.hr_erp_read_take(attendance_id)->>'state'<>'ready' OR public.hr_erp_read_take(attendance_id)->>'state'<>'consumed' THEN RAISE EXCEPTION 'One time result failed'; END IF;
 certificate_id:=public.hr_erp_read_start('certificate',NULL,NULL,'00000000-0000-4000-a000-000000000021',k);
 SET LOCAL ROLE hr_erp_reader;
 SELECT * INTO job FROM hr_erp_read.claim();
 IF job.id IS DISTINCT FROM certificate_id OR NOT job.include_address OR job.include_birth_date THEN RAISE EXCEPTION 'Certificate flags invalid'; END IF;
 denied:=false; BEGIN PERFORM hr_erp_read.finish(job.id,job.token,'{"name":"synthetic"}','ready'); EXCEPTION WHEN raise_exception THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Plaintext accepted'; END IF;
 IF NOT hr_erp_read.finish(job.id,job.token,envelope,'ready') THEN RAISE EXCEPTION 'Encrypted response failed'; END IF;
 SET LOCAL ROLE authenticated; PERFORM set_config('request.jwt.claim.sub',auth_a,true);
 IF public.hr_erp_read_take(certificate_id)->'envelope' IS DISTINCT FROM envelope THEN RAISE EXCEPTION 'Envelope missing'; END IF;
 RESET ROLE;
 IF EXISTS(SELECT 1 FROM hr_erp_read.jobs q WHERE q.id=certificate_id AND q.envelope IS NOT NULL) THEN RAISE EXCEPTION 'Ciphertext retained after use'; END IF;
 SET LOCAL ROLE authenticated; PERFORM set_config('request.jwt.claim.sub',auth_admin,true);
 other_id:=public.hr_erp_read_start('attendance',b,m);
 denied:=false; BEGIN PERFORM public.hr_erp_read_start('payroll',b,m,NULL,k); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Admin payroll accepted'; END IF;
 PERFORM set_config('request.jwt.claim.sub',auth_a,true);
 payroll_id:=public.hr_erp_read_start('payroll',NULL,m,NULL,k);
 RESET ROLE;
 UPDATE hr_erp_read.settings SET enabled=false WHERE kind='payroll';
 SET LOCAL ROLE authenticated;
 denied:=false; BEGIN PERFORM public.hr_erp_read_take(payroll_id); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Disabled response accepted'; END IF;
 RESET ROLE;
 UPDATE hr_erp_read.jobs SET expires_at=clock_timestamp()-interval '1 second' WHERE id=other_id;
 SET LOCAL ROLE authenticated; PERFORM set_config('request.jwt.claim.sub',auth_admin,true);
 IF public.hr_erp_read_take(other_id)->>'state'<>'expired' THEN RAISE EXCEPTION 'Expiry failed'; END IF;
 RESET ROLE;
END $$;
SELECT 'ERP_READ_PG_PASS' AS result;
