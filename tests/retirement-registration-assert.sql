DO $$
DECLARE target uuid:='00000000-0000-4000-a000-000000000002';
 admin_id uuid:='00000000-0000-4000-a000-000000000001';
 admin_b uuid:='00000000-0000-4000-a000-000000000003';
 admin_auth text:='00000000-0000-4000-a000-000000000011';
 target_auth text:='00000000-0000-4000-a000-000000000012';
 cut date:='2026-03-01'; today date:=(now() AT TIME ZONE 'Asia/Seoul')::date;
 s record; denied boolean;
BEGIN
 IF (SELECT leave_management_applies FROM public.employees WHERE employee_no='000004') THEN RAISE EXCEPTION 'Existing retired employee still eligible';END IF;
 IF has_schema_privilege('authenticated','hr_work','USAGE')
 OR has_column_privilege('authenticated','public.employees','termination_date','UPDATE')
 OR has_column_privilege('authenticated','public.employees','termination_date','INSERT')
 OR has_function_privilege('anon','public.hr_register_retirement(uuid,date,date)','EXECUTE')
 OR has_function_privilege('anon','public.hr_retirement_settlement_summary(text)','EXECUTE') THEN RAISE EXCEPTION 'Privilege leak';END IF;
 SET LOCAL ROLE authenticated;PERFORM set_config('request.jwt.claim.sub',target_auth,true);
 denied:=false;BEGIN PERFORM public.hr_register_retirement(target,cut,NULL); EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'Non-admin authorized';END IF;
 IF EXISTS(SELECT 1 FROM public.hr_retirement_settlement_summary(NULL)) THEN RAISE EXCEPTION 'Non-admin settlement disclosed';END IF;
 PERFORM set_config('request.jwt.claim.sub',admin_auth,true);
 IF public.hr_register_retirement(admin_id,cut,NULL)<>'protected' OR public.hr_register_retirement(admin_b,cut,NULL)<>'protected' THEN RAISE EXCEPTION 'Protected manager';END IF;
 IF public.hr_register_retirement(target,today+1,NULL)<>'invalid_date' THEN RAISE EXCEPTION 'Future retirement accepted';END IF;
 IF public.hr_register_retirement(target,'2019-12-31',NULL)<>'invalid_date' THEN RAISE EXCEPTION 'Invalid date accepted';END IF;
 RESET ROLE;
 INSERT INTO hr_work.requests VALUES(gen_random_uuid(),target,'진행',ARRAY[admin_id],'근태','2026-02-01',ARRAY['2026-02-01'::date]);
 SET LOCAL ROLE authenticated;
 IF public.hr_register_retirement(target,cut,NULL)<>'pending_documents' THEN RAISE EXCEPTION 'Pending request not protected';END IF;
 RESET ROLE;DELETE FROM hr_work.requests;
 INSERT INTO hr_work.routes VALUES(admin_b,ARRAY[target],ARRAY[]::uuid[]);
 SET LOCAL ROLE authenticated;
 IF public.hr_register_retirement(target,cut,NULL)<>'approval_route' THEN RAISE EXCEPTION 'Route not protected';END IF;
 RESET ROLE;DELETE FROM hr_work.routes;
 INSERT INTO hr_work.requests VALUES(gen_random_uuid(),target,'승인',ARRAY[admin_id],'근태','2026-03-02',ARRAY['2026-03-02'::date]);
 SET LOCAL ROLE authenticated;
 IF public.hr_register_retirement(target,cut,NULL)<>'approved_after_retirement' THEN RAISE EXCEPTION 'Future approved work not protected';END IF;
 RESET ROLE;DELETE FROM hr_work.requests;
 INSERT INTO hr_work.requests VALUES(gen_random_uuid(),target,'승인',ARRAY[admin_id],'근태',cut,ARRAY[cut]);
 SET LOCAL ROLE authenticated;
 IF public.hr_register_retirement('00000000-0000-4000-a000-000000000005',cut,NULL)<>'registered' THEN RAISE EXCEPTION 'Same day hire and retirement rejected'; END IF;
 IF public.hr_register_retirement(target,cut,NULL)<>'registered' THEN RAISE EXCEPTION 'Registration failed';END IF;
 IF EXISTS(SELECT 1 FROM public.hr_annual_leave_ledger(2026) WHERE employee_no='000002') THEN RAISE EXCEPTION 'Retirement in active ledger';END IF;
 SELECT * INTO s FROM public.hr_retirement_settlement_summary('000002');
 IF s.termination_date IS DISTINCT FROM cut OR s.last_work_date IS DISTINCT FROM cut OR s.balance_as_of IS DISTINCT FROM cut OR s.balance IS DISTINCT FROM 16::numeric THEN RAISE EXCEPTION 'Settlement cutoff or balance incorrect';END IF;
 IF public.hr_register_retirement(target,cut+1,NULL)<>'state_changed' THEN RAISE EXCEPTION 'Stale date accepted';END IF;
 IF public.hr_register_retirement(target,cut+1,cut)<>'registered' THEN RAISE EXCEPTION 'Correction failed';END IF;
 UPDATE public.employees SET leave_management_applies=true WHERE id=target;
 RESET ROLE;
 IF (SELECT leave_management_applies FROM public.employees WHERE id=target) OR (SELECT enabled FROM public.user_roles WHERE user_id=target_auth::uuid) THEN RAISE EXCEPTION 'Eligibility or account was not disabled';END IF;
 IF (SELECT count(*) FROM public.leave_events WHERE employee_id=target)<>3 OR (SELECT count(*) FROM public.leave_opening_balances WHERE employee_id=target)<>1 THEN RAISE EXCEPTION 'History changed';END IF;
 IF (SELECT count(*) FROM hr_work.requests WHERE owner_id=target AND status='승인' AND work_date=cut)<>1 THEN RAISE EXCEPTION 'Last day approved request not preserved'; END IF;
END $$;
SELECT 'RETIREMENT_REGISTRATION_PG_PASS';
