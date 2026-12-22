// Home dashboard — only authenticated employee data, not demo values.
function dashboardCard(parent,{id,title,primaryLabel,rows,action}){
  const card=button(parent,'',action);card.className='home-card';card.dataset.destination=id;
  const heading=add(card,'span');heading.className='home-card-heading';
  add(heading,'strong',title);const arrow=add(heading,'span','›');arrow.className='home-card-arrow';arrow.setAttribute('aria-hidden','true');
  const metric=add(card,'span');metric.className='home-card-metric';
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
async function portalHome(){
  const p=panel('마이홈');p.classList.add('home-module');
  add(p,'p',portalSession.name+' · '+portalSession.employee_no+' · '+({super_admin:'최고관리자',admin:'관리자',employee:'일반사용자'}[portalSession.role]||portalSession.role)).className='home-identity';
  const month=todaySeoul().slice(0,7),monthLabel=month.slice(0,4)+'년 '+Number(month.slice(5))+'월';
  const cards=add(p,'div');cards.className='home-overview';
  let counts=null;
  const leaveCard=dashboardCard(cards,{id:'leave',title:'연차현황',primaryLabel:'잔여연차',rows:['기초연차','진행 중 연차 신청'],action:()=>portalNavigate('leave')});
  const attendanceCard=dashboardCard(cards,{id:'attendance',title:'근태현황',primaryLabel:'이번 달 근태 신청 진행',rows:[monthLabel+' 승인 근태신청','출퇴근 실적'],action:()=>portalNavigate('attendance')});
  const inboxCard=dashboardCard(cards,{id:'inbox',title:'내결재함',primaryLabel:'내가 결재할 문서',rows:['내 신청 진행','조회 범위'],action:()=>portalNavigate('inbox',{filter:counts?.toDecide?'pending':'mine'})});
  const [leaveResult,docsResult]=await Promise.allSettled([rpc('hr_my_leave'),rpc('hr_portal_documents')]);
  if(!p.isConnected)return;
  const leave=leaveResult.status==='fulfilled'&&Array.isArray(leaveResult.value)?leaveResult.value[0]:null;
  const leaveOK=leaveResult.status==='fulfilled'&&Array.isArray(leaveResult.value);
  counts=docsResult.status==='fulfilled'?dashboardDocumentCounts(docsResult.value,month):null;
  const balance=leaveOK?leaveValue(leave?.balance):'조회 실패';
  const opening=leaveOK?leaveValue(leave?.opening):'조회 실패';
  leaveCard.set(balance,[opening,dashboardCount(counts?.leavePending)],
    !leaveOK||!counts?'일부 자료 조회 실패':leave?.balance==null?'기초연차 미등록':counts.leavePending>0?'신청 진행 중':'연차현황 확인',!leaveOK||!counts||leave?.balance==null?'warn':'muted');
  attendanceCard.set(dashboardCount(counts?.attendancePending),[dashboardCount(counts?.attendanceApproved),'연계 대기'],
    !counts?'근태 신청 자료 조회 실패':'ERP 출퇴근 실적 연계 대기','warn');
  inboxCard.set(dashboardCount(counts?.toDecide),[dashboardCount(counts?.myPending),'본인 신청·결재 대상'],
    !counts?'결재 자료 조회 실패':counts.toDecide>0?'결재 처리 필요':counts.myPending>0?'내 신청 진행 중':'결재할 문서 없음',!counts?'warn':counts.toDecide>0?'action':'muted');
}
