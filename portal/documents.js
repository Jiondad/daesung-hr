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
  const form=add(p,'form');form.className='fields attendance-form certificate-apply-form';
  const kind=formField(form,'증명서 종류','select');kind.name='certificate_kind';certificateKinds.forEach(k=>option(kind,k));
  const date=formField(form,'신청일','input');date.type='date';date.name='request_date';date.value=todaySeoul();date.required=true;
  const birth=formField(form,'생년월일','input');birth.type='date';birth.name='birth_date';birth.min='1900-01-01';birth.max=todaySeoul();birth.required=true;birth.autocomplete='bday';
  const address=formField(form,'주소','input');address.type='text';address.name='address';address.required=true;address.maxLength=300;address.autocomplete='street-address';address.parentElement.className='certificate-wide-field';address.placeholder='도로명 주소 및 상세주소';
  const duties=formField(form,'직무내용 (선택)','textarea');duties.name='duties';duties.rows=2;duties.maxLength=300;duties.parentElement.className='certificate-wide-field';duties.placeholder='담당 업무 · 제출처에서 요구하는 경우 입력';
  const reason=formField(form,'용도 및 제출처','textarea');reason.name='purpose';reason.parentElement.className='attendance-reason';reason.required=true;reason.maxLength=500;reason.rows=2;
  let birthEdited=false,addressEdited=false;
  birth.addEventListener('input',()=>{birthEdited=true;});address.addEventListener('input',()=>{addressEdited=true;});
  const defaults=rpc('hr_my_certificate_profile').then(rows=>{
    if(!p.isConnected||!Array.isArray(rows))return;
    const profile=rows[0];
    if(!birthEdited&&!birth.value&&profile?.birth_date)birth.value=profile.birth_date;
    if(!addressEdited&&!address.value&&profile?.address)address.value=profile.address;
  }).catch(()=>{/* Manual application entry remains available if the profile is unavailable. */});
  const routeHost=add(form,'div');routeHost.className='route-preview';add(routeHost,'strong','결재선');
  const [route]=await Promise.all([routeDescription(routeHost),defaults]);
  button(routeHost,'결재선 편집',()=>approvalRouteEditor('cert'));
  const submit=add(form,'button','발급 신청');submit.disabled=!route.length;
  let key=crypto.randomUUID();form.oninput=()=>{key=crypto.randomUUID();};
  form.onsubmit=async event=>{
    event.preventDefault();submit.disabled=true;
    try{await rpc('hr_submit_certificate',{p_key:key,p_kind:kind.value,p_date:date.value,p_purpose:reason.value.trim(),p_birth_date:birth.value,p_address:address.value.trim(),p_duties:duties.value.trim()||null});await portalNavigate('cert');get('message').textContent='증명서를 상신했습니다.';}
    catch(e){get('message').textContent='상신하지 못했습니다. 결재선과 생년월일·주소·용도를 확인해 주세요.';}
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
    if(certificateKinds.includes(d.category)&&(d.can_decide||d.is_owner&&!d.can_print))button(actions,'상세',()=>showCertificateApplication(d)).dataset.documentAction='details';
  }
}
/* Certificates use approved owner-only source data. Missing ERP fields remain blank
   rather than synthesizing personal details, job duties or an official seal. */
