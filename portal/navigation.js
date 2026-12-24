// Navigation shared by every authenticated role. Administrative entries are appended.
let portalSession=null;
const portalMenuGroups=[
 {label:'마이홈',items:[['home','마이홈',portalHome]]},
 {label:'신청 및 결재',items:[['apply','근태신청',attendanceApply],['inbox','전자결재함',approvalInbox]]},
 {label:'연차 및 근태',items:[['leave','연차현황',personalLeave],['plan','연차사용계획',leavePlans],['attendance','근태현황',monthlyAttendance]]},
 {label:'급여 및 정보',items:[['pay','급여명세서',payroll],['cert','제증명서',certificateApply],['news','인사공지',notices],['settings','개인설정',personalSettings]]}
];
const commonPortalMenus=portalMenuGroups.flatMap(group=>group.items);
const adminPortalMenus=[['staff','임직원마스터',master],['ledger','연차관리대장',ledger],['retirement','연차퇴직정산',retirementSettlements],['pay-rates','급여산출기준',payRateSettings]];
const portalIsAdmin=()=>['admin','super_admin'].includes(portalSession?.role);
function portalMenus(){return [...commonPortalMenus,...(portalIsAdmin()?adminPortalMenus:[])];}
// Lightweight, decorative outline pictograms. Labels remain accessible text.
const portalMenuPaths={
 home:'M3 10.5 12 3l9 7.5M5 9v11h14V9M9 20v-6h6v6',
 apply:'M4 5h16v16H4zM8 3v4M16 3v4M4 10h16M12 12v7M8.5 15.5h7',
 inbox:'M8 5H5v16h14V5h-3M9 3h6v4H9zM8 14l3 3 5-6',
 leave:'M4 5h16v16H4zM8 3v4M16 3v4M4 10h16M8 14h2M14 14h2M8 17h2M14 17h2',
 plan:'M4 5h16v16H4zM8 3v4M16 3v4M4 10h16M8 14h8M8 17h5',
 attendance:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 7v5l3 2',
 pay:'M4 6h16v14H4zM4 6l12-3v3M20 11h-6v4h6M16 13h.1',
 cert:'M5 3h9l5 5v13H5zM14 3v5h5M8 12h8M8 15h8M8 18h5',
 news:'M4 10v5h5l9 4V6l-9 4H4zM9 15l2 5H7l-2-5M21 10v5',
 settings:'M12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM10 3h4l.6 3 2 .9 2.6-1.4 2 3.4-2 2 .1 2.3 2 2-2 3.4-2.6-1.4-2 .9-.7 3h-4l-.7-3-2-.9-2.6 1.4-2-3.4 2-2-.1-2.3-2-2 2-3.4 2.6 1.4 2-.9z',
 staff:'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 21v-2a6.5 6.5 0 0 1 13 0v2M16 4a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 5v2',
 ledger:'M3.5 4.5H10a3 3 0 0 1 2 1 3 3 0 0 1 2-1h6.5v15H14a3 3 0 0 0-2 1 3 3 0 0 0-2-1H3.5zM12 5.5v15M6.5 9h3M14.5 9h3M6.5 13h3M14.5 13h3',
 retirement:'M5 3h10l4 4v14H5zM15 3v5h4M8 12h8M8 15h8M8 18h4',
 'pay-rates':'M5 3h14v18H5zM8 6h8v4H8zM8 14h1M12 14h1M16 14h.1M8 17.5h1M12 17.5h1M16 17.5h.1'
};
function portalMenuIcon(id){
  const ns='http://www.w3.org/2000/svg',icon=document.createElementNS(ns,'svg');
  icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('fill','none');icon.setAttribute('stroke','currentColor');
  icon.setAttribute('stroke-width','1.65');icon.setAttribute('stroke-linecap','round');icon.setAttribute('stroke-linejoin','round');
  icon.setAttribute('aria-hidden','true');icon.setAttribute('focusable','false');icon.classList.add('portal-menu-icon');
  const path=document.createElementNS(ns,'path');path.setAttribute('d',portalMenuPaths[id]);icon.append(path);
  return icon;
}
function mountPortalMenu(){
  const menu=get('menu');menu.replaceChildren();
  const groups=portalIsAdmin()?[...portalMenuGroups,{label:'관리자 전용',items:adminPortalMenus,admin:true}]:portalMenuGroups;
  for(const group of groups){
    const host=add(menu,'div');host.className='portal-menu-group'+(group.admin?' portal-menu-admin':'');
    host.setAttribute('role','group');host.setAttribute('aria-label',group.label);
    if(group.admin)add(host,'span','관리자 전용').className='portal-menu-section-label';
    for(const [id,label] of group.items){
      const b=button(host,'',()=>portalNavigate(id));b.dataset.page=id;
      b.append(portalMenuIcon(id));add(b,'span',label).className='portal-menu-label';
    }
  }
  if(typeof refreshReferenceBadge==='function')void refreshReferenceBadge();
}
async function portalNavigate(id,options={},{history:historyMode='push'}={}){
  if(!portalSession)return;
  const entry=portalMenus().find(m=>m[0]===id);
  if(!entry)throw Error('접근할 수 없는 메뉴입니다.');
  if(typeof closeAccountMenu==='function')closeAccountMenu();
  if(typeof portalHistoryRecord==='function')portalHistoryRecord(id,options,historyMode);
  for(const b of get('menu').querySelectorAll('button[data-page]')){
    const active=b.dataset.page===id;b.classList.toggle('active',active);
    if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  }
  get('message').textContent='';
  try{sessionStorage.setItem(portalPageKey,id);}catch{}
  await entry[2](options);
}
function statTiles(p,items){
  const host=add(p,'div');host.className='tiles';
  for(const [label,value] of items){const tile=add(host,'div');add(tile,'small',label);add(tile,'b',value);}
}
const leaveValue=value=>value==null?'미등록':Number(value).toLocaleString('ko-KR',{maximumFractionDigits:2})+'일';
async function leavePlans(){
  const p=panel('연차사용계획');
  add(p,'p','개인 연차 사용 예정일을 관리합니다. 연차 사용촉진 안내는 인사공지에서 확인할 수 있습니다.');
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
async function notices(options={}){return renderNotices(options);}
async function alerts(){
  const p=panel('알림센터');const [docs,news]=await Promise.all([rpc('hr_portal_documents'),rpc('hr_notices')]);
  const pending=docs.filter(d=>d.can_decide).length,unread=news.filter(n=>!n.is_read).length;
  if(pending)button(p,'결재 대기 '+pending+'건',()=>portalNavigate('inbox'));
  if(unread)button(p,'미확인 인사공지 '+unread+'건',()=>portalNavigate('news'));
  if(!pending&&!unread)add(p,'p','새 알림이 없습니다.');
}
