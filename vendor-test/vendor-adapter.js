'use strict';
// All production-shaped API calls terminate here. Only two explicit vendor RPCs ever reach the server.
const VENDOR_URL='https://eglcxrzbycpqxyhszimt.supabase.co',VENDOR_KEY='sb_publishable_RHIWnn6gkU9LzkGbjrVmOw_3nE4830O';
const VENDOR_DATA_KEY='hr.vendor.trial.synthetic.v3',VENDOR_SESSION='hr.vendor.trial.session.v1';
let vendorState=null,vendorFetched=0,vendorFlight=null,vendorLocal=null;
const vendorBlobs=new Map();
const vendorNow=()=>new Date().toISOString(),vendorUUID=()=>crypto.randomUUID();
const vendorDepartments=['임원','관리팀','영업팀','생산팀'].map((name,i)=>({id:'vendor-dept-'+i,name,parent_id:null}));
const vendorPositions=['의장','회장','부회장','사장','부사장','전무','상무','이사','실장','부장','차장','과장','대리','주임','반장','사원'].map((name,i)=>({rank:i+1,name}));
const vendorRates={id:'vendor-rate-initial',effective_from:'2026-01-01',created_at:'2026-01-01T00:00:00Z',overtime:150,overnight:200,night:100,special_15:150,special_20:200,special_25:250,local_tax:10,health:3.595,long_care:13.14,pension:4.75,employment:.9};
function vendorLoad(){
 try{vendorLocal=JSON.parse(sessionStorage.getItem(VENDOR_DATA_KEY)||'null');}catch{}
 if(!vendorLocal||vendorLocal.version!==3)vendorLocal={version:3,edits:{},added:[],openings:{},plans:{},routes:{},meta:{},certs:[],localRequests:[],reviews:{},settlements:[],rates:[vendorRates],notices:[{id:'00000000-0000-4000-8000-000000000001',title:'[테스트] 마이홈 사용 안내',body:'가상 자료로 근태신청, 연차관리, 급여명세서 및 제증명서 기능을 확인하세요. 실제 ERP와 임직원 자료에는 영향을 주지 않습니다.',published_at:vendorNow(),updated_at:vendorNow(),is_important:true,is_read:false}],files:[],readRefs:[]};
 // Attachments stay in memory. Drop orphaned metadata after refresh/expiry.
 vendorLocal.files=vendorLocal.files.filter(f=>vendorBlobs.has(f.object_path)&&new Date(f.expires_at)>new Date());
}
function vendorSave(){try{sessionStorage.setItem(VENDOR_DATA_KEY,JSON.stringify(vendorLocal));}catch{}}
async function vendorRPC(name,args){
 if(!['hr_vendor_login_v1','hr_vendor_action_v1'].includes(name))throw Error('운영 API는 차단되어 있습니다.');
 const response=await fetch(VENDOR_URL+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:VENDOR_KEY,'Content-Type':'application/json'},body:JSON.stringify(args),cache:'no-store'});
 if(!response.ok)throw Error('테스트 서버 연결 실패');
 return response.json();
}
async function vendorAction(p_action,p_data={}){
 const current=token;
 if(!current)throw Error('테스트 로그인 필요');
 const r=await vendorRPC('hr_vendor_action_v1',{p_token:current,p_action,p_data});
 if(token!==current)throw Error('테스트 세션이 변경되었습니다.');
 if(!r?.ok){if((r?.error||'').includes('세션')&&typeof vendorSignedOut==='function')vendorSignedOut();throw Error(r?.error||'테스트 요청 실패');}
 return r;
}
async function vendorRefresh(force=false){
 if(!force&&vendorState&&Date.now()-vendorFetched<8000)return vendorState;
 if(!vendorFlight)vendorFlight=vendorAction('status').then(r=>{vendorState=r;vendorFetched=Date.now();return r;}).finally(()=>vendorFlight=null);
 return vendorFlight;
}
const vendorDepartment=name=>String(name||'').replace(/^테스트\s*/,'');
function vendorEmployees(){
 const people=(vendorState?.people||[]).map((p,i)=>{
  const n=Number(p.employee_no)-990000,dep=vendorDepartment(p.department),year=2008+n%16;
  const e={id:'vendor-'+p.employee_no,employee_no:p.employee_no,name:p.name,department_id:vendorDepartments.find(d=>d.name===dep)?.id||vendorDepartments[1].id,
   position_rank:dep==='임원'?Math.min(8,3+n%6):n===1?10:10+n%7,hire_date:year+'-'+String(n%12+1).padStart(2,'0')+'-01',original_hire_date:year+'-'+String(n%12+1).padStart(2,'0')+'-01',
   promotion_date:(year+2)+'-01-01',termination_date:n===55?'2026-12-22':null,archived_at:null,intended_role:n===1?'super_admin':n===2||n===3?'admin':'employee',leave_management_applies:n!==54&&n!==55,can_approve:n!==55};
  return {...e,...vendorLocal.edits[e.id],server_employee_no:p.employee_no};
 });
 return [...people,...vendorLocal.added];
}
const vendorEmp=id=>vendorEmployees().find(e=>e.id===id||e.employee_no===id);
const vendorMe=()=>vendorEmp(portalSession.id);
function vendorCalendar(from,to){
 const a=new Date(from+'T00:00:00Z'),b=new Date(to+'T00:00:00Z'),out=[];
 if(!Number.isFinite(+a)||!Number.isFinite(+b)||b<a||b-a>370*86400000)return out;
 for(let d=new Date(a);d<=b;d.setUTCDate(d.getUTCDate()+1)){
  const date=d.toISOString().slice(0,10),day=d.getUTCDay(),special={'01-01':'신정','12-25':'성탄절'}[date.slice(5)];
  out.push({work_date:date,is_workday:day!==0&&day!==6&&!special,label:special||(day===0||day===6?'주말':'정상근무일')});
 }
 return out;
}
function vendorAllRequests(){return [...(vendorState?.requests||[]),...vendorLocal.localRequests];}
function vendorLeave(e,year=Number(todaySeoul().slice(0,4))){
 const base=(vendorState?.people||[]).find(p=>p.employee_no===e.server_employee_no);
 const opening=vendorLocal.openings[e.id+':'+year]??Number(base?.opening??15);
 const req=vendorAllRequests().filter(r=>r.employee_no===(e.server_employee_no||e.employee_no)&&r.dates.some(d=>d.startsWith(String(year))));
 const sum=status=>req.filter(r=>r.status===status).reduce((n,r)=>n+Number(r.days||0)*r.dates.filter(d=>d.startsWith(String(year))).length/r.dates.length,0);
 const used=sum('승인'),pending=sum('진행');
 return {employee_no:e.employee_no,name:e.name,hire_date:e.hire_date,termination_date:e.termination_date,opening,used,balance:opening-used,pending,as_of:year+'-01-01',last_work_date:e.termination_date||todaySeoul(),balance_as_of:e.termination_date||todaySeoul()};
}
function vendorRoute(e=vendorMe()){return vendorLocal.routes[e.id]||{approvers:[vendorEmployees().find(x=>x.employee_no==='990001'&&x.id!==e.id)?.id||vendorEmployees().find(x=>x.id!==e.id&&!x.termination_date)?.id].filter(Boolean),references:[]}}
function vendorDoc(r){
 const e=vendorEmp(r.employee_no)||vendorEmployees().find(x=>x.server_employee_no===r.employee_no);
 const meta=vendorLocal.meta[r.id]||{};
 const kind=meta.kind||r.kind||(vendorState.codes.find(c=>c.code===r.code)?.label)||r.code;
 return {id:r.id,owner_name:e?.name||'테스트 사원',owner_no:e?.employee_no||r.employee_no,owner_id:e?.id,category:r.category||'근태',kind,description:r.reason,work_dates:r.dates,status:r.status,erp_status:r.status==='승인'&&(!r.category||r.category==='근태')?'ERP 미리보기':null,is_owner:e?.id===portalSession.id,can_decide:r.status==='진행',can_cancel:['진행','승인'].includes(r.status),can_print:r.category!=='근태'&&!!r.category&&r.status==='승인',step:1,route_length:1};
}
function vendorDocuments(){return [...vendorAllRequests(),...vendorLocal.certs].map(vendorDoc);}
function vendorRefs(){return vendorAllRequests().filter(r=>(vendorLocal.meta[r.id]?.references||[]).includes(portalSession.id)).map(r=>{
 const doc=vendorDoc(r),events=[{id:r.id+'-submit',event:'상신',actor_name:doc.owner_name,occurred_at:r.submitted_at||vendorNow()}];
 if(r.status!=='진행')events.push({id:r.id+'-'+r.status,event:r.status,actor_name:'테스트 관리자',occurred_at:r.decided_at||r.submitted_at||vendorNow()});
 for(const e of events)e.read_at=vendorLocal.readRefs.includes(e.id)?vendorNow():null;
 return {...doc,events,unread_count:events.filter(e=>!e.read_at).length};
 })}
