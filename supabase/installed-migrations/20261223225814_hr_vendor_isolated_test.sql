-- Isolated vendor trial. Never reads or writes production employees, payroll, requests, or ERP outbox.
create schema hr_vendor_test;
create schema hr_vendor_test_api;
revoke all on schema hr_vendor_test,hr_vendor_test_api from public,anon,authenticated;
grant usage on schema hr_vendor_test_api to anon;
create table hr_vendor_test.accounts(
 employee_no text primary key check(employee_no='990001'),
 password_hash text not null,
 enabled boolean not null default true,
 expires_at timestamptz not null,
 failures integer not null default 0,
 locked_until timestamptz
);
create table hr_vendor_test.sessions(
 token_hash bytea primary key,
 employee_no text not null references hr_vendor_test.accounts(employee_no),
 expires_at timestamptz not null
);
create table hr_vendor_test.people(
 employee_no text primary key,
 name text not null,
 department text not null,
 opening numeric(5,2) not null check(opening>=0)
);
insert into hr_vendor_test.people values
 ('990001','마이크로모스 테스트 관리자','테스트 관리팀',25),
 ('990002','테스트 직원 A','테스트 생산팀',15),
 ('990003','테스트 직원 B','테스트 영업팀',10);
create table hr_vendor_test.codes(code text primary key,label text not null,fg_money text not null,leave_unit numeric(3,2) not null);
insert into hr_vendor_test.codes values
 ('02','연차휴가','1',1),('03','보건휴가','0',0),('06','산재병가','0',0),
 ('07','유급휴가','1',0),('08','무급휴가','0',0),('09','사외근무','1',0),
 ('13','교육/훈련','1',0),('14','휴직','0',0),('15','병가','0',0),
 ('17','반차휴가','1',0.5),('19','육아휴직','0',0),('20','출산유급','1',0),('22','반반차','1',0.25);
create table hr_vendor_test.requests(
 id uuid primary key default gen_random_uuid(), request_key uuid not null unique,
 employee_no text not null references hr_vendor_test.people(employee_no),
 code text not null references hr_vendor_test.codes(code), dates date[] not null check(cardinality(dates) between 1 and 31),
 reason text not null check(length(reason) between 1 and 500),
 days numeric(6,2) not null check(days>=0),
 status text not null default '진행' check(status in ('진행','승인','반려','취소')),
 submitted_at timestamptz not null default now(),
 decided_at timestamptz
);
create table hr_vendor_test.preview_rows(
 request_id uuid not null references hr_vendor_test.requests(id),
 work_date date not null, payload jsonb not null,
 primary key(request_id,work_date)
);
alter table hr_vendor_test.accounts enable row level security;
alter table hr_vendor_test.sessions enable row level security;
alter table hr_vendor_test.people enable row level security;
alter table hr_vendor_test.codes enable row level security;
alter table hr_vendor_test.requests enable row level security;
alter table hr_vendor_test.preview_rows enable row level security;
revoke all on all tables in schema hr_vendor_test from public,anon,authenticated;

create function hr_vendor_test_api.login(p_employee_no text,p_password text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a hr_vendor_test.accounts%rowtype; raw_token text; end_at timestamptz;
begin
 if p_employee_no is distinct from '990001' or p_password is null or octet_length(p_password)>72 then return jsonb_build_object('ok',false);end if;
 select * into a from hr_vendor_test.accounts where employee_no=p_employee_no for update;
 if not found or not a.enabled or a.expires_at<=now() or a.locked_until>now() then return jsonb_build_object('ok',false);end if;
 if extensions.crypt(p_password,a.password_hash) is distinct from a.password_hash then
   update hr_vendor_test.accounts set failures=case when locked_until<=now() then 1 else failures+1 end,
    locked_until=case when (case when locked_until<=now() then 1 else failures+1 end)>=5 then now()+interval '15 minutes' else null end
    where employee_no=a.employee_no;
   return jsonb_build_object('ok',false);
 end if;
 update hr_vendor_test.accounts set failures=0,locked_until=null where employee_no=a.employee_no;
 delete from hr_vendor_test.sessions where expires_at<=now();
 raw_token:=encode(extensions.gen_random_bytes(32),'hex');
 end_at:=least(now()+interval '8 hours',a.expires_at);
 insert into hr_vendor_test.sessions values(extensions.digest(raw_token,'sha256'),a.employee_no,end_at);
 return jsonb_build_object('ok',true,'token',raw_token,'expires_at',end_at,'account_expires_at',a.expires_at);
end $$;

create function hr_vendor_test_api.action(p_token text,p_action text,p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a hr_vendor_test.accounts%rowtype; p hr_vendor_test.people%rowtype; c hr_vendor_test.codes%rowtype;
 r hr_vendor_test.requests%rowtype; d1 date; d2 date; selected_dates date[]; needed numeric; used_or_reserved numeric;
 k uuid; target uuid; why text; today date:=(now() at time zone 'Asia/Seoul')::date;
begin
 if p_token is null or p_token !~ '^[0-9a-f]{64}$' or p_action not in ('status','submit','approve','reject','cancel','logout') then return jsonb_build_object('ok',false,'error','테스트 세션이 유효하지 않습니다.');end if;
 if pg_column_size(p_data)>8192 then return jsonb_build_object('ok',false,'error','입력값이 너무 큽니다.');end if;
 select ac.* into a from hr_vendor_test.sessions s join hr_vendor_test.accounts ac using(employee_no)
 where s.token_hash=extensions.digest(p_token,'sha256') and s.expires_at>now() and ac.enabled and ac.expires_at>now()
 for update of ac;
 if not found then return jsonb_build_object('ok',false,'error','테스트 세션이 만료되었습니다.');end if;
 if p_action='logout' then
  delete from hr_vendor_test.sessions where token_hash=extensions.digest(p_token,'sha256');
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
end $$;

revoke all on all functions in schema hr_vendor_test_api from public,anon,authenticated;
grant execute on function hr_vendor_test_api.login(text,text),hr_vendor_test_api.action(text,text,jsonb) to anon;
create function public.hr_vendor_login_v1(p_employee_no text,p_password text) returns jsonb language sql security invoker set search_path='' as $$ select hr_vendor_test_api.login(p_employee_no,p_password) $$;
create function public.hr_vendor_action_v1(p_token text,p_action text,p_data jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path='' as $$ select hr_vendor_test_api.action(p_token,p_action,p_data) $$;
revoke all on function public.hr_vendor_login_v1(text,text),public.hr_vendor_action_v1(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.hr_vendor_login_v1(text,text),public.hr_vendor_action_v1(text,text,jsonb) to anon;
