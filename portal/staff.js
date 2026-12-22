// Employee master: administrator-only UI, with reversible archive instead of destructive deletion.
const employeeColumns='id,employee_no,name,department_id,position_rank,hire_date,original_hire_date,promotion_date,termination_date,intended_role,archived_at';
function staffList(scope='active'){
  const filter=scope==='all'?'':scope==='archived'?'&archived_at=not.is.null':'&archived_at=is.null';
  return list('employees','select='+employeeColumns+filter+'&order=position_rank.asc.nullslast,promotion_date.asc.nullslast,original_hire_date.asc.nullslast,employee_no.asc');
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
let staffView='active',staffSearch='';
async function master(){
  if(!portalIsAdmin())throw Error('관리자 권한이 필요합니다.');
  const p=panel('임직원마스터');p.classList.add('employee-master');
  const [staff,deps,ranks]=await Promise.all([staffList('all'),list('departments','select=id,name&order=name'),list('positions','select=rank,name&order=rank')]);
  const toolbar=add(p,'div');toolbar.className='staffTools staff-master-tools';
  const slabel=add(toolbar,'label','조회 조건'),scope=add(slabel,'select');
  for(const [v,t] of [['active','삭제 제외'],['archived','삭제된 직원'],['all','전체']])scope.add(new Option(t,v));
  scope.value=staffView;
  const label=add(toolbar,'label','검색'),search=add(label,'input');search.type='search';search.placeholder='사번 · 성명 · 부서 · 직급';search.value=staffSearch;
  button(toolbar,'신규 등록',()=>editEmployee(null,deps,ranks));
  button(toolbar,'새로고침',master).className='alt';
  const count=add(p,'p');count.className='staff-count';
  const results=add(p,'div');
  function render(){
    results.replaceChildren();
    const needle=staffSearch.trim().toLocaleLowerCase();
    const filtered=staff.filter(e=>{
      if(staffView==='active'&&e.archived_at||staffView==='archived'&&!e.archived_at)return false;
      const terms=[e.employee_no,e.name,deps.find(d=>d.id===e.department_id)?.name,ranks.find(r=>r.rank===e.position_rank)?.name].join(' ').toLocaleLowerCase();
      return !needle||terms.includes(needle);
    });
    count.textContent='검색 결과 '+filtered.length+'명 / '+staff.length+'명';
    const t=table(results,['사번','성명','부서','직급','입사일','권한','상태','관리']);
    for(const e of filtered){
      const row=t.insertRow(),state=e.archived_at?'삭제':e.termination_date&&e.termination_date<=todaySeoul()?'퇴직':'재직';
      [e.employee_no,e.name,deps.find(d=>d.id===e.department_id)?.name,ranks.find(r=>r.rank===e.position_rank)?.name,e.hire_date,staffRoleLabel[e.intended_role]||'—',state].forEach(v=>add(row,'td',v||'—'));
      const actions=row.insertCell();actions.className='staff-actions';
      const protectedTarget=e.id===portalSession.id||e.intended_role==='super_admin'||portalSession.role==='admin'&&e.intended_role==='admin';
      if(!e.archived_at){
        button(actions,'수정',()=>editEmployee(e,deps,ranks)).className='alt';
        if(!protectedTarget)button(actions,'삭제',()=>archiveEmployee(e,true)).className='staff-remove';
      }else if(!protectedTarget)button(actions,'복원',()=>archiveEmployee(e,false)).className='alt';
    }
    if(!filtered.length)add(results,'p','조건에 맞는 임직원이 없습니다.');
  }
  scope.onchange=()=>{staffView=scope.value;render();};
  search.oninput=()=>{staffSearch=search.value;render();};
  render();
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
  const fields={employee_no:'사번',name:'성명',department_id:'부서',position_rank:'직급',hire_date:'입사일',original_hire_date:'최초입사일',promotion_date:'최근승진일',termination_date:'퇴사일'};
  for(const [key,label] of Object.entries(fields)){
    const host=add(f,'label',label);
    const choices=key==='department_id'?deps.map(d=>[d.id,d.name]):key==='position_rank'?ranks.map(r=>[r.rank,r.name]):null;
    const input=add(host,choices?'select':'input');
    if(choices){input.add(new Option('미지정',''));for(const [id,name] of choices)input.add(new Option(name,id));}
    else if(key==='employee_no'||key==='name'){input.type='text';input.maxLength=key==='employee_no'?6:80;if(key==='employee_no'){input.inputMode='numeric';input.pattern='[0-9]{6}';input.autocomplete='off';input.readOnly=!isNew;}}
    else input.type='date';
    input.name=key;input.value=employee?.[key]??'';input.required=['employee_no','name','hire_date'].includes(key);
  }
  add(p,'p',isNew?'신규 직원은 일반사용자로 등록됩니다. 로그인 계정 활성화는 별도로 진행합니다.':'사번과 권한은 이 화면에서 변경하지 않습니다.').className='staff-editor-note';
  const actions=add(f,'div');actions.className='staff-editor-actions';
  const save=add(actions,'button','저장');button(actions,'취소',master).className='alt';
  f.onsubmit=async event=>{
    event.preventDefault();save.disabled=true;get('message').textContent='';
    try{
      const values={};
      for(const key of Object.keys(fields)){let value=f.elements[key].value.trim()||null;if(key==='position_rank'&&value!==null)value=Number(value);values[key]=value;}
      if(!/^\d{6}$/.test(values.employee_no||'')||!values.name||!values.hire_date)throw Error('사번 6자리, 성명, 입사일을 입력하세요.');
      if(values.termination_date&&values.termination_date<values.hire_date)throw Error('퇴사일은 입사일 이후여야 합니다.');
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
          if(key==='employee_no')continue;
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
