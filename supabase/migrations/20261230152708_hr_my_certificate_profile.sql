-- Employee-owned reusable certificate defaults; independent from immutable
-- per-application details and from ERP/master personal data.
create table hr_work.certificate_profile (
 employee_id uuid primary key references public.employees(id) on delete cascade,
 birth_date date check(birth_date is null or birth_date>=date '1900-01-01'),
 address text check(address is null or length(btrim(address)) between 1 and 300),
 updated_at timestamptz not null default now(),
 check(birth_date is not null or address is not null)
);
alter table hr_work.certificate_profile enable row level security;
revoke all on hr_work.certificate_profile from public,anon,authenticated;

-- The only target is the authenticated active employee; never accept an ID.
create function public.hr_my_certificate_profile()
returns table(birth_date date,address text)
language sql stable security definer set search_path='' as $$
 select c.birth_date,c.address from hr_work.certificate_profile c
 where auth.uid() is not null and c.employee_id=hr_work.actor()
$$;

create function public.hr_save_my_certificate_profile(p_birth_date date,p_address text)
returns table(birth_date date,address text)
language plpgsql security definer set search_path='' as $$
declare me uuid:=hr_work.actor();
 clean_address text:=nullif(btrim(regexp_replace(coalesce(p_address,''),'[[:space:]]+',' ','g')),'');
 today date:=(now() at time zone 'Asia/Seoul')::date;
begin
 if auth.uid() is null or me is null then raise exception 'Certificate profile unavailable' using errcode='42501';end if;
 if (p_birth_date is not null and (p_birth_date<date '1900-01-01' or p_birth_date>today))
    or length(coalesce(clean_address,''))>300 then raise exception 'Invalid certificate profile' using errcode='22023';end if;
 if p_birth_date is null and clean_address is null then
   delete from hr_work.certificate_profile c where c.employee_id=me;
   return query select null::date,null::text;
   return;
 end if;
 insert into hr_work.certificate_profile(employee_id,birth_date,address)
 values(me,p_birth_date,clean_address)
 on conflict(employee_id) do update set birth_date=excluded.birth_date,address=excluded.address,updated_at=now();
 return query select c.birth_date,c.address from hr_work.certificate_profile c where c.employee_id=me;
end $$;
revoke all on function public.hr_my_certificate_profile(),public.hr_save_my_certificate_profile(date,text) from public,anon,authenticated;
grant execute on function public.hr_my_certificate_profile(),public.hr_save_my_certificate_profile(date,text) to authenticated;
