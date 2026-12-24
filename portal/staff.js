// Employee master: administrator-only UI, with reversible archive instead of destructive deletion.
const employeeColumns='id,employee_no,name,department_id,position_rank,hire_date,original_hire_date,promotion_date,termination_date,intended_role,archived_at,leave_management_applies';
async function staffList(scope='active',departments=employeeDepartments()){
  const filter=scope==='all'?'':scope==='archived'?'&archived_at=not.is.null':'&archived_at=is.null';
  const [employees,deps]=await Promise.all([list('employees','select='+employeeColumns+filter+'&order=position_rank.asc.nullslast,promotion_date.asc.nullslast,original_hire_date.asc.nullslast,employee_no.asc'),departments]);
  return orderEmployeesByDepartment(employees,employeeDepartmentLookup(deps));
}
const staffRoleLabel={super_admin:'최고관리자',admin:'관리자',employee:'일반사용자'};
const staffArchiveMessage={
  protected:'본인 또는 보호된 관리자 계정은 삭제·복원할 수 없습니다.',
  pending_documents:'진행 중인 결재 문서가 있습니다. 결재 종료 후 다시 시도하세요.',
  approval_route:'다른 직원의 기본 결재선에서 사용 중입니다. 해당 결재선을 먼저 변경하세요.',
  not_found:'직원 정보가 없습니다. 목록을 새로고침하세요.',
  already_archived:'이미 삭제된 직원입니다.',
  already_active:'이미 복원된 직원입니다.',
  role_conflict:'계정 권한이 변경되어 복원할 수 없습니다. 최고관리자에게 문의하세요.'
};
// Save the single eligibility field through the existing administrator-only employee policy.
function staffLeaveManagementControl(row,employee,pending,render,panel){
  const cell=add(row,'td'),select=add(cell,'select');
  select.className='staff-leave-management';
  select.add(new Option('적용','true'));select.add(new Option('미적용','false'));
  const known=typeof employee.leave_management_applies==='boolean';
  select.value=employee.termination_date?'false':known?String(employee.leave_management_applies):'';
  select.setAttribute('aria-label',employee.name+' 연차관리적용');
  select.title=employee.termination_date?'퇴직자는 연차관리대상에서 제외됩니다.':employee.archived_at?'삭제된 직원은 복원 후 변경할 수 있습니다.':'선택하면 즉시 저장되어 연차관리대장에 반영됩니다.';
  select.disabled=!!employee.archived_at||!!employee.termination_date||!known||pending.has(employee.id);
  select.onchange=async()=>{
    const before=employee.leave_management_applies,next=select.value==='true';
    if(!portalIsAdmin()||employee.archived_at||employee.termination_date||!known||pending.has(employee.id)||next===before){select.value=String(before);return;}
    pending.add(employee.id);select.disabled=true;
    get('message').textContent='연차관리적용 저장 중…';
    let message;
    try{
      const filters=new URLSearchParams({id:'eq.'+employee.id,archived_at:'is.null',termination_date:'is.null',leave_management_applies:'eq.'+before,select:'id,leave_management_applies'});
      const changed=await request('/rest/v1/employees?'+filters,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({leave_management_applies:next})});
      if(!Array.isArray(changed)||changed.length!==1||changed[0].id!==employee.id||changed[0].leave_management_applies!==next)throw Error('다른 사용자가 수정했거나 권한이 변경되었습니다. 목록을 새로고침해 주세요.');
      employee.leave_management_applies=next;
      message=employee.name+' · 연차관리 '+(next?'적용':'미적용')+' 저장 완료';
    }catch(e){message=e.message||'연차관리적용 변경에 실패했습니다.';}
    finally{
      pending.delete(employee.id);
      if(panel.isConnected){render();get('message').textContent=message;}
    }
  };
}
let staffView='active',staffSearch='';
async function master({retirementEmployeeNo=null}={}){
  if(!portalIsAdmin())throw Error('관리자 권한이 필요합니다.');
  const p=panel('임직원마스터');p.classList.add('employee-master');
  const departments=employeeDepartments();
  const [staff,deps,ranks,accounts]=await Promise.all([staffList('all',departments),departments,list('positions','select=rank,name&order=rank'),staffAccountRequest({action:'admin_status'}).catch(()=>null)]);
  const departmentName=employeeDepartmentLookup(deps);
  const accountMap=new Map((accounts||[]).map(a=>[a.employee_id,a]));
  if(!accounts)add(p,'p','계정 상태를 조회하지 못했습니다. 새로고침 후 다시 시도하세요.');
  const toolbar=add(p,'div');toolbar.className='staffTools staff-master-tools';
  const slabel=add(toolbar,'label','조회 조건'),scope=add(slabel,'select');
  for(const [v,t] of [['active','재직'],['retired','퇴직'],['archived','삭제된 직원'],['all','전체']])scope.add(new Option(t,v));
  scope.value=staffView;
  const label=add(toolbar,'label','검색'),search=add(label,'input');search.type='search';search.placeholder='사번 · 성명 · 부서 · 직급';search.value=staffSearch;
  button(toolbar,'신규 등록',()=>editEmployee(null,deps,ranks));
  button(toolbar,'새로고침',master).className='alt';
  const count=add(p,'p');count.className='staff-count';
  add(p,'p','퇴사 등록 시 연차관리대상에서 제외하고 기존 이력은 보존합니다. 퇴직자도 퇴직정산을 조회할 수 있습니다.').className='staff-count';
  const results=add(p,'div'),pendingEligibility=new Set();
  function render(){
    results.replaceChildren();
    const needle=staffSearch.trim().toLocaleLowerCase();
    const filtered=staff.filter(e=>{
      if(staffView==='active'&&(e.archived_at||e.termination_date&&e.termination_date<=todaySeoul())||staffView==='retired'&&(!e.termination_date||e.termination_date>todaySeoul())||staffView==='archived'&&!e.archived_at)return false;
      const terms=[e.employee_no,e.name,departmentName(e),ranks.find(r=>r.rank===e.position_rank)?.name].join(' ').toLocaleLowerCase();
      return !needle||terms.includes(needle);
    });
    count.textContent='검색 결과 '+filtered.length+'명 / '+staff.length+'명';
    const t=table(results,['No.','부서','사번','성명','직급','입사일','퇴사일','연차관리적용','권한','상태','계정 상태','관리']);t.classList.add('staff-order-table','staff-compact-table');
    for(const [index,e] of filtered.entries()){
      const row=t.insertRow(),state=e.archived_at?'삭제':e.termination_date?(e.termination_date<=todaySeoul()?'퇴직':'퇴직예정'):'재직';
      [String(index+1),departmentName(e),e.employee_no,e.name,ranks.find(r=>r.rank===e.position_rank)?.name,e.hire_date,e.termination_date].forEach(v=>add(row,'td',v||'—'));
      staffLeaveManagementControl(row,e,pendingEligibility,render,p);
      [staffRoleLabel[e.intended_role]||'—',state].forEach(v=>add(row,'td',v||'—'));
      const account=accountMap.get(e.id);
      add(row,'td',staffAccountLabels[account?.state]||'—');
      const actions=add(row.insertCell(),'div');actions.className='staff-actions';
      const protectedTarget=e.id===portalSession.id||e.intended_role==='super_admin'||portalSession.role==='admin'&&e.intended_role==='admin';
      if(!e.archived_at){
        button(actions,'수정',()=>editEmployee(e,deps,ranks)).className='alt';
        if(!protectedTarget)button(actions,e.termination_date?'퇴사일 수정':'퇴사 등록',()=>editRetirementDate(p,e)).className='alt staff-retirement-register';
        if(!protectedTarget)button(actions,'삭제',()=>archiveEmployee(e,true)).className='staff-remove';
        if(!e.termination_date&&account?.can_manage&&account.state!=='processing'&&account.state!=='inactive'){
          const active=['active','disabled'].includes(account.state);
          const actionLabel=active?'비밀번호 초기화':account.state==='unissued'?'인증키 발급':'인증키 재발급';
          button(actions,actionLabel,()=>issueStaffPin(e,active)).className='alt';
        }
      }else if(!protectedTarget)button(actions,'복원',()=>archiveEmployee(e,false)).className='alt';
      if(e.termination_date)button(actions,'퇴직정산',()=>openStaffRetirement(p,e.employee_no)).className='alt staff-retirement-settlement';
    }
    if(!filtered.length)add(results,'p','조건에 맞는 임직원이 없습니다.');
  }
  scope.onchange=()=>{staffView=scope.value;render();};
  search.oninput=()=>{staffSearch=search.value;render();};
  render();
  if(retirementEmployeeNo&&p.isConnected)await openStaffRetirement(p,retirementEmployeeNo);
}
async function archiveEmployee(employee,archive){
  if(!portalIsAdmin())throw Error('관리자 권한이 필요합니다.');
  const verb=archive?'삭제':'복원';
  const question=archive?'명부에서 삭제하고 연결된 계정의 접근을 중지합니다. 근태·결재·급여 이력은 보존되며 복원할 수 있습니다.':'명부로 복원합니다. 삭제 전 활성 상태였던 계정은 원래 권한으로 복원될 수 있습니다.';
  if(!confirm(employee.employee_no+' · '+employee.name+'\n'+question+'\n'+verb+'하시겠습니까?'))return;
  const result=await rpc('hr_staff_set_archived',{p_id:employee.id,p_archive:archive});
  if(result!==(archive?'archived':'restored'))throw Error(staffArchiveMessage[result]||'직원 상태를 변경하지 못했습니다.');
  await master();get('message').textContent=verb+'했습니다.';
}
function editEmployee(employee,deps,ranks){
  if(!portalIsAdmin())throw Error('관리자 권한이 필요합니다.');
  const isNew=!employee;
  const p=panel(isNew?'임직원 신규 등록':employee.employee_no+' · 인사정보 수정');p.classList.add('employee-editor');
  const f=add(p,'form');f.className='staffEdit';
  const fields={employee_no:'사번',name:'성명',department_id:'부서',position_rank:'직급',hire_date:'입사일',original_hire_date:'최초입사일',promotion_date:'최근승진일',leave_management_applies:'연차관리적용'};
  for(const [key,label] of Object.entries(fields)){
    const host=add(f,'label',label);
    const choices=key==='department_id'?deps.map(d=>[d.id,d.name]):key==='position_rank'?ranks.map(r=>[r.rank,r.name]):key==='leave_management_applies'?[['true','적용'],['false','미적용']]:null;
    const input=add(host,choices?'select':'input');
    if(choices){if(key!=='leave_management_applies')input.add(new Option('미지정',''));for(const [id,name] of choices)input.add(new Option(name,id));}
    else if(key==='employee_no'||key==='name'){input.type='text';input.maxLength=key==='employee_no'?6:80;if(key==='employee_no'){input.inputMode='numeric';input.pattern='[0-9]{6}';input.autocomplete='off';input.readOnly=!isNew;}}
    else input.type='date';
    if(key==='leave_management_applies'&&employee?.termination_date)input.disabled=true;
    input.name=key;input.value=key==='leave_management_applies'?String(employee?.termination_date?false:employee?.leave_management_applies??true):employee?.[key]??'';input.required=['employee_no','name','hire_date','leave_management_applies'].includes(key);
  }
  add(p,'p',isNew?'신규 직원은 일반사용자로 등록됩니다. 로그인 계정 활성화는 별도로 진행합니다.':'사번·권한·퇴사일은 이 화면에서 변경하지 않습니다. 퇴사일은 명부의 퇴사 등록 기능을 이용하세요.').className='staff-editor-note';
  add(p,'p','연차관리적용은 연차관리대장의 조회 대상만 변경합니다. 미적용으로 설정해도 기존 연차 이력은 보존됩니다.').className='staff-editor-note';
  const actions=add(f,'div');actions.className='staff-editor-actions';
  const save=add(actions,'button','저장');button(actions,'취소',master).className='alt';
  f.onsubmit=async event=>{
    event.preventDefault();save.disabled=true;get('message').textContent='';
    try{
      const values={};
      for(const key of Object.keys(fields)){let value=f.elements[key].value.trim()||null;if(key==='position_rank'&&value!==null)value=Number(value);if(key==='leave_management_applies'){if(value!=='true'&&value!=='false')throw Error('연차관리적용 여부를 선택하세요.');value=value==='true';}values[key]=value;}
      if(!/^\d{6}$/.test(values.employee_no||'')||!values.name||!values.hire_date)throw Error('사번 6자리, 성명, 입사일을 입력하세요.');
      if(employee?.termination_date&&values.hire_date>employee.termination_date)throw Error('입사일은 퇴사일보다 늦을 수 없습니다.');
      if(isNew){
        if(!values.original_hire_date)values.original_hire_date=values.hire_date;
        const duplicates=await list('employees','select=id&employee_no=eq.'+values.employee_no);
        if(duplicates.length)throw Error('이미 등록된 사번입니다. 삭제된 직원은 복원을 이용하세요.');
        const added=await request('/rest/v1/employees?select=id',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify(values)});
        if(added.length!==1)throw Error('신규 등록을 확인하지 못했습니다.');
        staffView='active';staffSearch='';
      }else{
        const patch={},filters=new URLSearchParams({id:'eq.'+employee.id,select:'id',archived_at:'is.null'});
        for(const key of Object.keys(fields)){
          if(key==='employee_no'||key==='leave_management_applies'&&employee.termination_date)continue;
          if(values[key]!==employee[key]){patch[key]=values[key];filters.set(key,employee[key]===null?'is.null':'eq.'+employee[key]);}
        }
        if(Object.keys(patch).length){
          const changed=await request('/rest/v1/employees?'+filters,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(patch)});
          if(changed.length!==1)throw Error('다른 사용자가 수정·삭제했거나 권한이 변경되었습니다. 목록에서 다시 열어 주세요.');
        }
      }
      await master();get('message').textContent=isNew?'등록했습니다.':'수정했습니다.';
    }catch(e){get('message').textContent=e.message;}finally{save.disabled=false;}
  };
}

