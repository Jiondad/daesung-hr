-- Certificate personal information is stored separately from request reasons and
-- never exposed through general document lists or notification payloads.
create table hr_work.certificate_details (
 request_id uuid primary key references hr_work.requests(id) on delete cascade,
 birth_date date not null check(birth_date>=date '1900-01-01'),
 address text not null check(length(btrim(address)) between 1 and 300),
 duties text check(duties is null or length(btrim(duties)) between 1 and 300),
 department_name text,
 position_name text,
 created_at timestamptz not null default now()
);
alter table hr_work.certificate_details enable row level security;
revoke all on hr_work.certificate_details from public,anon,authenticated;

-- Reuse existing request key, date and route validation; store certificate
-- data atomically. A retry must match the original fields and never overwrite them.
create function public.hr_submit_certificate(
 p_key uuid,p_kind text,p_date date,p_purpose text,p_birth_date date,p_address text,p_duties text default null
) returns uuid
language plpgsql security definer set search_path='' as $$
declare me uuid:=hr_work.actor(); doc_id uuid; old hr_work.certificate_details%rowtype;
 clean_address text:=btrim(regexp_replace(coalesce(p_address,''),'[[:space:]]+',' ','g'));
 clean_duties text:=nullif(btrim(regexp_replace(coalesce(p_duties,''),'[[:space:]]+',' ','g')),'');
 today date:=(now() at time zone 'Asia/Seoul')::date;
begin
 if auth.uid() is null or me is null or p_kind is null or p_kind not in ('재직증명서','경력증명서') or p_key is null
    or p_birth_date is null or p_birth_date<date '1900-01-01' or p_birth_date>today
    or length(clean_address) not between 1 and 300 or length(coalesce(clean_duties,''))>300 then
   raise exception 'Invalid certificate details' using errcode='22023';
 end if;
 doc_id:=public.hr_submit_range(p_key,p_kind,array[p_date],p_purpose,null);
 select * into old from hr_work.certificate_details where request_id=doc_id;
 if found then
   if (old.birth_date,old.address,old.duties) is distinct from (p_birth_date,clean_address,clean_duties) then
     raise exception 'Certificate request key conflict';
   end if;
   return doc_id;
 end if;
 -- Do not attach or change details of an already approved historical request.
 if not exists(select 1 from hr_work.requests where id=doc_id and owner_id=me and status='진행') then
   raise exception 'Certificate request already decided';
 end if;
 insert into hr_work.certificate_details(request_id,birth_date,address,duties,department_name,position_name)
 select doc_id,p_birth_date,clean_address,clean_duties,d.name,p.name
 from public.employees e left join public.departments d on d.id=e.department_id
 left join public.positions p on p.rank=e.position_rank where e.id=me;
 return doc_id;
end $$;

-- Only requester and the request's assigned approval route may see these details.
create function public.hr_certificate_application(p_id uuid)
returns table(birth_date date,address text,duties text,department_name text,position_name text)
language sql stable security definer set search_path='' as $$
 select c.birth_date,c.address,c.duties,c.department_name,c.position_name
 from hr_work.requests d join hr_work.certificate_details c on c.request_id=d.id
 where auth.uid() is not null and hr_work.actor() is not null and d.id=p_id
 and d.kind in ('재직증명서','경력증명서') and (d.owner_id=hr_work.actor() or hr_work.actor()=any(d.route))
$$;

-- Existing hr_certificate remains the sole approved-owner authorization gate.
-- Legacy approvals are printable, but their previously uncollected details remain null.
create function public.hr_certificate_v2(p_id uuid)
returns table(document_no uuid,kind text,employee_no text,name text,hire_date date,termination_date date,purpose text,approved_at timestamptz,birth_date date,address text,duties text,include_duties boolean,department_name text,position_name text)
language sql stable security definer set search_path='' as $$
 select v.document_no,v.kind,v.employee_no,v.name,v.hire_date,v.termination_date,v.purpose,v.approved_at,
 c.birth_date,c.address,c.duties,c.duties is not null,c.department_name,c.position_name
 from public.hr_certificate(p_id) v left join hr_work.certificate_details c on c.request_id=v.document_no
 where auth.uid() is not null and hr_work.actor() is not null
$$;
revoke all on function public.hr_submit_certificate(uuid,text,date,text,date,text,text),public.hr_certificate_application(uuid),public.hr_certificate_v2(uuid) from public,anon,authenticated;
grant execute on function public.hr_submit_certificate(uuid,text,date,text,date,text,text),public.hr_certificate_application(uuid),public.hr_certificate_v2(uuid) to authenticated;
