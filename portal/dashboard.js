// Home dashboard — only authenticated employee data, not demo values.
function dashboardCard(parent,{id,title,primaryLabel,rows,action}){
  const card=button(parent,'',action);card.className='home-card';card.dataset.destination=id;
  const top=add(card,'span');top.className='home-card-top';
  const heading=add(top,'span');heading.className='home-card-heading';
  add(heading,'strong',title);const arrow=add(heading,'span','›');arrow.className='home-card-arrow';arrow.setAttribute('aria-hidden','true');
  const metric=add(top,'span');metric.className='home-card-metric';
  add(metric,'small',primaryLabel);const value=add(metric,'b','조회 중');
  const details=add(card,'span');details.className='home-card-details';
  const values=rows.map(label=>{const line=add(details,'span');line.className='home-card-row';add(line,'span',label);return add(line,'b','조회 중');});
  const state=add(card,'span','조회 중');state.className='home-card-state';state.dataset.tone='muted';
  return {
    set(primary,secondary,status,tone='muted'){
      value.textContent=primary;values.forEach((v,i)=>v.textContent=secondary[i]??'—');state.textContent=status;state.dataset.tone=tone;
    }
  };
}
const dashboardCount=n=>Number.isInteger(n)?n.toLocaleString('ko-KR')+'건':'조회 실패';
function dashboardDocumentCounts(docs,month){
  if(!Array.isArray(docs))return null;
  const own=docs.filter(d=>d.is_owner),attendance=own.filter(d=>d.category==='근태');
  const monthAttendance=attendance.filter(d=>Array.isArray(d.work_dates)&&d.work_dates.some(date=>typeof date==='string'&&date.startsWith(month+'-')));
  const isLeave=d=>typeof d.kind==='string'&&(/연차|반차/.test(d.kind));
  return {
    leavePending:attendance.filter(d=>d.status==='진행'&&isLeave(d)).length,
    attendancePending:monthAttendance.filter(d=>d.status==='진행').length,
    attendanceApproved:monthAttendance.filter(d=>d.status==='승인').length,
    toDecide:docs.filter(d=>d.can_decide).length,
    myPending:own.filter(d=>d.status==='진행').length
  };
}
// Shortcuts and work lists. Their badges are supplied by the same scoped RPCs as the destination pages.
function dashboardPanel(parent,title,wide=false,action=null){
  const section=add(parent,'section');section.className='home-list-panel'+(wide?' home-list-wide':'');
  const head=add(section,'div');head.className='home-list-heading';add(head,'h2',title);
  if(action)button(head,'전체보기',action).className='home-list-more';
  const list=add(section,'div');list.className='home-list';
  return list;
}
function dashboardRow(parent,title,action,initial='조회 중'){
  const row=button(parent,'',action);row.className='home-list-row';
  const label=add(row,'span',title);label.className='home-list-label';
  const meta=add(row,'span');meta.className='home-list-meta';
  const status=add(meta,'span',initial);status.className='home-list-status';
  const arrow=add(meta,'span','›');arrow.className='home-list-arrow';arrow.setAttribute('aria-hidden','true');
  return {set(text,tone='muted'){status.textContent=text;status.dataset.tone=tone;}};
}
const dashboardArray=result=>result?.status==='fulfilled'&&Array.isArray(result.value)?result.value:null;
function dashboardNoticeList(parent,news){
  parent.replaceChildren();
  if(!Array.isArray(news)){add(parent,'p','인사공지를 조회하지 못했습니다.').className='home-list-empty';return;}
  if(!news.length){add(parent,'p','등록된 인사공지가 없습니다.').className='home-list-empty';return;}
  const recent=news.slice().sort((a,b)=>String(b.published_at||'').localeCompare(String(a.published_at||''))).slice(0,3);
  for(const n of recent){
    const date=String(n.published_at||'').slice(0,10);
    const row=dashboardRow(parent,n.title||'인사공지',()=>portalNavigate('news',{noticeId:n.id}));
    row.set([n.is_read===false?'미확인':'',date].filter(Boolean).join(' · ')||'보기',n.is_read===false?'action':'muted');
  }
}
async function portalHome(){
  const p=panel('마이홈');p.classList.add('home-module');
  add(p,'p',portalSession.name+' · '+portalSession.employee_no+' · '+({super_admin:'최고관리자',admin:'관리자',employee:'일반사용자'}[portalSession.role]||portalSession.role)).className='home-identity';
  const today=todaySeoul(),month=today.slice(0,7),year=Number(month.slice(0,4)),monthLabel=year+'년 '+Number(month.slice(5))+'월';
  const cards=add(p,'div');cards.className='home-overview';
  let counts=null;
  const leaveCard=dashboardCard(cards,{id:'leave',title:'연차현황',primaryLabel:'잔여연차',rows:['기초연차','진행 중 연차 신청'],action:()=>portalNavigate('leave')});
  const attendanceCard=dashboardCard(cards,{id:'attendance',title:'근태현황',primaryLabel:'이번 달 근태 신청 진행',rows:[monthLabel+' 승인 근태신청','출퇴근 실적'],action:()=>portalNavigate('attendance')});
  const inboxCard=dashboardCard(cards,{id:'inbox',title:'내결재함',primaryLabel:'내가 결재할 문서',rows:['내 신청 진행','조회 범위'],action:()=>portalNavigate('inbox',{filter:counts?.toDecide?'pending':'mine'})});

  if(typeof mountPushSettings==='function')void mountPushSettings(p,{compact:true});
  const work=add(p,'div');work.className='home-work-grid';
  const tasks=dashboardPanel(work,'나의 할 일');
  const planRow=dashboardRow(tasks,'연차사용계획',()=>portalNavigate('plan'));
  const noticeRow=dashboardRow(tasks,'미확인 인사공지',()=>portalNavigate('news'));
  const approvalRow=dashboardRow(tasks,'결재할 문서',()=>portalNavigate('inbox',{filter:'pending'}));
  const referenceRow=dashboardRow(tasks,'미확인 참조 알림',()=>portalNavigate('inbox',{filter:'reference-unread'}));
  const documents=dashboardPanel(work,'내 문서');
  dashboardRow(documents,'월별 급여명세서',()=>portalNavigate('pay'),'조회');
  const certRow=dashboardRow(documents,'재직·경력증명서 발급',()=>portalNavigate('cert'));
  dashboardRow(documents,'월별 근태 조회',()=>portalNavigate('attendance'),monthLabel);
  const recent=dashboardPanel(work,'최근 인사공지',true,()=>portalNavigate('news'));
  add(recent,'p','조회 중').className='home-list-empty';
  const [leaveResult,docsResult,newsResult,plansResult,nextPlansResult,referenceResult]=await Promise.allSettled([
    rpc('hr_my_leave'),rpc('hr_portal_documents'),rpc('hr_notices'),
    rpc('hr_my_leave_plans',{p_year:year}),rpc('hr_my_leave_plans',{p_year:year+1}),rpc('hr_reference_unread')
  ]);
  if(!p.isConnected)return;
  const leave=leaveResult.status==='fulfilled'&&Array.isArray(leaveResult.value)?leaveResult.value[0]:null;
  const leaveOK=leaveResult.status==='fulfilled'&&Array.isArray(leaveResult.value);

  const docs=dashboardArray(docsResult),news=dashboardArray(newsResult),plans=dashboardArray(plansResult),nextPlans=dashboardArray(nextPlansResult);
  counts=dashboardDocumentCounts(docs,month);
  const unread=news===null?null:news.filter(n=>n.is_read===false).length;
  const futurePlans=plans===null||nextPlans===null?null:[...plans,...nextPlans].filter(n=>typeof n.planned_date==='string'&&n.planned_date>=today).length;
  const canPrint=docs===null?null:docs.filter(n=>n.is_owner&&n.can_print&&['재직증명서','경력증명서'].includes(n.category)).length;
  planRow.set(futurePlans===null?'조회 실패':futurePlans>0?dashboardCount(futurePlans):leaveOK&&Number(leave?.balance)>0?'미등록':'예정 없음',futurePlans===null?'warn':futurePlans===0&&leaveOK&&Number(leave?.balance)>0?'action':'muted');
  noticeRow.set(dashboardCount(unread),unread===null?'warn':unread>0?'action':'muted');
  const referenceCount=referenceResult.status==='fulfilled'&&['number','string'].includes(typeof referenceResult.value)&&Number.isSafeInteger(Number(referenceResult.value))&&Number(referenceResult.value)>=0?Number(referenceResult.value):null;
  referenceRow.set(dashboardCount(referenceCount),referenceCount===null?'warn':referenceCount>0?'action':'muted');
  approvalRow.set(dashboardCount(counts?.toDecide),!counts?'warn':counts.toDecide>0?'action':'muted');
  certRow.set(canPrint===null?'조회 실패':'출력 가능 '+dashboardCount(canPrint),canPrint===null?'warn':canPrint>0?'action':'muted');
  dashboardNoticeList(recent,news);
  const balance=leaveOK?leaveValue(leave?.balance):'조회 실패';
  const opening=leaveOK?leaveValue(leave?.opening):'조회 실패';
  leaveCard.set(balance,[opening,dashboardCount(counts?.leavePending)],
    !leaveOK||!counts?'일부 자료 조회 실패':leave?.balance==null?'기초연차 미등록':counts.leavePending>0?'신청 진행 중':'연차현황 확인',!leaveOK||!counts||leave?.balance==null?'warn':'muted');
  attendanceCard.set(dashboardCount(counts?.attendancePending),[dashboardCount(counts?.attendanceApproved),'연계 대기'],
    !counts?'근태 신청 자료 조회 실패':'ERP 출퇴근 실적 연계 대기','warn');
  inboxCard.set(dashboardCount(counts?.toDecide),[dashboardCount(counts?.myPending),'본인 신청·결재 대상'],
    !counts?'결재 자료 조회 실패':counts.toDecide>0?'결재 처리 필요':counts.myPending>0?'내 신청 진행 중':'결재할 문서 없음',!counts?'warn':counts.toDecide>0?'action':'muted');
}
