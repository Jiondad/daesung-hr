-- Trusted HR staff configure ordered approvers for each employee. A missing route blocks submission.
create schema if not exists hr_work;
revoke all on schema hr_work from public, anon, authenticated;
create table hr_work.routes (
 employee uuid primary key references public.employees(id),
 approvers uuid[] not null check(cardinality(approvers) between 1 and 4)
);
create table hr_work.requests (
 id uuid primary key default gen_random_uuid(),
 request_key uuid not null, owner_id uuid not null references public.employees(id),
 kind text not null check(kind in ('재직증명서','경력증명서','근태')),
 description text not null, work_date date not null, route uuid[] not null,
 step integer not null default 1, status text not null default '진행',
 created_at timestamptz not null default now(), unique(owner_id,request_key)
);
create table hr_work.decisions (
 request_id uuid references hr_work.requests, step integer, actor uuid not null,
 decision text not null, decided_at timestamptz not null default now(),primary key(request_id,step)
);
create table hr_work.erp_outbox (
 request_id uuid primary key references hr_work.requests, created_at timestamptz not null default now(),
 delivered_at timestamptz, receipt text
);
create function hr_work.actor() returns uuid language sql stable set search_path='' as $$
 select e.id from public.employees e join public.user_roles r on r.user_id=e.auth_user_id
 where r.user_id=auth.uid() and r.enabled and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date)
$$;
create function public.hr_submit(p_key uuid,p_kind text,p_date date,p_description text)
returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid:=hr_work.actor(); route_ids uuid[]; result hr_work.requests%rowtype;
begin
 if me is null or p_kind not in ('재직증명서','경력증명서','근태') or p_date is null or p_description is null or length(trim(p_description)) not between 1 and 500 then raise exception 'Invalid request'; end if;
 select approvers into strict route_ids from hr_work.routes where employee=me;
 if me=any(route_ids) or (select count(distinct e.id) from public.employees e join public.user_roles r on e.auth_user_id=r.user_id and r.enabled where e.id=any(route_ids) and (e.termination_date is null or e.termination_date>(now() at time zone 'Asia/Seoul')::date))<>cardinality(route_ids) then raise exception 'Invalid approval route'; end if;
 insert into hr_work.requests(request_key,owner_id,kind,description,work_date,route) values(p_key,me,p_kind,trim(p_description),p_date,route_ids) on conflict(owner_id,request_key) do nothing;
 select * into strict result from hr_work.requests where owner_id=me and request_key=p_key;
 if (result.kind,result.description,result.work_date) is distinct from (p_kind,trim(p_description),p_date) then raise exception 'Request key conflict'; end if;
 return result.id;
end $$;
create function public.hr_decide(p_id uuid,p_approve boolean) returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=hr_work.actor(); doc hr_work.requests%rowtype; next_status text;
begin
 select * into strict doc from hr_work.requests where id=p_id for update;
 if me is null or p_approve is null or doc.status<>'진행' or doc.route[doc.step] is distinct from me then raise exception 'Decision unavailable'; end if;
 next_status:=case when not p_approve then '반려' when doc.step=cardinality(doc.route) then '승인' else '진행' end;
 insert into hr_work.decisions values(p_id,doc.step,me,case when p_approve then '승인' else '반려' end,now());
 update hr_work.requests set status=next_status,step=step+case when next_status='진행' then 1 else 0 end where id=p_id;
 if next_status='승인' and doc.kind='근태' then insert into hr_work.erp_outbox(request_id) values(p_id); end if;
end $$;
create function public.hr_documents() returns table(id uuid,kind text,work_date date,description text,status text,can_decide boolean,can_print boolean)
language sql stable security definer set search_path='' as $$
 select d.id,d.kind,d.work_date,d.description,d.status,d.status='진행' and a.me=d.route[d.step],
 a.me=d.owner_id and d.kind in ('재직증명서','경력증명서') and d.status='승인'
 from hr_work.requests d cross join (select hr_work.actor() me)a
 where d.owner_id=a.me or a.me=any(d.route) order by d.created_at desc
$$;
create function public.hr_certificate(p_id uuid) returns table(document_no uuid,kind text,employee_no text,name text,hire_date date,termination_date date,purpose text,approved_at timestamptz)
language sql stable security definer set search_path='' as $$
 select d.id,d.kind,e.employee_no,e.name,e.hire_date,e.termination_date,d.description,h.decided_at
 from hr_work.requests d join public.employees e on e.id=d.owner_id join hr_work.decisions h on h.request_id=d.id and h.step=cardinality(d.route)
 where d.id=p_id and d.owner_id=hr_work.actor() and d.status='승인' and d.kind in ('재직증명서','경력증명서')
$$;
revoke all on all tables in schema hr_work from public,anon,authenticated;
revoke all on function public.hr_submit(uuid,text,date,text),public.hr_decide(uuid,boolean),public.hr_documents(),public.hr_certificate(uuid) from public,anon;
grant execute on function public.hr_submit(uuid,text,date,text),public.hr_decide(uuid,boolean),public.hr_documents(),public.hr_certificate(uuid) to authenticated;