function vendorMonth(e,month){
 const first=month.slice(0,7)+'-01',d=new Date(first+'T00:00:00Z');if(!Number.isFinite(+d))throw Error('조회년월 확인');
 const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).toISOString().slice(0,10);
 const req=vendorAllRequests().filter(r=>r.employee_no===(e.server_employee_no||e.employee_no)&&r.status==='승인');
 const days=vendorCalendar(first,last).map((c,i)=>{
  const approved=req.filter(r=>r.dates.includes(c.work_date)),kinds=approved.map(r=>vendorDoc(r).kind);
  const worked=c.is_workday&&!approved.some(r=>['02','08','14','15','19','20'].includes(r.code));const special=!c.is_workday&&new Date(c.work_date+'T00:00:00Z').getUTCDay()===6&&i%3===0;
  const overtime=worked?(i%4===0?2:i%3===0?1:0):0;
  return {work_date:c.work_date,is_workday:c.is_workday,calendar_label:c.label,approved_kinds:kinds,clock_in:worked||special?'08:00':null,clock_out:worked?(overtime?'19:00':'17:00'):special?'14:00':null,late_minutes:worked&&i%17===0?30:0,early_minutes:0,out_minutes:worked&&i%13===0?30:0,overtime_hours:overtime,overnight_hours:0,night_hours:worked&&i%11===0?2:0,special_15_hours:special?6:0,special_20_hours:0,special_25_hours:0};
 });
 const annual=req.reduce((n,r)=>n+Number(r.days)*r.dates.filter(x=>x.startsWith(first.slice(0,7))).length/r.dates.length,0);
 const fingerprint=JSON.stringify([e.id,first,req.map(r=>[r.id,r.status,r.dates]),days.length]),prior=vendorLocal.reviews[e.id+':'+first];
 return {days,summary:{annual_days:annual},fingerprint,confirmation:{state:prior?(prior.fingerprint===fingerprint?'confirmed':'changed'):'unconfirmed',confirmed_at:prior?.at}};
}
function vendorPay(e){
 const now=new Date(todaySeoul()+'T00:00:00Z'),dept=vendorDepartments.find(x=>x.id===e.department_id)?.name||'관리팀';
 return [1,2,3].map(back=>{
  const date=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-back+1,10)).toISOString().slice(0,10),month=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-back,1)).toISOString().slice(0,7);
  const review=vendorMonth(e,month+'-01'),sum=k=>review.days.reduce((v,x)=>v+Number(x[k]||0),0),work=review.days.filter(x=>x.clock_in).length,leave=vendorLeave(e,Number(month.slice(0,4)));
  const base=2500000+(Number(e.employee_no.slice(-2))%12)*75000,earnings=[{label:'기본급',amount:base},{label:'자격수당',amount:100000},{label:'나이프수당',amount:50000},{label:'연장수당',amount:sum('overtime_hours')*18000},{label:'심야수당',amount:sum('night_hours')*12000},{label:'1.5 특근수당',amount:sum('special_15_hours')*18000},{label:'식대',amount:200000}];
  const gross=earnings.reduce((n,x)=>n+x.amount,0),deductions=[{label:'근로소득세',amount:42000},{label:'지방세',amount:4200},{label:'건강보험료',amount:Math.round(gross*.03595)},{label:'장기요양보험료',amount:Math.round(gross*.0047)},{label:'국민연금',amount:Math.round(gross*.0475)},{label:'고용보험',amount:Math.round(gross*.009)}],ded=deductions.reduce((n,x)=>n+x.amount,0);
  return {pay_date:date,earnings,deductions,net_pay:gross-ded,formula_rates:vendorLocal.rates.find(x=>x.effective_from<=date)||vendorRates,statement_details:{pay_month:month,department_name:dept,birth_date:'1988-05-01',opening_leave:leave.opening,used_leave:leave.used,remaining_leave:leave.balance,work_days:work,work_hours:work*8,overtime_hours:sum('overtime_hours'),overnight_hours:0,night_hours:sum('night_hours'),special_15_hours:sum('special_15_hours'),special_20_hours:0,special_25_hours:0,absence_unpaid_days:0,late_early_out:sum('late_minutes')/60+'시간',gross_pay:gross,taxable_total:gross-200000,nontaxable_total:200000,deduction_total:ded}};
 });
}
function vendorNoticeStorage(path,options={}){
 const key=decodeURIComponent(path.split('/').at(-1));
 if(!token)throw Error('테스트 로그인 필요');
 if(options.method==='POST'){if(!vendorLocal.files.some(f=>f.object_path===key))throw Error('예약되지 않은 파일');vendorBlobs.set(key,options.body);return Promise.resolve(new Response('OK'));}
 if(!vendorBlobs.has(key))throw Error('이 탭에 첨부파일이 없습니다. 테스트 파일을 다시 등록하세요.');
 return Promise.resolve(new Response(vendorBlobs.get(key)));
}
async function vendorRPCAdapter(name,a){
 const e=vendorMe(),year=Number(todaySeoul().slice(0,4));
 switch(name){
  case 'hr_my_leave':case 'hr_leave_usage_summary':return [vendorLeave(e)];
  case 'hr_my_leave_application_capacity':{const l=vendorLeave(e,Number(a.p_first_date.slice(0,4)));return [{capacity_state:e.leave_management_applies?'ready':'opening_required',confirmed_balance:l.balance,pending_days:l.pending,available_days:Math.max(0,l.balance-l.pending)}];}
  case 'hr_workdays':return vendorCalendar(a.p_from,a.p_to);
  case 'hr_organization':return {departments:vendorDepartments,employees:vendorEmployees().filter(x=>!x.archived_at&&!x.termination_date)};
  case 'hr_my_route_members':return vendorRoute(e);
  case 'hr_my_approval_route':return vendorRoute(e).approvers;
  case 'hr_save_route_members':vendorLocal.routes[e.id]={approvers:a.p_approvers,references:a.p_references};vendorSave();return true;
  case 'hr_my_leave_plans':return (vendorLocal.plans[e.id]||[]).filter(x=>x.planned_date.startsWith(String(a.p_year)));
  case 'hr_save_leave_plan':{const rows=vendorLocal.plans[e.id]||[];vendorLocal.plans[e.id]=rows.filter(x=>x.planned_date!==a.p_date);if(a.p_days!=null)vendorLocal.plans[e.id].push({planned_date:a.p_date,days:a.p_days,note:a.p_note});vendorSave();return true;}
  case 'hr_portal_documents':return vendorDocuments();
  case 'hr_reference_inbox':return vendorRefs();
  case 'hr_reference_unread':return vendorRefs().reduce((n,x)=>n+x.unread_count,0);
  case 'hr_reference_mark_read':vendorLocal.readRefs.push(...a.p_ids);vendorSave();return true;
  case 'hr_submit_range':{
   const dates=a.p_dates,base={id:vendorUUID(),employee_no:e.server_employee_no||e.employee_no,dates,reason:a.p_description,status:'진행',submitted_at:vendorNow(),category:a.p_kind};
   if(a.p_kind!=='근태'){vendorLocal.certs.push({...base,kind:a.p_kind});vendorSave();return base.id;}
   const c=attendanceKinds.find(k=>k.kind===a.p_attendance);if(!c||e.archived_at||e.termination_date)throw Error('테스트 사원/근태 유형 확인');
   const l=vendorLeave(e,Number(dates[0].slice(0,4))),unit=['02','17','22'].includes(c.code)?c.unit:0;
   if(unit&&(!e.leave_management_applies||unit*dates.length>l.balance-l.pending))throw Error('잔여 연차 부족');
   let id=base.id;
   if(e.server_employee_no){const r=await vendorAction('submit',{employee_no:e.server_employee_no,code:c.code,from:dates[0],to:dates.at(-1),dates,reason:a.p_description,request_key:a.p_key});id=r.id;await vendorRefresh(true);}
   else{if(vendorAllRequests().some(r=>r.employee_no===e.employee_no&&['진행','승인'].includes(r.status)&&r.dates.some(d=>dates.includes(d))))throw Error('중복 근태');vendorLocal.localRequests.push({...base,code:c.code,days:unit*dates.length});}
   vendorLocal.meta[id]={kind:c.kind,references:vendorRoute(e).references};vendorSave();return id;
  }
  case 'hr_decide':case 'hr_cancel_request':{
   const op=name==='hr_cancel_request'?'cancel':a.p_approve?'approve':'reject',local=[...vendorLocal.certs,...vendorLocal.localRequests].find(r=>r.id===a.p_id);
   if(local){local.status={approve:'승인',reject:'반려',cancel:'취소'}[op];local.decided_at=vendorNow();vendorSave();}
   else{await vendorAction(op,{id:a.p_id});await vendorRefresh(true);}return true;
  }
  case 'hr_certificate':{const r=vendorLocal.certs.find(x=>x.id===a.p_id&&x.status==='승인');if(!r)return [];const p=vendorEmp(r.employee_no);return [{kind:r.kind,document_no:'TEST-'+r.id.slice(0,8),name:p.name,employee_no:p.employee_no,hire_date:p.hire_date,termination_date:p.termination_date,purpose:r.reason,approved_at:r.decided_at}];}
  case 'hr_monthly_attendance_review':return vendorMonth(vendorEmp(a.p_employee),a.p_month);
  case 'hr_confirm_monthly_attendance':{const data=vendorMonth(e,a.p_month);if(data.fingerprint!==a.p_fingerprint)throw Error('내역 변경');vendorLocal.reviews[e.id+':'+a.p_month]={fingerprint:a.p_fingerprint,at:vendorNow()};vendorSave();return true;}
  case 'hr_my_pay_a4':return vendorPay(e);
  case 'hr_annual_leave_ledger':return vendorEmployees().filter(x=>x.leave_management_applies&&!x.archived_at&&!x.termination_date).map(x=>vendorLeave(x,a.p_year));
  case 'hr_save_annual_leave_opening':{const p=vendorEmp(a.p_employee_no),l=vendorLeave(p,a.p_year);if(a.p_days<l.used+l.pending)throw Error('사용·예약보다 작음');if(p.server_employee_no&&a.p_year===Math.max(2027,year)){const base=vendorState.people.find(x=>x.employee_no===p.server_employee_no);await vendorAction('opening',{employee_no:p.server_employee_no,opening:a.p_days,expected:Number(base.opening)});await vendorRefresh(true);}vendorLocal.openings[p.id+':'+a.p_year]=a.p_days;vendorSave();return true;}
  case 'hr_retirement_settlement_summary':return vendorEmployees().filter(x=>(x.leave_management_applies&&!x.archived_at||x.termination_date)&&(!a.p_employee_no||x.employee_no===a.p_employee_no)).map(x=>vendorLeave(x,Number((x.termination_date||todaySeoul()).slice(0,4))));
  case 'hr_retirement_records':return vendorLocal.settlements;
  case 'hr_retirement_record_save':{
   const p=vendorEmp(a.p_employee_no),old=vendorLocal.settlements.find(x=>x.employee_no===p.employee_no),i=a.p_input;
   if(old?.status==='confirmed')return {result:'already_confirmed'};
   if((old?.revision||0)!==a.p_expected_revision)return {result:'state_changed'};
   let r;
   if(a.p_action==='confirm'){
    if(!old)return {result:'draft_required'};
    if(p.termination_date!==old.last_date||old.last_date>todaySeoul())return {result:'retirement_date_required'};
    if(!old.statutory_actual||!old.fiscal_actual||!old.checked||old.wage==null)return {result:'verification_required'};
    r={...old,status:'confirmed',confirmed_at:vendorNow(),confirmed_by:'테스트 관리자'};
   }else{
    const v=retirementCalculate({statutory:i.statutory,fiscal:i.fiscal,balance:i.remaining,priorCompensation:i.prior});
    r={...i,employee_no:p.employee_no,employee_name:p.name,hire_date:p.hire_date,status:'draft',difference:v.difference,supplement:v.supplement,settlement:v.settlement,allowance:i.wage==null?null:retirementAllowance(v.settlement,i.wage)};
   }
   r={...r,revision:(old?.revision||0)+1,updated_at:vendorNow(),updated_by:'테스트 관리자'};vendorLocal.settlements=vendorLocal.settlements.filter(x=>x.employee_no!==p.employee_no).concat(r);vendorSave();return {result:'ok',record:r};
  }
  case 'hr_staff_set_archived':{const p=vendorEmp(a.p_id);if(!p)return 'not_found';if(p.id===portalSession.id)return 'protected';vendorPatch(p,{archived_at:a.p_archive?vendorNow():null});return a.p_archive?'archived':'restored';}
  case 'hr_register_retirement':{const p=vendorEmp(a.p_id);if(!p)return 'not_found';if(!a.p_date||a.p_date>todaySeoul()||a.p_date<p.hire_date)return 'invalid_date';vendorPatch(p,{termination_date:a.p_date,leave_management_applies:false});return 'registered';}
  case 'hr_notices':case 'hr_notice_listing':return vendorLocal.notices;
  case 'hr_notice_files':return vendorLocal.files.filter(x=>x.notice_id&&vendorBlobs.has(x.object_path)&&x.expires_at>vendorNow());
  case 'hr_read_notice':{const p=vendorLocal.notices.find(x=>x.id===a.p_id);if(p)p.is_read=true;vendorSave();return true;}
  case 'hr_reserve_notice_file':{const id=vendorUUID(),file={id,object_path:id,filename:a.p_name,size_bytes:a.p_size,expires_at:new Date(Date.now()+30*86400000).toISOString()};vendorLocal.files.push(file);return file;}
  case 'hr_discard_notice_file':vendorLocal.files=vendorLocal.files.filter(x=>x.id!==a.p_id);vendorBlobs.delete(a.p_id);return true;
  case 'hr_save_notice_with_alert':{
   const old=vendorLocal.notices.find(x=>x.id===a.p_id),id=old?.id||vendorUUID(),n={id,title:a.p_title,body:a.p_body,is_important:a.p_important,published_at:old?.published_at||vendorNow(),updated_at:vendorNow(),is_read:true};
   vendorLocal.notices=vendorLocal.notices.filter(x=>x.id!==id).concat(n);for(const f of vendorLocal.files)if(a.p_add?.includes(f.id))f.notice_id=id;
   vendorLocal.files=vendorLocal.files.filter(f=>{if(a.p_remove?.includes(f.id)){vendorBlobs.delete(f.object_path);return false;}return true;});vendorSave();return {ok:true,id,important:n.is_important,queued_devices:0};
  }
  case 'hr_manage_notices':if(a.p_action==='remove'){vendorLocal.notices=vendorLocal.notices.filter(x=>x.id!==a.p_id);vendorSave();return {ok:true};}return vendorLocal.notices;
  default:throw Error('테스트에 허용되지 않은 RPC: '+name);
 }
}
function vendorPatch(p,data){
 const edit={...data};delete edit.id;delete edit.server_employee_no;
 if(p.server_employee_no)vendorLocal.edits[p.id]={...vendorLocal.edits[p.id],...edit};
 else Object.assign(vendorLocal.added.find(x=>x.id===p.id),edit);
 vendorSave();if(typeof vendorFillSelector==='function')vendorFillSelector();
}
async function request(path,options={}){
 if(!token||!portalSession)throw Error('테스트 로그인 필요');
 await vendorRefresh();
 const method=(options.method||'GET').toUpperCase(),a=options.body?JSON.parse(options.body):{},u=new URL(path,'https://vendor.invalid');
 if(u.origin!=='https://vendor.invalid')throw Error('외부 API 차단');
 if(u.pathname.startsWith('/rest/v1/rpc/'))return structuredClone(await vendorRPCAdapter(u.pathname.split('/').at(-1),a));
 if(u.pathname==='/rest/v1/departments')return structuredClone(vendorDepartments);
 if(u.pathname==='/rest/v1/positions')return structuredClone(vendorPositions);
 if(u.pathname==='/rest/v1/employees'){
  let rows=vendorEmployees();const id=u.searchParams.get('id'),no=u.searchParams.get('employee_no');
  if(id?.startsWith('eq.'))rows=rows.filter(e=>e.id===id.slice(3));
  if(no?.startsWith('eq.'))rows=rows.filter(e=>e.employee_no===no.slice(3));
  if(method==='PATCH'){if(rows.length!==1)throw Error('테스트 직원 선택 확인');vendorPatch(rows[0],a);return [vendorEmp(rows[0].id)];}
  if(method==='POST'){if(!/^\d{6}$/.test(a.employee_no)||vendorEmp(a.employee_no))throw Error('중복/가상 사번 확인');const p={id:'vendor-local-'+vendorUUID(),...a,archived_at:null,can_approve:true,leave_management_applies:a.leave_management_applies??true};vendorLocal.added.push(p);vendorSave();if(typeof vendorFillSelector==='function')vendorFillSelector();return [{id:p.id}];}
  const archived=u.searchParams.get('archived_at');if(archived==='is.null')rows=rows.filter(e=>!e.archived_at);if(archived==='not.is.null')rows=rows.filter(e=>e.archived_at);return structuredClone(rows);
 }
 if(u.pathname==='/rest/v1/leave_events'){const id=u.searchParams.get('employee_id')?.slice(3),p=vendorEmp(id);if(!p)return [];return vendorAllRequests().filter(r=>r.employee_no===(p.server_employee_no||p.employee_no)&&r.status==='승인'&&Number(r.days)>0).flatMap(r=>r.dates.map(d=>({id:r.id+d,effective_date:d,event_type:'use',days:-Number(r.days)/r.dates.length,reason:r.reason,source_key:'test-'+r.id,created_at:r.submitted_at}))).filter(r=>r.effective_date>=u.searchParams.getAll('effective_date')[0]?.slice(4)&&r.effective_date<u.searchParams.getAll('effective_date')[1]?.slice(3));}
 if(u.pathname==='/rest/v1/hr_pay_rate_sets'){if(method==='POST'){vendorLocal.rates.unshift({...a,id:vendorUUID(),created_at:vendorNow()});vendorSave();return null;}return structuredClone(vendorLocal.rates);}
 if(u.pathname==='/functions/v1/hr-activate'){
  if(a.action==='admin_status')return vendorEmployees().map(p=>({employee_id:p.id,state:p.archived_at||p.termination_date?'inactive':'active',can_manage:p.id!==portalSession.id&&p.intended_role==='employee'}));
  if(a.action==='admin_issue')return {status:'issued',pin:String(100000+Math.floor(Math.random()*900000))};
 }
 // Explicit deny: never forward production Auth, functions, tables or Storage.
 throw Error('테스트홈에서 사용할 수 없는 운영 API입니다.');
}
function mountPushSettings(p){const s=add(p,'section');s.className='home-list-panel';add(s,'h2','스마트폰 알림');add(s,'p','테스트 알림만 실행됩니다. 실제 직원 기기로 전송하지 않습니다.');button(s,'테스트 알림 보내기',()=>{get('message').textContent='테스트 알림 확인 완료 (실제 푸시 미전송)';});}
async function vendorPreview(){
 await vendorRefresh(true);const p=panel('ERP 전송 미리보기');add(p,'p','가상 근태의 E_DILDAY 등록값 · 실제 ERP 접속 및 INSERT 없음');
 const cols=['DT_YYMM','DT_DAY','CD_EMP','CD_DILIG','FG_WORK','FG_PENAL','FG_MONEY','E_DESCR','USER_ID','USE_DATE','WEEK_CLS','INPUT_CLS'];
 const payload=(vendorState.preview||[]).map(r=>r.payload);
 const t=table(p,cols);for(const r of payload){const row=t.insertRow();cols.forEach(c=>add(row,'td',String(r[c]??'—')));}
 const preview=add(p,'pre',JSON.stringify(payload,null,2));preview.className='vendor-json-preview';button(p,'JSON 복사',()=>navigator.clipboard.writeText(JSON.stringify(payload,null,2))).className='alt';
}