function certificateIsoDate(value){
  if(typeof value!=='string')return '';
  if(/^\d{4}-\d{2}-\d{2}$/.test(value))return value;
  const parsed=new Date(value);
  return Number.isNaN(parsed.getTime())?'':new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(parsed);
}
function certificateDateLabel(value){return certificateIsoDate(value).replaceAll('-','. ');}
function certificateKoreanDate(value){
  const iso=certificateIsoDate(value);if(!iso)return '—';
  const [y,m,d]=iso.split('-');return y+'년 '+Number(m)+'월 '+Number(d)+'일';
}
const certificateCompanyProfile={name:'(주)대성스틸',businessNo:'125-81-34996',representative:'임영빈',address:'경기도 평택시 포승읍 포승공단순환로 373 (주)대성스틸',phone:'031-682-9102',issuerDepartment:'관리팀',issuerName:null,issuerPhone:'031-682-9102'};
function certificateText(value){return value==null||String(value).trim()===''?'—':String(value).replace(/\s+/g,' ').trim();}
function certificateNumber(c){
  const date=certificateIsoDate(c.approved_at).replaceAll('-','');
  const key=String(c.document_no||'').replaceAll('-','');
  return date&&/^[0-9a-f]{32}$/i.test(key)?'DS-'+date+'-'+key.slice(0,12).toUpperCase():certificateText(c.document_no);
}
// Encode only the same document number printed on the page. All rendering is local;
// neither the number nor employee information is sent to a QR service.
function certificateNumberQr(number){
  if(typeof qrcode!=='function')throw Error('문서번호 QR코드를 생성할 수 없습니다. 새로고침 후 다시 시도해 주세요.');
  const code=qrcode(0,'M');
  const alpha=/^[0-9A-Z $%*+./:-]+$/.test(number);
  if(!alpha)qrcode.stringToBytes=qrcode.stringToBytesFuncs['UTF-8'];
  code.addData(number,alpha?'Alphanumeric':'Byte');
  code.make();
  const count=code.getModuleCount(),quiet=4,scale=8;
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=(count+2*quiet)*scale;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#000';
  for(let row=0;row<count;row++)for(let col=0;col<count;col++)
    if(code.isDark(row,col))ctx.fillRect((col+quiet)*scale,(row+quiet)*scale,scale,scale);
  const img=document.createElement('img');
  img.className='certificate-qr';img.alt='문서번호 QR코드';
  img.width=canvas.width;img.height=canvas.height;
  img.src=canvas.toDataURL('image/png');
  return img;
}
async function certificateOrganization(){
  const [org,ranks]=await Promise.all([rpc('hr_organization').catch(()=>null),list('positions','select=rank,name').catch(()=>[])]);
  const employee=org?.employees?.find(e=>e.id===portalSession.id);
  if(!employee)return {};
  return {department:org.departments?.find(d=>d.id===employee.department_id)?.name,
    position:ranks.find(r=>Number(r.rank)===Number(employee.position_rank))?.name};
}
function renderCertificateSheet(host,c,details={}){
  if(!certificateKinds.includes(c.kind)||!certificateIsoDate(c.approved_at)||!certificateIsoDate(c.hire_date))throw Error('증명서 발급 정보를 확인하세요.');
  const issue=certificateIsoDate(c.approved_at),hire=certificateIsoDate(c.hire_date);
  const last=certificateIsoDate(c.termination_date);
  const retired=!!last&&last<=issue;
  const career=c.kind==='경력증명서';
  if(!career&&retired)throw Error('발급일 기준 퇴직자는 경력증명서를 발급해 주세요.');
  const end=retired?last:issue;
  const docNumber=certificateNumber(c),qr=c.document_no?certificateNumberQr(docNumber):null;
  const root=add(host,'article');root.className='certificate-sheet';
  root.setAttribute('aria-label',c.kind+' 출력 양식');
  const top=add(root,'div');top.className='certificate-top';
  const logo=add(top,'img');logo.className='certificate-logo';logo.src='daesung_logo.webp';logo.alt='대성스틸';
  // Resolve the same logo asset when this renderer is exercised from a fixture.
  const script=document.querySelector('script[src*="documents.js"]');
  if(script)logo.src=new URL('daesung_logo.webp',script.src).href;
  logo.width=590;logo.height=275;
  const identification=add(top,'div');identification.className='certificate-identification';
  const number=add(identification,'div');number.className='certificate-number';
  add(number,'span','문서번호');add(number,'strong',docNumber);
  if(qr)identification.append(qr);
  const title=add(root,'h2',c.kind);title.className='certificate-title';
  const table=add(root,'table');table.className='certificate-data';
  table.setAttribute('aria-label','증명 대상자 정보');
  const cols=add(table,'colgroup');['label','value','label','value'].forEach(cls=>add(cols,'col').className='certificate-col-'+cls);
  const body=add(table,'tbody');
  function row(pairs){
    const tr=add(body,'tr');
    for(const [label,value] of pairs){
      const th=add(tr,'th',label);th.scope='row';
      const td=add(tr,'td',certificateText(value));if(pairs.length===1)td.colSpan=3;if(String(value||'').length>220)td.dataset.long='true';
    }
    return tr;
  }
  row([['성명',c.name],['생년월일',certificateDateLabel(c.birth_date)]]);
  row([['주소',c.address]]);
  row([['소속',c.department_name||details.department],['직급',c.position_name||details.position]]);
  row([['입사일',certificateDateLabel(hire)],[career?'퇴사일':'재직상태',career?(retired?certificateDateLabel(last):'재직 중'):'재직 중']]);
  row([[career?'경력기간':'재직기간',certificateDateLabel(hire)+' ~ '+certificateDateLabel(end)+(retired?'':' (현재 재직 중)')]]);
  if(c.include_duties===true)row([['담당업무',c.duties]]);
  row([['용도 및 제출처',c.purpose]]);
  const confirmation=add(root,'div');confirmation.className='certificate-confirmation';
  const statement=add(confirmation,'div');statement.className='certificate-statement';
  add(statement,'p',career?'위 사람의 상기 경력사항이 사실임을 증명합니다.':'위 사람은 발급일 현재 당사에 재직하고 있음을 증명합니다.');
  const issueDate=add(statement,'p',certificateKoreanDate(issue));issueDate.className='certificate-date';
  const issuer=add(confirmation,'div');issuer.className='certificate-issuer';
  const name=add(issuer,'div');name.className='certificate-issuer-name';
  add(name,'strong',certificateCompanyProfile.name);add(name,'span','대표이사  '+certificateText(certificateCompanyProfile.representative));
  const seal=add(issuer,'div','직인');seal.className='certificate-seal';seal.setAttribute('aria-label','회사 직인 날인란');
  const company=add(root,'div');company.className='certificate-company';
  const companyLine=add(company,'div');companyLine.className='certificate-company-line';
  const facts=['사업자등록번호 '+certificateText(certificateCompanyProfile.businessNo)];
  if(certificateCompanyProfile.issuerDepartment)facts.push('발급부서 '+certificateCompanyProfile.issuerDepartment);
  if(certificateCompanyProfile.issuerName)facts.push('담당자 '+certificateCompanyProfile.issuerName);
  facts.push('대표전화 '+certificateText(certificateCompanyProfile.phone));
  for(const fact of facts)add(companyLine,'span',fact);
  if(certificateCompanyProfile.issuerPhone&&certificateCompanyProfile.issuerPhone!==certificateCompanyProfile.phone)
    add(company,'p','발급 문의 '+certificateCompanyProfile.issuerPhone);
  add(company,'p','회사 주소 '+certificateText(certificateCompanyProfile.address));
  // Keep the full internal identifier attached to the document; do not repeat it on paper.
  root.dataset.documentId=String(c.document_no||'');
  return root;
}
async function printApprovedCertificate(id,refresh){
  const [c]=await rpc('hr_certificate_v2',{p_id:id});
  if(!c)throw Error('출력 권한을 확인하세요.');
  const details=c.department_name&&c.position_name?{}:await certificateOrganization();
  const sheet=panel(c.kind);sheet.classList.add('certificate-module','printMe');
  const tools=add(sheet,'div');tools.className='certificate-tools';
  button(tools,'목록으로',refresh).className='alt';
  const print=button(tools,'인쇄 / PDF',async()=>{
    if(!sheet.isConnected)return;
    const paper=sheet.querySelector('.certificate-sheet');
    if(!paper)throw Error('증명서 양식을 다시 불러와 주세요.');
    const logo=paper.querySelector('.certificate-logo'),qr=paper.querySelector('.certificate-qr');
    if(logo&&!logo.complete)await logo.decode().catch(()=>{});
    if(c.document_no){
      if(!qr)throw Error('문서번호 QR코드를 확인할 수 없습니다.');
      await qr.decode().catch(()=>{throw Error('문서번호 QR코드를 불러올 수 없습니다.');});
      if(!qr.naturalWidth)throw Error('문서번호 QR코드를 불러올 수 없습니다.');
    }
    document.body.classList.add('printing','certificate-printing');
    try{window.print();}finally{document.body.classList.remove('printing','certificate-printing');}
  });
  print.classList.add('certificate-print');
  const absent=[['생년월일',c.birth_date],['주소',c.address],['소속',c.department_name||details.department],['직급',c.position_name||details.position],['사업자등록번호',certificateCompanyProfile.businessNo],['대표자명',certificateCompanyProfile.representative],['회사 주소',certificateCompanyProfile.address],['대표전화',certificateCompanyProfile.phone],['발급부서',certificateCompanyProfile.issuerDepartment],['담당자',certificateCompanyProfile.issuerName],['발급 문의',certificateCompanyProfile.issuerPhone],...(c.include_duties===true?[['담당업무',c.duties]]:[])].filter(([,v])=>!v).map(([name])=>name);
  const note=add(sheet,'p',absent.length?'미등록·미연계 항목('+absent.join(', ')+')은 — 로 표시됩니다. 대외 제출 전 정보 확인 및 회사 직인 날인이 필요합니다.':'대외 제출 전 회사 직인 날인이 필요합니다.');
  note.className='certificate-preview-note';note.setAttribute('role','status');
  renderCertificateSheet(sheet,c,details);
}

async function showCertificateApplication(doc){
  const [c]=await rpc('hr_certificate_application',{p_id:doc.id});
  const dialog=document.createElement('dialog');dialog.className='certificate-detail-dialog';
  document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  add(dialog,'h2',doc.kind+' 신청 상세');
  const fields=add(dialog,'dl');fields.className='certificate-detail-fields';
  const rows=[['신청자',doc.owner_name],['생년월일',c?certificateDateLabel(c.birth_date):null],['주소',c?.address],['소속',c?.department_name],['직급',c?.position_name],['직무내용',c?.duties],['용도 및 제출처',doc.description]];
  for(const [label,value] of rows){add(fields,'dt',label);add(fields,'dd',certificateText(value));}
  if(!c)add(dialog,'p','이전 신청 건은 추가 인적사항이 등록되지 않았습니다.').className='certificate-detail-note';
  const tools=add(dialog,'div');tools.className='certificate-detail-actions';
  button(tools,'닫기',()=>dialog.close()).className='alt';
  dialog.showModal();
}