const staffAccountLabels={active:'활성화 완료',disabled:'사용 중지',inactive:'이용 불가',unissued:'미발급',legacy:'기존 인증키',pin_issued:'인증키 발급',expired:'유효기간 만료',locked:'시도 제한',processing:'활성화 처리 중'};
function staffAccountRequest(body){return request('/functions/v1/hr-activate',{method:'POST',body:JSON.stringify(body)});}
async function issueStaffPin(employee,resetPassword){
  if(!portalIsAdmin())throw Error('관리자 권한이 필요합니다.');
  const notice=resetPassword?'기존 계정의 접근을 즉시 중지하고 새 인증키를 발급합니다. 기존 인사·급여·결재 이력은 보존됩니다.':'새 인증키는 24시간 동안 유효하며 기존 인증키는 폐기됩니다.';
  if(!confirm(employee.employee_no+' · '+employee.name+'\n'+notice+'\n본인에게 직접 전달할 인증키를 발급하시겠습니까?'))return;
  const result=await staffAccountRequest({action:'admin_issue',employee_id:employee.id,employee_no:employee.employee_no,reset:resetPassword});
  if(result?.status!=='issued'||!/^\d{6}$/.test(result.pin||'')){
    const messages={protected:'본인 또는 보호된 관리자 계정은 관리할 수 없습니다.',processing:'활성화 처리 중입니다. 잠시 후 다시 시도하세요.',state_changed:'계정 상태가 변경되었습니다. 새로고침하세요.',wait:'잠시 후 다시 발급해 주세요.',inactive:'퇴직·삭제된 직원은 발급할 수 없습니다.'};
    throw Error(messages[result?.status]||'인증키를 발급하지 못했습니다.');
  }
  const dialog=document.createElement('dialog');dialog.className='staff-pin-dialog';document.body.append(dialog);
  add(dialog,'h2',employee.employee_no+' · '+employee.name);
  add(dialog,'p','일회용 인증키 (24시간 유효)');
  const code=add(dialog,'strong',result.pin);code.style.cssText='display:block;font-size:30px;letter-spacing:5px;text-align:center;padding:12px;background:#e4f1ed;border-radius:5px;color:#14554c';
  add(dialog,'p','본인에게만 직접 전달하세요. 닫은 후에는 다시 조회할 수 없으며 필요하면 재발급하세요.');
  const controls=add(dialog,'div');controls.className='staff-actions';
  button(controls,'복사',async()=>{try{await navigator.clipboard.writeText(result.pin);get('message').textContent='인증키를 복사했습니다.';}catch{get('message').textContent='화면의 인증키를 직접 복사하세요.';}}).className='alt';
  button(controls,'닫기',()=>dialog.close());
  dialog.addEventListener('close',()=>{code.textContent='';dialog.remove();master().catch(e=>get('message').textContent=e.message);},{once:true});
  dialog.style.cssText='max-width:min(350px,90vw);border:1px solid #cedbd8;border-radius:8px;padding:20px;color:#17343b';
  dialog.showModal();
}
