create table hr_work.cancellations(request_id uuid primary key references hr_work.requests(id), actor_id uuid not null references public.employees(id), reason text not null, cancelled_at timestamptz not null default now());
alter table hr_work.cancellations enable row level security;
revoke all on hr_work.cancellations from public,anon,authenticated;
CREATE OR REPLACE FUNCTION hr_work.post_approved_leave()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare opening public.leave_opening_balances%rowtype; qty numeric; available numeric; selected_day date; days date[]; event_key text;
begin
 if old.status='승인' or new.status<>'승인' or new.kind<>'근태' then return new;end if;
 qty:=case new.attendance_kind when '연차휴가' then 1 when '오전 반차' then 0.5 when '오후 반차' then 0.5 else 0 end;
 if qty=0 then return new;end if;
 perform 1 from public.employees where id=new.owner_id for update;
 days:=coalesce(new.work_dates,array[new.work_date]);
 foreach selected_day in array days loop
  select * into opening from public.leave_opening_balances where employee_id=new.owner_id and as_of<selected_day order by as_of desc limit 1;
  if not found then raise exception 'Opening balance required';end if;
  if exists(select from public.leave_opening_balances where employee_id=new.owner_id and as_of>=selected_day) then raise exception 'Closed leave period';end if;
  select opening.days+coalesce(sum(le.days),0) into available from public.leave_events le
   where le.employee_id=new.owner_id and le.effective_date>opening.as_of and (le.effective_date<=selected_day or le.days<0 or (le.event_type='reversal' and le.source_key like 'hr-cancel:%'));
  if available<qty then raise exception 'Insufficient leave';end if;
  if exists(select from hr_work.requests d where d.id<>new.id and d.owner_id=new.owner_id and d.status='승인'
   and selected_day=any(coalesce(d.work_dates,array[d.work_date])) and d.attendance_kind in ('연차휴가','오전 반차','오후 반차')
   and (d.attendance_kind=new.attendance_kind or '연차휴가' in (d.attendance_kind,new.attendance_kind))) then raise exception 'Overlapping leave';end if;
  event_key:='hr-request:'||new.id||case when cardinality(days)>1 then ':'||to_char(selected_day,'YYYYMMDD') else '' end;
  insert into public.leave_events(employee_id,effective_date,event_type,days,source_key,reason)
   values(new.owner_id,selected_day,'use',-qty,event_key,new.attendance_kind);
 end loop;
 return new;
end $function$
;
create function public.hr_cancel_request(p_id uuid,p_reason text) returns void language plpgsql security definer set search_path to '' as $$
declare me uuid:=hr_work.actor(); doc hr_work.requests%rowtype; d date; ds date[]; qty numeric; k text; ev public.leave_events%rowtype; sent timestamptz;
begin
if me is null or p_reason is null or length(trim(p_reason)) not between 1 and 500 then raise exception 'Cancellation unavailable'; end if;
select * into doc from hr_work.requests where id=p_id for update;
if not found or doc.kind<>'근태' then raise exception 'Cancellation unavailable'; end if;
if doc.status='진행' then
 if doc.owner_id<>me then raise exception 'Cancellation unavailable'; end if;
elsif doc.status='승인' then
 if not exists(select 1 from public.user_roles where user_id=auth.uid() and enabled and role in ('admin','super_admin')) then raise exception 'Cancellation unavailable'; end if;
 select delivered_at into sent from hr_work.erp_outbox where request_id=p_id for update;
 if not found or sent is not null then raise exception 'ERP cancellation unavailable'; end if;
 perform 1 from public.employees where id=doc.owner_id for update;
 qty:=case doc.attendance_kind when '연차휴가' then 1 when '오전 반차' then 0.5 when '오후 반차' then 0.5 else 0 end;
 ds:=coalesce(doc.work_dates,array[doc.work_date]);
 if qty>0 then foreach d in array ds loop
 if exists(select 1 from public.leave_opening_balances where employee_id=doc.owner_id and as_of>=d) then raise exception 'Closed leave period'; end if;
 k:='hr-request:'||doc.id||case when cardinality(ds)>1 then ':'||to_char(d,'YYYYMMDD') else '' end;
 select * into ev from public.leave_events where source_key=k and employee_id=doc.owner_id and effective_date=d and event_type='use' and days=-qty;
 if not found then raise exception 'Original leave event missing'; end if;
 insert into public.leave_events(employee_id,effective_date,event_type,days,source_key,reason) values(doc.owner_id,d,'reversal',qty,'hr-cancel:'||ev.id,trim(p_reason));
 end loop; end if;
 delete from hr_work.erp_outbox where request_id=p_id and delivered_at is null;
else raise exception 'Cancellation unavailable'; end if;
insert into hr_work.cancellations(request_id,actor_id,reason) values(p_id,me,trim(p_reason));
update hr_work.requests set status='취소' where id=p_id;
end $$;
revoke all on function public.hr_cancel_request(uuid,text) from public,anon;
grant execute on function public.hr_cancel_request(uuid,text) to authenticated;
