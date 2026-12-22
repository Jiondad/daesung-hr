-- Serialize final leave postings by employee. Represent the deduction in HR only.
create function hr_work.post_approved_leave() returns trigger
language plpgsql security definer set search_path='' as $$
declare opening public.leave_opening_balances%rowtype; qty numeric; available numeric;
begin
 if old.status='승인' or new.status<>'승인' or new.kind<>'근태' then return new; end if;
 qty:=case new.attendance_kind when '연차휴가' then 1 when '오전 반차' then 0.5 when '오후 반차' then 0.5 else 0 end;
 if qty=0 then return new; end if;
 perform 1 from public.employees where id=new.owner_id for update;
 select * into opening from public.leave_opening_balances where employee_id=new.owner_id and as_of<new.work_date order by as_of desc limit 1;
 if not found then raise exception 'Opening balance required';end if;
 if exists(select from public.leave_opening_balances where employee_id=new.owner_id and as_of>=new.work_date) then raise exception 'Closed leave period';end if;
 -- Include posted future uses so the same balance cannot finance two approvals.
 select opening.days+coalesce(sum(days),0) into available from public.leave_events
 where employee_id=new.owner_id and effective_date>opening.as_of and (effective_date<=new.work_date or days<0);
 if available<qty then raise exception 'Insufficient leave';end if;
 if exists(select from hr_work.requests d where d.id<>new.id and d.owner_id=new.owner_id and d.status='승인'
 and d.work_date=new.work_date and d.attendance_kind in ('연차휴가','오전 반차','오후 반차')
 and (d.attendance_kind=new.attendance_kind or '연차휴가' in (d.attendance_kind,new.attendance_kind))) then raise exception 'Overlapping leave'; end if;
 insert into public.leave_events(employee_id,effective_date,event_type,days,source_key,reason)
 values(new.owner_id,new.work_date,'use',-qty,'hr-request:'||new.id,new.attendance_kind);
 return new;
end $$;
create trigger post_approved_leave before update of status on hr_work.requests for each row execute function hr_work.post_approved_leave();
