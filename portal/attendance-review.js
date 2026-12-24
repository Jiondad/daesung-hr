// Monthly attendance report: keep review and print state together with the loaded snapshot.
const attendanceNumber=value=>value===null||value===undefined||value===''||!Number.isFinite(Number(value))?'—':Number(value).toLocaleString('ko-KR',{maximumFractionDigits:3});
// Keep authoritative ERP values untouched. All displayed durations are integer
// tenths of an hour; late/early/out are rounded to the nearest half-hour (display only).
const attendanceHourFields=['late_minutes','early_minutes','out_minutes','overtime_hours','overnight_hours','night_hours','special_15_hours','special_20_hours','special_25_hours'];
function attendanceHourTenths(value,minutes=false){
  if(value===null||value===undefined||value===''||!Number.isFinite(Number(value))||Number(value)<0)return null;
  const n=Number(value);
  return minutes?Math.round(n/30)*5:Math.round(n*10+1e-9);
}
const attendanceHourText=tenths=>tenths===null?'—':(tenths/10).toFixed(1);
function attendanceConfirmation(state,at){
  const names={confirmed:'확인완료',changed:'재확인 필요',unconfirmed:'미확인'};
  const stamp=at?new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'short'}).format(new Date(at)):'';
  return {label:names[state]||'미확인',stamp};
}
function attendanceClock(v){
  const m=typeof v==='string'&&/^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(v);
  if(!m||Number(m[1])>24||Number(m[2])>59||(Number(m[1])===24&&Number(m[2])!==0))return '—';
  return m[1].padStart(2,'0')+':'+m[2];
}
function renderAttendanceReport(host,review,person,employeeNo,month){
  host.replaceChildren();
  const report=add(host,'div');report.className='attendance-report';
  const heading=add(report,'div');heading.className='attendance-report-head';
  const info=add(heading,'div');info.className='attendance-report-info';
  add(info,'h2','사원별 월간 근태현황').className='attendance-print-title';
  add(info,'h2',person+' · '+month);
  add(info,'p','사번 '+employeeNo+' · '+month.replace('-','년 ')+'월');
  const status=review.confirmation||{};
  const confirmed=attendanceConfirmation(status.state,status.confirmed_at);
  const meta=add(info,'div');meta.className='attendance-confirmation '+(status.state||'unconfirmed');
  add(meta,'strong',confirmed.label);if(confirmed.stamp)add(meta,'span',(status.state==='changed'?'이전 확인 ':'')+confirmed.stamp);
  const sums=add(heading,'div');sums.className='attendance-summaries';
  const s=review.summary||{};
  function summary(label,value,detail){
    const item=add(sums,'div');item.className='attendance-summary';
    add(item,'span',label);add(item,'strong',value);add(item,'small',detail);
  }
  summary('연차',attendanceNumber(s.annual_days)+'일','승인분 · 예정 포함');
  const t=table(report,['일자','요일','근태상황','출근','퇴근','지각','조퇴','외출','연장','철야','심야','1.5특근','2.0특근','2.5특근']);
  t.className='attendance-day-table';
  const colgroup=document.createElement('colgroup');
  for(const width of [4,4,16,6,6,6,6,6,7,7,7,8,8,9]){const col=document.createElement('col');col.style.width=width+'%';colgroup.append(col);}
  t.insertBefore(colgroup,t.firstChild);
  const totals=attendanceHourFields.map(()=>0),known=attendanceHourFields.map(()=>0);
  for(const d of review.days){
    const day=new Date(d.work_date+'T00:00:00Z').getUTCDay(),r=t.insertRow();
    r.className=day===0||(!d.is_workday&&day!==6)?'day-off':day===6?'saturday':'';
    const vals=[d.work_date.slice(8),'일월화수목금토'[day],d.approved_kinds.join(' · ')||d.calendar_label,attendanceClock(d.clock_in),attendanceClock(d.clock_out)];
    for(const v of vals)add(r,'td',v);
    attendanceHourFields.forEach((key,index)=>{
      const raw=d[key],tenths=attendanceHourTenths(raw,index<3);
      const cell=add(r,'td',attendanceHourText(tenths));
      if(tenths!==null){
        known[index]++;totals[index]+=tenths;
        if(index<3&&Number(raw)%30!==0)cell.title='원천 '+raw+'분 · 30분 단위 반올림 표시';
      }
    });
  }
  const footer=t.createTFoot(),totalRow=footer.insertRow();totalRow.className='attendance-total-row';
  const totalLabel=add(totalRow,'th','합계');totalLabel.colSpan=5;totalLabel.scope='row';
  totals.forEach((value,index)=>{
    const cell=add(totalRow,'td',attendanceHourText(known[index]?value:null));
    cell.title=known[index]+' / '+review.days.length+'일 등록';
  });
  // Use the same displayed daily values as the footer. Missing ERP data is not zero.
  function hourSummary(label,key,detail){
    const index=attendanceHourFields.indexOf(key),days=known[index];
    const value=days?attendanceHourText(totals[index])+'시간':'—';
    const state=days===0?'미연계':days<review.days.length?'일부 실적':'월 합계';
    summary(label,value,detail?detail+' · '+state:state);
  }
  hourSummary('연장','overtime_hours','');
  hourSummary('특근','special_15_hours','1.5특근만');
  const notes=add(report,'div');notes.className='attendance-report-notes';
  add(notes,'p','연차 1일, 오전·오후 반차 각 0.5일, 반반차 0.25일 · 해당월 승인분(예정 포함).');
  add(notes,'p','지각·조퇴·외출은 30분 단위 반올림 표시. 단위: 시간, 합계는 일별 표시값의 합산이며 원천 실적은 변경하지 않습니다.');
  add(notes,'p','—는 원천 실적 미제공, 0.0은 표시값 0시간입니다. 미제공 자료는 합계 제외.');
  if(known.some(n=>n<review.days.length))add(notes,'p','일부 또는 전체 ERP 실적 미연계: 본인확인은 현재 조회된 내역에 대해서만 기록됩니다.');
  return report;
}
function setAttendancePrintMode(panel,active){
  document.documentElement.classList.toggle('attendance-printing-root',active);
  document.body.classList.toggle('printing',active);
  document.body.classList.toggle('attendance-printing',active);
  panel.classList.toggle('printMe',active);
}
async function monthlyAttendance(){
  const p=panel('사원별 월간 근태현황');p.classList.add('monthly-attendance');
  const toolbar=add(p,'div');toolbar.className='staffTools attendance-toolbar';
  let target=portalSession.id,month=todaySeoul().slice(0,7),person=portalSession.name,employeeNo=portalSession.employee_no;
  let rev=0,review=null,confirming=false;
  if(portalIsAdmin()){
    const employees=await staffList('all');
    if(!p.isConnected)return;
    const select=formField(toolbar,'사원','select');
    for(const e of employees)option(select,e.id,e.employee_no+' · '+e.name+(e.archived_at?' (삭제)':''));
    select.value=target;
    select.onchange=()=>{target=select.value;const e=employees.find(e=>e.id===target);person=e?.name||'';employeeNo=e?.employee_no||'';draw();};
  }
  const monthField=formField(toolbar,'조회년월','input');monthField.type='month';monthField.value=month;
  const nav=add(toolbar,'div');nav.className='attendance-month-nav';
  function shift(n){const [y,m]=month.split('-').map(Number);month=new Date(Date.UTC(y,m-1+n,1)).toISOString().slice(0,7);monthField.value=month;draw();}
  button(nav,'이전 월',()=>shift(-1)).className='alt';button(nav,'다음 월',()=>shift(1)).className='alt';
  const actions=add(toolbar,'div');actions.className='attendance-actions';
  const check=add(actions,'button','본인확인');check.type='button';
  const print=add(actions,'button','인쇄 / PDF');print.type='button';print.className='alt';
  const result=add(p,'div');result.className='attendance-result';
  function syncActions(){
    check.hidden=target!==portalSession.id;
    const done=review?.confirmation?.state==='confirmed';
    check.textContent=done?'확인완료':review?.confirmation?.state==='changed'?'본인확인 (재확인)':'본인확인';
    check.disabled=!review||confirming||done||month>todaySeoul().slice(0,7)||target!==portalSession.id;
    print.disabled=!review||confirming;
    if(month>todaySeoul().slice(0,7))check.title='미래 월은 확인할 수 없습니다.';
    else check.title='현재 조회된 해당 월 근태내역을 본인이 확인합니다.';
  }
  print.onclick=()=>{
    if(!review)return;
    setAttendancePrintMode(p,true);
    try{window.print();}finally{setAttendancePrintMode(p,false);}
  };
  check.onclick=async()=>{
    if(check.disabled||target!==portalSession.id||!review)return;
    const seq=rev,selectedMonth=month;
    const fingerprint=review.fingerprint;
    if(!window.confirm(selectedMonth+'의 현재 조회된 근태내역을 본인 확인하시겠습니까? ERP 미연계 항목은 확인 범위에 포함되지 않습니다.'))return;
    confirming=true;syncActions();get('message').textContent='';
    try{
      await rpc('hr_confirm_monthly_attendance',{p_month:selectedMonth+'-01',p_fingerprint:fingerprint});
      if(seq===rev&&p.isConnected){await draw();get('message').textContent='본인확인이 저장되었습니다.';}
    }catch(e){
      if(seq===rev&&p.isConnected){await draw();get('message').textContent='본인확인을 저장하지 못했습니다. 최신 근태내역을 확인한 후 다시 시도하세요.';}
    }finally{confirming=false;if(p.isConnected)syncActions();}
  };
  monthField.onchange=()=>{if(monthField.value){month=monthField.value;draw();}};
  async function draw(){
    const seq=++rev;review=null;syncActions();result.replaceChildren();add(result,'p','조회 중');
    try{
      const data=await rpc('hr_monthly_attendance_review',{p_employee:target,p_month:month+'-01'});
      if(seq!==rev||!p.isConnected)return;
      if(!Array.isArray(data?.days)||!data.days.length)throw Error('조회 자료 없음');
      renderAttendanceReport(result,data,person,employeeNo,month);
      review=data;syncActions();
    }catch(e){if(seq===rev&&p.isConnected){review=null;syncActions();result.replaceChildren();add(result,'p','근태현황을 조회하지 못했습니다.');}}
  }
  await draw();
}
