BEGIN;
-- Only fabricated vendor data; no access to production tables.
INSERT INTO hr_vendor_test.people(employee_no,name,department,opening) VALUES
('990004','테스트 사원 04','관리팀',17),
('990005','테스트 사원 05','관리팀',17.5),
('990006','테스트 사원 06','관리팀',18),
('990007','테스트 사원 07','관리팀',18.5),
('990008','테스트 사원 08','관리팀',19),
('990009','테스트 사원 09','관리팀',19.5),
('990010','테스트 사원 10','관리팀',20),
('990011','테스트 사원 11','영업팀',15),
('990012','테스트 사원 12','영업팀',15.5),
('990013','테스트 사원 13','영업팀',16),
('990014','테스트 사원 14','영업팀',16.5),
('990015','테스트 사원 15','영업팀',17),
('990016','테스트 사원 16','영업팀',17.5),
('990017','테스트 사원 17','영업팀',18),
('990018','테스트 사원 18','영업팀',18.5),
('990019','테스트 사원 19','생산팀',19),
('990020','테스트 사원 20','생산팀',19.5),
('990021','테스트 사원 21','생산팀',20),
('990022','테스트 사원 22','생산팀',15),
('990023','테스트 사원 23','생산팀',15.5),
('990024','테스트 사원 24','생산팀',16),
('990025','테스트 사원 25','생산팀',16.5),
('990026','테스트 사원 26','생산팀',17),
('990027','테스트 사원 27','생산팀',17.5),
('990028','테스트 사원 28','생산팀',18),
('990029','테스트 사원 29','생산팀',18.5),
('990030','테스트 사원 30','생산팀',19),
('990031','테스트 사원 31','생산팀',19.5),
('990032','테스트 사원 32','생산팀',20),
('990033','테스트 사원 33','생산팀',15),
('990034','테스트 사원 34','생산팀',15.5),
('990035','테스트 사원 35','생산팀',16),
('990036','테스트 사원 36','생산팀',16.5),
('990037','테스트 사원 37','생산팀',17),
('990038','테스트 사원 38','생산팀',17.5),
('990039','테스트 사원 39','생산팀',18),
('990040','테스트 사원 40','생산팀',18.5),
('990041','테스트 사원 41','생산팀',19),
('990042','테스트 사원 42','생산팀',19.5),
('990043','테스트 사원 43','생산팀',20),
('990044','테스트 사원 44','생산팀',15),
('990045','테스트 사원 45','생산팀',15.5),
('990046','테스트 사원 46','생산팀',16),
('990047','테스트 사원 47','생산팀',16.5),
('990048','테스트 사원 48','생산팀',17),
('990049','테스트 사원 49','생산팀',17.5),
('990050','테스트 사원 50','생산팀',18),
('990051','테스트 사원 51','임원',18.5),
('990052','테스트 사원 52','임원',19),
('990053','테스트 사원 53','임원',19.5),
('990054','테스트 사원 54','임원',0),
('990055','테스트 사원 55','생산팀',15)
ON CONFLICT(employee_no) DO NOTHING;
CREATE OR REPLACE FUNCTION hr_vendor_test_api.action(p_token text, p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a hr_vendor_test.accounts%rowtype; p hr_vendor_test.people%rowtype; c hr_vendor_test.codes%rowtype;
 r hr_vendor_test.requests%rowtype; d1 date; d2 date; selected_dates date[]; needed numeric; used_or_reserved numeric;
 k uuid; target uuid; why text; today date:=(now() at time zone 'Asia/Seoul')::date;
begin
 if p_token is null or p_token !~ '^[0-9a-f]{64}$' or p_action not in ('status','submit','approve','reject','cancel','logout','opening') then return jsonb_build_object('ok',false,'error','테스트 세션이 유효하지 않습니다.');end if;
 if pg_column_size(p_data)>8192 then return jsonb_build_object('ok',false,'error','입력값이 너무 큽니다.');end if;
 select ac.* into a from hr_vendor_test.sessions s join hr_vendor_test.accounts ac using(employee_no)
 where s.token_hash=extensions.digest(p_token,'sha256') and s.expires_at>now() and ac.enabled and ac.expires_at>now()
 for update of ac;
 if not found then return jsonb_build_object('ok',false,'error','테스트 세션이 만료되었습니다.');end if;
 if p_action='logout' then
  delete from hr_vendor_test.sessions where token_hash=extensions.digest(p_token,'sha256');
  return jsonb_build_object('ok',true);
 elsif p_action='opening' then
  select * into p from hr_vendor_test.people where employee_no=p_data->>'employee_no' for update;
  if not found then raise exception '테스트 직원 선택 오류'; end if;
  needed:=(p_data->>'opening')::numeric;
  if needed is null or needed<0 or needed>100 or scale(needed)>2 then raise exception '기초연차 값 확인';end if;
  if (p_data->>'expected')::numeric is distinct from p.opening then raise exception '기초연차가 변경되었습니다. 새로고침하세요.';end if;
  select coalesce(sum(q.days),0) into used_or_reserved from hr_vendor_test.requests q where q.employee_no=p.employee_no and q.status in ('진행','승인');
  if needed<used_or_reserved then raise exception '사용 및 결재 중 연차보다 작을 수 없습니다.';end if;
  update hr_vendor_test.people set opening=needed where employee_no=p.employee_no;
  return jsonb_build_object('ok',true);
 elsif p_action='submit' then
  select * into p from hr_vendor_test.people where employee_no=p_data->>'employee_no';
  if not found then raise exception '테스트 직원 선택 오류';end if;
  select * into c from hr_vendor_test.codes where code=p_data->>'code';
  if not found then raise exception '근태코드 선택 오류';end if;
  why:=trim(p_data->>'reason');
  if why is null or length(why) not between 1 and 500 then raise exception '사유를 입력해 주세요.';end if;
  d1:=(p_data->>'from')::date;d2:=(p_data->>'to')::date;k:=(p_data->>'request_key')::uuid;
  if d1 is null or d2 is null or k is null or d2<d1 or d2-d1>30 or d1<today-365 or d2>today+365 then raise exception '신청기간은 31일 이내로 입력해 주세요.';end if;
  select array_agg(g::date order by g) into selected_dates from generate_series(d1::timestamp,d2::timestamp,interval '1 day') g
   where extract(isodow from g)<=5 and to_char(g,'MMDD') not in ('0101','1225');
  if p_data ? 'dates' then
   if jsonb_typeof(p_data->'dates')<>'array' or jsonb_array_length(p_data->'dates')<1 or jsonb_array_length(p_data->'dates')>31 then raise exception '신청일 선택 오류'; end if;
   if exists(select 1 from jsonb_array_elements_text(p_data->'dates') v where not (v::date=any(coalesce(selected_dates,'{}'::date[])))) then raise exception '휴무일 또는 기간 외 날짜';end if;
   select array_agg(distinct v::date order by v::date) into selected_dates from jsonb_array_elements_text(p_data->'dates') v;
  end if;
  if selected_dates is null then raise exception '신청 가능한 근무일이 없습니다.';end if;
  needed:=cardinality(selected_dates)*c.leave_unit;
  select * into r from hr_vendor_test.requests where request_key=k;
  if found then
   if r.employee_no<>p.employee_no or r.code<>c.code or r.dates<>selected_dates or r.reason<>why then raise exception '신청번호가 충돌했습니다.';end if;
   return jsonb_build_object('ok',true,'id',r.id);
  end if;
  if exists(select 1 from hr_vendor_test.requests q where q.employee_no=p.employee_no and q.status in ('진행','승인') and q.dates&&selected_dates) then raise exception '동일 사번과 일자의 근태가 이미 존재합니다.';end if;
  select coalesce(sum(q.days),0) into used_or_reserved from hr_vendor_test.requests q where q.employee_no=p.employee_no and q.status in ('진행','승인');
  if needed>p.opening-used_or_reserved then raise exception '신청가능 연차가 부족합니다.';end if;
  insert into hr_vendor_test.requests(request_key,employee_no,code,dates,reason,days) values(k,p.employee_no,c.code,selected_dates,why,needed) returning * into r;
  return jsonb_build_object('ok',true,'id',r.id);
 elsif p_action in ('approve','reject','cancel') then
  target:=(p_data->>'id')::uuid;
  select * into r from hr_vendor_test.requests where id=target for update;
  if not found then raise exception '테스트 문서를 찾을 수 없습니다.';end if;
  if p_action='approve' then
   if r.status='승인' then return jsonb_build_object('ok',true);end if;
   if r.status<>'진행' then raise exception '진행 문서만 결재할 수 있습니다.';end if;
   select * into c from hr_vendor_test.codes where code=r.code;
   insert into hr_vendor_test.preview_rows(request_id,work_date,payload)
   select r.id,d,jsonb_build_object('DT_YYMM',to_char(d,'YYYYMM'),'DT_DAY',to_char(d,'YYYYMMDD'),'CD_EMP',r.employee_no,'CD_DILIG',r.code,
   'FG_WORK','0','FG_PENAL','0','FG_MONEY',c.fg_money,'E_DESCR',r.reason,'USER_ID',r.employee_no,'USE_DATE',to_char(r.submitted_at at time zone 'Asia/Seoul','YYYYMMDDHH24MISS'),
   'WEEK_CLS',(extract(dow from d)::int+1)::text,'INPUT_CLS','Y')
   from unnest(r.dates) d;
   update hr_vendor_test.requests set status='승인',decided_at=now() where id=r.id;
  elsif p_action='reject' then
   if r.status<>'진행' then raise exception '진행 문서만 반려할 수 있습니다.';end if;
   update hr_vendor_test.requests set status='반려',decided_at=now() where id=r.id;
  else
   if r.status not in ('진행','승인') then raise exception '진행 또는 승인 문서만 취소할 수 있습니다.';end if;
   update hr_vendor_test.requests set status='취소',decided_at=now() where id=r.id;
  end if;
  return jsonb_build_object('ok',true);
 end if;
 return jsonb_build_object('ok',true,'account_expires_at',a.expires_at,
   'people',(select jsonb_agg(to_jsonb(x) order by x.employee_no) from (
    select pp.*,coalesce((select sum(q.days) from hr_vendor_test.requests q where q.employee_no=pp.employee_no and q.status='승인'),0) as used,
      coalesce((select sum(q.days) from hr_vendor_test.requests q where q.employee_no=pp.employee_no and q.status='진행'),0) as reserved
    from hr_vendor_test.people pp) x),
   'codes',(select jsonb_agg(to_jsonb(cc) order by cc.code) from hr_vendor_test.codes cc),
   'requests',coalesce((select jsonb_agg(to_jsonb(q) order by q.submitted_at desc) from (select * from hr_vendor_test.requests order by submitted_at desc limit 200) q),'[]'::jsonb),
   'preview',coalesce((select jsonb_agg(jsonb_build_object('request_id',pr.request_id,'payload',pr.payload) order by pr.work_date) from hr_vendor_test.preview_rows pr join hr_vendor_test.requests q on q.id=pr.request_id where q.status='승인'),'[]'::jsonb));
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then return jsonb_build_object('ok',false,'error','입력값을 확인해 주세요.');
when raise_exception then return jsonb_build_object('ok',false,'error',SQLERRM);
end $function$
;
COMMIT;

