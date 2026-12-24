const rpc=(name,data={})=>request('/rest/v1/rpc/'+name,{method:'POST',body:JSON.stringify(data)});
const certificateKinds=['재직증명서','경력증명서'];
const todaySeoul=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
function formField(parent,label,type){
  const host=add(parent,'label',label);
  return add(host,type);
}
function option(select,value,label=value){select.add(new Option(label,value));}
// A full eligible team can be displayed as one name without changing stored recipient IDs.
const referenceTeamNames=['관리팀','영업팀','생산팀'];
function referenceTeamCandidates(org,approvers,ownerId){
  const departments=Array.isArray(org?.departments)?org.departments:[],employees=Array.isArray(org?.employees)?org.employees:[];
  const excluded=new Set([ownerId,...approvers]);
  return referenceTeamNames.map(name=>{
    const ids=new Set(departments.filter(d=>String(d.name).replace(/\s+/g,'')===name).map(d=>d.id));
    let changed=true;
    while(changed){changed=false;for(const d of departments)if(ids.has(d.parent_id)&&!ids.has(d.id)){ids.add(d.id);changed=true;}}
    const people=[...new Set(employees.filter(e=>ids.has(e.department_id)&&e.can_approve&&!excluded.has(e.id)).map(e=>e.id))];
    return {name,ids:people};
  });
}
function referenceDisplayGroups(references,teams){
  const present=new Set(references),covered=new Set(),groups=[];
  for(const team of teams){
    if(team.ids.length&&team.ids.every(id=>present.has(id)&&!covered.has(id))){
      groups.push({team:team.name,ids:team.ids});team.ids.forEach(id=>covered.add(id));
    }
  }
  for(const id of references)if(!covered.has(id)){groups.push({team:null,ids:[id]});covered.add(id);}
  return groups;
}
function referenceGroupLabel(group,names){return group.team?group.team+' ('+group.ids.length+'명)':names.get(group.ids[0])||'미등록';}
async function routeDescription(parent,includeReferences=false){
  const [members,org]=await Promise.all([rpc(includeReferences?'hr_my_route_members':'hr_my_approval_route'),rpc('hr_organization')]);
  const route=includeReferences?members?.approvers:members;
  if(!Array.isArray(route))throw Error('결재선 정보를 조회할 수 없습니다.');
  const names=new Map((org?.employees||[]).map(e=>[e.id,e.name]));
  const line=add(parent,'p',portalSession.name+(route.length?' → '+route.map(id=>names.get(id)||'미등록').join(' → '):' · 결재선 미등록'));
  line.className='approval-line';
  if(includeReferences){
    const refs=members.references;if(!Array.isArray(refs))throw Error('참조자 정보를 조회할 수 없습니다.');
    const groups=referenceDisplayGroups(refs,referenceTeamCandidates(org,route,portalSession.id));
    const line=add(parent,'p','참조자 · '+(groups.length?groups.map(group=>referenceGroupLabel(group,names)).join(', '):'없음'));line.className='reference-preview';
  }
  return route;
}
async function attendanceApply({draft=null}={}){
  const p=panel('근태신청');p.classList.add('documents-module');
  const form=add(p,'form');form.className='fields attendance-form';
  const attendance=formField(form,'근태 종류','select');
  attendance.parentElement.classList.add('attendance-kind-field');
  attendanceKinds.forEach(({code,kind,label})=>option(attendance,kind,code+' '+label));
  const from=formField(form,'시작일(From)','input'),to=formField(form,'종료일(To)','input');
  for(const field of [from,to]){field.type='date';field.required=true;}
  const info=add(form,'div');info.className='range-info';
  const count=add(info,'strong'),hint=add(info,'small','근무달력에 따라 실제 신청일을 확인하세요.');
  const choices=add(info,'div');choices.className='date-options';
  const range=dateRangeController(from,to,choices,count,()=>attendanceKindUnit(attendance.value));
  const leaveNotice=add(form,'div');leaveNotice.className='route-preview';leaveNotice.setAttribute('role','status');leaveNotice.hidden=true;
  const reasonHost=add(form,'div');reasonHost.className='attendance-reason';
  const reasonHead=add(reasonHost,'div');reasonHead.className='attendance-reason-head';
  const reasonLabel=add(reasonHead,'label','사유');reasonLabel.htmlFor='attendance-reason-input';
  const presets=add(reasonHead,'div');presets.className='attendance-reason-presets';
  presets.setAttribute('role','group');presets.setAttribute('aria-label','자주 사용하는 사유');
  const reason=add(reasonHost,'textarea');reason.id='attendance-reason-input';reason.rows=3;reason.required=true;reason.maxLength=500;
  const presetButtons=['개인사유','병원진료'].map(value=>{
    const chip=add(presets,'button',value);chip.type='button';chip.className='attendance-reason-chip';
    chip.setAttribute('aria-pressed','false');
    chip.onclick=()=>{
      if(reason.value!==value){reason.value=value;reason.dispatchEvent(new Event('input',{bubbles:true}));}
    };
    return chip;
  });
  const syncReasonPresets=()=>presetButtons.forEach(chip=>chip.setAttribute('aria-pressed',String(chip.textContent===reason.value.trim())));
  reason.addEventListener('input',syncReasonPresets);
  const routeHost=add(form,'div');routeHost.className='route-preview';
  add(routeHost,'strong','결재선');
  if(draft){attendance.value=draft.kind;from.value=draft.from;to.value=draft.to;reason.value=draft.reason;range.redraw();}
  syncReasonPresets();
  // Keep the internal ERP attendance kinds unchanged; derive only the default reason.
  const halfDayReason=()=>attendance.value==='오전 반차'?'오전반차':attendance.value==='오후 반차'?'오후반차':'';
  let autoHalfDayReason=halfDayReason()===reason.value?reason.value:'';
  attendance.addEventListener('change',()=>{
    const next=halfDayReason();
    // When leaving a half-day type, clear only its untouched default, not a custom reason.
    const value=next||(autoHalfDayReason&&reason.value===autoHalfDayReason?'':reason.value);
    autoHalfDayReason=next;
    if(reason.value!==value){reason.value=value;reason.dispatchEvent(new Event('input',{bubbles:true}));}
  });
  const route=await routeDescription(routeHost,true);
  routeHost.prepend(button(routeHost,'결재선 · 참조자 편집',()=>approvalRouteEditor('apply',{draft:{kind:attendance.value,from:from.value,to:to.value,reason:reason.value,selected:range.selected()}})));
  const submit=add(form,'button','근태 상신');
  let requestKey=crypto.randomUUID(),version=0,quoteVersion=0,busy=false,calendarReady=false,leaveReady=false,restoredDates=draft?.selected??null;
  const needsLeave=()=>['02','17','22'].includes(attendanceKinds.find(k=>k.kind===attendance.value)?.code);
  const updateSubmit=()=>{submit.disabled=busy||!calendarReady||!route.length||!range.selected().length||!leaveReady;};
  async function checkLeave(){
    const seq=++quoteVersion,days=range.selected();
    leaveReady=!needsLeave();leaveNotice.hidden=!needsLeave();updateSubmit();
    if(!needsLeave())return;
    if(!calendarReady||!days.length){leaveNotice.textContent='신청일을 선택하면 신청가능 연차를 확인합니다.';return;}
    const needed=days.length*attendanceKindUnit(attendance.value);
    leaveNotice.textContent='신청가능 연차 확인 중…';
    try{
      const result=await rpc('hr_my_leave_application_capacity',{p_first_date:days[0]});
      if(seq!==quoteVersion||!p.isConnected)return;
      const q=Array.isArray(result)?result[0]:result;
      if(!q||q.capacity_state!=='ready'){
        leaveNotice.textContent=q?.capacity_state==='opening_required'?'기초연차 미등록 · 관리자에게 문의하세요.':q?.capacity_state==='closed_period'?'마감된 연차 기간은 신청할 수 없습니다.':'신청가능 연차를 확인할 수 없습니다.';
        return;
      }
      if(q.available_days==null||q.confirmed_balance==null||q.pending_days==null)throw Error('missing balance');
      const available=Number(q.available_days),confirmed=Number(q.confirmed_balance),pending=Number(q.pending_days);
      if(![available,confirmed,pending].every(Number.isFinite)||available<0||pending<0)throw Error('invalid balance');
      leaveReady=needed<=available;
      leaveNotice.textContent='확정잔여 '+confirmed+'일 · 결재 중 '+pending+'일 · 신청가능 '+available+'일 · 신청 '+needed+'일'+(leaveReady?'':' · 잔여연차 부족');
    }catch(e){if(seq===quoteVersion){leaveReady=false;leaveNotice.textContent='연차 잔액 조회 실패 · 다시 선택해 주세요.';}}
    finally{if(seq===quoteVersion)updateSubmit();}
  }
  form.oninput=()=>{requestKey=crypto.randomUUID();};
  async function updateCalendar(){
    const seq=++version;
    calendarReady=false;leaveReady=false;++quoteVersion;leaveNotice.hidden=!needsLeave();leaveNotice.textContent='신청일을 확인하고 있습니다.';updateSubmit();
    if(!calendarDates(from.value,to.value).length){hint.textContent='기간을 확인하세요.';return;}
    hint.textContent='근무달력 확인 중';
    try{
      const days=await rpc('hr_workdays',{p_from:from.value,p_to:to.value});
      if(seq!==version||!p.isConnected)return;
      const map=new Map(days.map(d=>[d.work_date,d]));
      const boxes=Array.from(choices.querySelectorAll('input'));
      if(!boxes.length||boxes.some(b=>!map.has(b.value)))throw Error('달력 누락');
      for(const b of boxes){
        const day=map.get(b.value),weekday=new Date(b.value+'T00:00:00Z').getUTCDay();
        const weekend=weekday===0||weekday===6,eligible=day.is_workday===true&&!weekend;
        b.checked=eligible&&(!restoredDates||restoredDates.includes(b.value));b.disabled=!eligible;
        b.parentElement.lastChild.textContent=b.value+' · '+(weekend?'주말 (ERP 등록 제외)':day.label);
        b.onchange=()=>{range.summarize();requestKey=crypto.randomUUID();void checkLeave();};
      }
      restoredDates=null;
      choices.hidden=boxes.length===1&&boxes[0].checked;
      range.summarize();calendarReady=true;
      hint.textContent='등록된 근무달력 기준 · 토·일요일 및 휴무일 제외';
      await checkLeave();
    }catch(e){if(seq===version)hint.textContent='근무달력을 조회하지 못했습니다. 날짜를 다시 선택하세요.';}
  }
  from.addEventListener('change',updateCalendar);to.addEventListener('change',updateCalendar);
  attendance.addEventListener('change',()=>{requestKey=crypto.randomUUID();void updateCalendar();});
  form.onsubmit=async event=>{
    event.preventDefault();
    if(!calendarReady||!leaveReady||busy||!route.length||!range.selected().length||!reason.value.trim())return;
    busy=true;submit.disabled=true;
    try{
      await rpc('hr_submit_range',{p_key:requestKey,p_kind:'근태',p_dates:range.selected(),p_description:reason.value.trim(),p_attendance:attendance.value});
      await portalNavigate('inbox');get('message').textContent='근태를 상신했습니다.';
    }catch(e){get('message').textContent='상신할 수 없습니다. 결재선·잔여연차·신청일(중복·휴무일)·사유를 확인하세요.';if(needsLeave())await checkLeave();}
    finally{busy=false;updateSubmit();}
  };
  await updateCalendar();
}
async function certificateApply(){
  const p=panel('제증명서');p.classList.add('documents-module');
  const form=add(p,'form');form.className='fields attendance-form';
  const kind=formField(form,'증명서 종류','select');certificateKinds.forEach(k=>option(kind,k));
  const date=formField(form,'신청일','input');date.type='date';date.value=todaySeoul();date.required=true;
  const reason=formField(form,'용도 및 제출처','textarea');reason.parentElement.className='attendance-reason';reason.required=true;reason.maxLength=500;
  const routeHost=add(form,'div');routeHost.className='route-preview';add(routeHost,'strong','결재선');
  const route=await routeDescription(routeHost);
  button(routeHost,'결재선 편집',()=>approvalRouteEditor('cert'));
  const submit=add(form,'button','발급 신청');submit.disabled=!route.length;
  let key=crypto.randomUUID();form.oninput=()=>{key=crypto.randomUUID();};
  form.onsubmit=async event=>{
    event.preventDefault();submit.disabled=true;
    try{await rpc('hr_submit_range',{p_key:key,p_kind:kind.value,p_dates:[date.value],p_description:reason.value.trim(),p_attendance:null});await portalNavigate('cert');get('message').textContent='증명서를 상신했습니다.';}
    catch(e){get('message').textContent='증명서 신청 정보를 확인하세요.';}
    finally{submit.disabled=!route.length;}
  };
  add(p,'h2','내 발급 신청');
  renderDocumentTable(p,(await rpc('hr_portal_documents')).filter(d=>d.is_owner&&certificateKinds.includes(d.category)),()=>portalNavigate('cert'));
}
async function approvalInbox({filter:initialFilter='all'}={}){
  const p=panel('전자결재함');p.classList.add('documents-module');
  const [docs,refResponse]=await Promise.all([rpc('hr_portal_documents'),rpc('hr_reference_inbox').then(value=>({value})).catch(()=>({value:null}))]);
  const refs=Array.isArray(refResponse.value)?refResponse.value:null;
  const filter=formField(p,'조회 구분','select');
  for(const [value,label] of [['all','전체'],['pending','결재 대기'],['mine','내 신청'],['attendance','근태'],['reference','참조문서'],['reference-unread','미확인 참조']])option(filter,value,label);
  filter.value=['all','pending','mine','attendance','reference','reference-unread'].includes(initialFilter)?initialFilter:'all';
  const result=add(p,'div');
  function draw(){
    result.replaceChildren();
    if(filter.value.startsWith('reference')){if(!refs){add(result,'p','참조문서를 조회하지 못했습니다. 다시 조회해 주세요.');return;}renderReferenceInbox(result,refs,filter.value==='reference-unread',()=>portalNavigate('inbox',{filter:filter.value}));return;}
    const visible=docs.filter(d=>({all:true,pending:d.can_decide,mine:d.is_owner,attendance:d.category==='근태'})[filter.value]);
    renderDocumentTable(result,visible,()=>portalNavigate('inbox',{filter:filter.value}));
    if(filter.value==='all'&&refs?.length){add(result,'h2','참조문서');renderReferenceInbox(result,refs,false,()=>portalNavigate('inbox',{filter:filter.value}));}
  }
  filter.onchange=draw;draw();
}
function renderDocumentTable(p,docs,refresh){
  if(!docs.length){add(p,'p','조회된 문서가 없습니다.');return;}
  const headings=['신청자','기간','구분','사유 / 용도','상태','처리'];
  const fields=['owner','period','kind','reason','status'];
  const t=table(p,headings);t.classList.add('document-list-table');t.setAttribute('role','table');
  t.parentElement.classList.add('document-list-scroll');
  t.tBodies[0].setAttribute('role','rowgroup');
  const header=t.rows[0];header.className='document-list-header';header.setAttribute('role','row');
  for(const th of header.cells){th.scope='col';th.setAttribute('role','columnheader');}
  for(const d of docs){
    const row=t.insertRow();row.className='document-list-row';row.setAttribute('role','row');
    const values=[d.owner_name+' · '+d.owner_no,selectedPeriod(d.work_dates),d.kind,d.description,[d.status,d.erp_status].filter(Boolean).join(' · ')];
    values.forEach((v,i)=>{
      const cell=add(row,'td');cell.dataset.field=fields[i];cell.setAttribute('role','cell');
      const label=add(cell,'span',headings[i]);label.className='document-cell-label';label.setAttribute('aria-hidden','true');
      const value=add(cell,'span',v||'—');value.className='document-cell-value';
      if(fields[i]==='status')value.dataset.status=d.status;
    });
    const actions=row.insertCell();actions.className='document-list-actions';actions.setAttribute('role','cell');
    if(d.can_decide)for(const [label,approve] of [['승인',true],['반려',false]])button(actions,label,async()=>{await rpc('hr_decide',{p_id:d.id,p_approve:approve});await refresh();}).dataset.documentAction=approve?'approve':'reject';
    if(d.can_cancel)button(actions,'취소',async()=>{
      const reason=prompt('취소 사유를 입력하세요.');
      if(reason===null)return;
      if(!reason.trim()||reason.length>500)throw Error('취소 사유를 1~500자로 입력하세요.');
      await rpc('hr_cancel_request',{p_id:d.id,p_reason:reason.trim()});await refresh();
    }).dataset.documentAction='cancel';
    if(d.can_print)button(actions,'출력',()=>printApprovedCertificate(d.id,refresh)).dataset.documentAction='print';
  }
}
async function printApprovedCertificate(id,refresh){
  const [c]=await rpc('hr_certificate',{p_id:id});
  if(!c)throw Error('출력 권한을 확인하세요.');
  const sheet=panel(c.kind);
  for(const [label,value] of [['문서번호',c.document_no],['성명',c.name],['사번',c.employee_no],['입사일',c.hire_date],['퇴사일',c.termination_date],['용도 및 제출처',c.purpose],['최종승인일',c.approved_at?.slice(0,10)]])if(value)add(sheet,'p',label+'　'+value);
  sheet.classList.add('printMe');document.body.classList.add('printing');
  try{window.print();}finally{document.body.classList.remove('printing');await refresh();}
}
