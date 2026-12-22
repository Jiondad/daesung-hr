// Navigation shared by every authenticated role. Administrative entries are appended.
let portalSession=null;
const commonPortalMenus=[
 ['home','마이홈',portalHome],['leave','연차현황',personalLeave],['attendance','근태현황',monthlyAttendance],
 ['apply','근태신청',attendanceApply],['inbox','전자결재함',approvalInbox],['plan','사용촉진·계획',leavePlans],
 ['pay','급여명세서',payroll],['cert','제증명서',certificateApply],['news','인사공지',notices],
 ['alerts','알림센터',alerts],['settings','개인설정',personalSettings]
];
const adminPortalMenus=[['staff','임직원마스터',master],['ledger','연차관리대장',ledger]];
const portalIsAdmin=()=>['admin','super_admin'].includes(portalSession?.role);
function portalMenus(){return [...commonPortalMenus,...(portalIsAdmin()?adminPortalMenus:[])];}
function mountPortalMenu(){
  const menu=get('menu');menu.replaceChildren();
  for(const [id,label] of portalMenus()){
    const b=button(menu,label,()=>portalNavigate(id));b.dataset.page=id;
  }
  button(menu,'로그아웃',logout);
}
async function portalNavigate(id){
  if(!portalSession)return;
  const entry=portalMenus().find(m=>m[0]===id);
  if(!entry)throw Error('접근할 수 없는 메뉴입니다.');
  for(const b of get('menu').querySelectorAll('button[data-page]')){
    const active=b.dataset.page===id;b.classList.toggle('active',active);
    if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  }
  get('message').textContent='';
  try{sessionStorage.setItem(portalPageKey,id);}catch{}
  await entry[2]();
}
function statTiles(p,items){
  const host=add(p,'div');host.className='tiles';
  for(const [label,value] of items){const tile=add(host,'div');add(tile,'small',label);add(tile,'b',value);}
}
const leaveValue=value=>value==null?'미등록':Number(value).toLocaleString('ko-KR',{maximumFractionDigits:2})+'일';
async function portalHome(){
  const p=panel('마이홈');
  add(p,'p',portalSession.name+' · '+portalSession.employee_no+' · '+({super_admin:'최고관리자',admin:'관리자',employee:'일반사용자'}[portalSession.role]||portalSession.role));
  const [leave,docs,news]=await Promise.all([rpc('hr_my_leave'),rpc('hr_portal_documents'),rpc('hr_notices')]);
  const [l]=leave;
  statTiles(p,[['기초연차',leaveValue(l?.opening)],['잔여연차',leaveValue(l?.balance)],['결재 대기',docs.filter(d=>d.can_decide).length+'건']]);
  const quick=add(p,'div');quick.className='quick';
  for(const [id,name] of [['apply','근태신청'],['inbox','전자결재함'],['attendance','근태현황'],['pay','급여명세서']])button(quick,name,()=>portalNavigate(id));
  add(p,'h2','최근 업무');
  add(p,'p','내 진행 문서 '+docs.filter(d=>d.is_owner&&d.status==='진행').length+'건 · 미확인 공지 '+news.filter(n=>!n.is_read).length+'건');
}
async function personalLeave(){
  const p=panel('연차현황');
  const [l]=await rpc('hr_my_leave');
  statTiles(p,[['기초연차',leaveValue(l?.opening)],['이후 변동',leaveValue(l?.movement)],['잔여연차',leaveValue(l?.balance)]]);
  if(!l?.as_of){add(p,'p','기초연차가 등록되지 않았습니다.');return;}
  add(p,'p','기초잔액 기준일 '+l.as_of+' · '+todaySeoul()+' 현재');
  const events=await list('leave_events','select=effective_date,event_type,days,reason&employee_id=eq.'+portalSession.id+'&effective_date=gt.'+l.as_of+'&order=effective_date.desc');
  const t=table(p,['일자','변동','일수','사유']);
  const labels={use:'사용',reversal:'복원',grant:'부여',expiry:'소멸',adjustment:'조정'};
  for(const e of events){const r=t.insertRow();[e.effective_date+(e.effective_date>todaySeoul()?' (예정)':''),labels[e.event_type]||e.event_type,String(e.days),e.reason||'—'].forEach(v=>add(r,'td',v));}
  if(!events.length)add(p,'p','등록된 연차 변동 내역이 없습니다.');
}
async function monthlyAttendance(){
  const p=panel('사원별 월간 근태현황');p.classList.add('monthly-attendance');
  const toolbar=add(p,'div');toolbar.className='staffTools';
  let target=portalSession.id;let month=todaySeoul().slice(0,7);
  let person=portalSession.name;
  if(portalIsAdmin()){
    const employees=await staffList('all');
    const select=formField(toolbar,'사원','select');
    for(const e of employees)option(select,e.id,e.employee_no+' · '+e.name+(e.archived_at?' (삭제)':''));
    select.value=target;
    select.onchange=()=>{target=select.value;person=employees.find(e=>e.id===target)?.name||'';draw();};
  }
  const monthField=formField(toolbar,'조회년월','input');monthField.type='month';monthField.value=month;
  function shift(n){const [y,m]=month.split('-').map(Number);const d=new Date(Date.UTC(y,m-1+n,1));month=d.toISOString().slice(0,7);monthField.value=month;draw();}
  button(toolbar,'이전 월',()=>shift(-1));button(toolbar,'다음 월',()=>shift(1));
  button(toolbar,'인쇄 / PDF',()=>{p.classList.add('printMe');document.body.classList.add('printing');try{window.print();}finally{p.classList.remove('printMe');document.body.classList.remove('printing');}});
  monthField.onchange=()=>{if(monthField.value){month=monthField.value;draw();}};
  const result=add(p,'div');let rev=0;
  async function draw(){
    const seq=++rev;result.replaceChildren();add(result,'p','조회 중');
    try{
      const days=await rpc('hr_monthly_attendance',{p_employee:target,p_month:month+'-01'});
      if(seq!==rev||!p.isConnected)return;
      result.replaceChildren();add(result,'h2',person+' · '+month);
      add(result,'p','등록된 근무달력과 승인 근태를 표시합니다. 출퇴근 실적·시간·ERP 집계는 연계 대기 중입니다.');
      const t=table(result,['일자','요일','근태상황','출근','퇴근','지각','조퇴','외출','연장','철야','심야','1.5특근','2.0특근','2.5특근']);
      for(const d of days){
        const day=new Date(d.work_date+'T00:00:00Z').getUTCDay(),r=t.insertRow();
        r.className=day===0||(!d.is_workday&&day!==6)?'day-off':day===6?'saturday':'';
        [d.work_date.slice(8),'일월화수목금토'[day],d.approved_kinds.join(' · ')||d.calendar_label,...Array(11).fill('—')].forEach(v=>add(r,'td',v));
      }
    }catch(e){if(seq===rev){result.replaceChildren();add(result,'p','근태현황을 조회하지 못했습니다.');}}
  }
  await draw();
}
async function leavePlans(){
  const p=panel('사용촉진·계획');
  add(p,'p','개인 연차 사용 예정일을 관리합니다. 회사의 공식 사용촉진 통지 자료는 아직 연계되지 않았습니다.');
  const [l]=await rpc('hr_my_leave');
  const year=Number(todaySeoul().slice(0,4));
  const form=add(p,'form');form.className='plan-fields';
  const date=formField(form,'사용 예정일','input');date.type='date';date.min=todaySeoul();date.value=todaySeoul();date.required=true;
  const qty=formField(form,'일수','select');for(const [v,label] of [[1,'1일'],[0.5,'0.5일'],[0.25,'0.25일']])option(qty,String(v),label);
  const note=formField(form,'메모','input');note.maxLength=500;
  const save=add(form,'button','계획 저장');
  const plans=await rpc('hr_my_leave_plans',{p_year:year});
  const next=await rpc('hr_my_leave_plans',{p_year:year+1});
  statTiles(p,[['현재 잔여',leaveValue(l?.balance)],['등록 계획',leaveValue([...plans,...next].reduce((n,x)=>n+Number(x.days),0))],['계획 건수',(plans.length+next.length)+'건']]);
  const t=table(p,['예정일','일수','메모','관리']);
  for(const plan of [...plans,...next]){
    const row=t.insertRow();[plan.planned_date,String(plan.days),plan.note||'—'].forEach(v=>add(row,'td',v));
    const actions=row.insertCell();
    button(actions,'수정',()=>{date.value=plan.planned_date;qty.value=String(Number(plan.days));note.value=plan.note;date.focus();});
    button(actions,'삭제',async()=>{if(confirm('이 사용계획을 삭제하시겠습니까?')){await rpc('hr_save_leave_plan',{p_date:plan.planned_date,p_days:null,p_note:''});await portalNavigate('plan');}});
  }
  form.onsubmit=async event=>{event.preventDefault();save.disabled=true;try{await rpc('hr_save_leave_plan',{p_date:date.value,p_days:Number(qty.value),p_note:note.value});await portalNavigate('plan');}catch(e){get('message').textContent='근무일 및 사용계획 날짜를 확인하세요.';}finally{save.disabled=false;}};
}
async function notices(){
  const p=panel('인사공지');const items=await rpc('hr_notices');
  if(!items.length){add(p,'p','등록된 인사공지가 없습니다.');return;}
  for(const n of items){
    const detail=add(p,'details'),heading=add(detail,'summary',n.title+(n.is_read?'':' · 새 공지'));
    add(detail,'small',n.published_at.slice(0,10));const body=add(detail,'p',n.body);body.className='notice-body';
    detail.ontoggle=async()=>{if(detail.open&&!n.is_read){try{await rpc('hr_read_notice',{p_id:n.id});n.is_read=true;heading.textContent=n.title;}catch(e){get('message').textContent=e.message;}}};
  }
}
async function alerts(){
  const p=panel('알림센터');const [docs,news]=await Promise.all([rpc('hr_portal_documents'),rpc('hr_notices')]);
  const pending=docs.filter(d=>d.can_decide).length,unread=news.filter(n=>!n.is_read).length;
  if(pending)button(p,'결재 대기 '+pending+'건',()=>portalNavigate('inbox'));
  if(unread)button(p,'미확인 인사공지 '+unread+'건',()=>portalNavigate('news'));
  if(!pending&&!unread)add(p,'p','새 알림이 없습니다.');
}
