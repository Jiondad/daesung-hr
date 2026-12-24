'use strict';
// Registered retirement is the first day no longer employed, matching the server actor check.
const staffRetirementMessages={
  protected:'본인 또는 보호된 관리자 계정은 퇴직 처리할 수 없습니다.',
  pending_documents:'진행 중인 결재 문서가 있습니다. 먼저 종료하거나 정리하세요.',
  approval_route:'다른 직원의 기본 결재선에 포함되어 있습니다. 결재선을 먼저 변경하세요.',
  approved_after_retirement:'퇴사일 이후 승인된 근태가 있습니다. 먼저 해당 기록을 확인하세요.',
  not_found:'직원 정보를 확인할 수 없습니다. 목록을 새로고침하세요.',
  state_changed:'다른 관리자가 퇴사일을 수정했습니다. 새로고침하세요.',
  invalid_date:'입사일 이후부터 오늘까지의 퇴사일을 입력하세요.'
};
function validStaffRetirementDate(hire,date,today){
  try{
    retirementDate(hire);retirementDate(date);retirementDate(today);
    return date>hire&&date<=today;
  }catch{return false;}
}
async function openStaffRetirement(host,number){
  if(!portalIsAdmin())throw Error('관리자 권한이 필요합니다.');
  const rows=await rpc('hr_retirement_settlement_summary',{p_employee_no:number});
  if(!host.isConnected)return;
  if(!Array.isArray(rows)||rows.length!==1||rows[0].employee_no!==number)throw Error('퇴직정산 자료를 확인하지 못했습니다.');
  host.querySelector('.staff-retirement-panel-host')?.remove();
  const target=add(host,'div');target.className='staff-retirement-panel-host';
  const open=retirementSettlementPanel(target,rows,todaySeoul());open(number);
}
function editRetirementDate(host,employee){
  if(!portalIsAdmin())throw Error('관리자 권한이 필요합니다.');
  host.querySelector('.staff-retirement-editor')?.remove();
  const box=add(host,'section');box.className='retirement-panel staff-retirement-editor';
  const heading=add(box,'div');heading.className='retirement-panel-heading';
  add(heading,'h2',(employee.termination_date?'퇴사일 수정':'퇴사 등록')+' · '+employee.name+' ('+employee.employee_no+')');
  const close=button(heading,'닫기',()=>box.remove());close.className='alt';
  add(box,'p','퇴사일은 재직하지 않는 첫날입니다. 마지막 재직일은 퇴사일 하루 전으로 정산에 적용됩니다.').className='retirement-note';
  add(box,'p','저장 즉시 연차관리대상 제외 및 계정 사용 중지 처리됩니다. 기존 연차·근태·결재·급여 이력은 보존되며, 정산 금액은 자동 지급하지 않습니다. 예정 퇴사는 실제 퇴사일에 등록하세요.').className='retirement-note';
  const form=add(box,'form');form.className='retirement-form';
  const grid=add(form,'div');grid.className='retirement-fields';
  const h=add(grid,'label','입사일');const hire=add(h,'input');hire.type='date';hire.readOnly=true;hire.value=employee.hire_date;
  const d=add(grid,'label','퇴사일');const date=add(d,'input');date.type='date';date.required=true;date.min=employee.hire_date;date.max=todaySeoul();date.value=employee.termination_date||todaySeoul();
  const lastLabel=add(grid,'label','마지막 재직일');const last=add(lastLabel,'input');last.type='date';last.readOnly=true;
  const hint=add(form,'p');hint.className='retirement-note';hint.setAttribute('role','status');
  const confirmLabel=add(form,'label');confirmLabel.className='retirement-confirm';
  const confirmed=add(confirmLabel,'input');confirmed.type='checkbox';confirmed.required=true;
  add(confirmLabel,'span','퇴사일과 연차관리대상 제외, 계정 중지 처리를 확인했습니다.');
  const actions=add(form,'div');actions.className='retirement-actions';
  const save=add(actions,'button','퇴사일 저장');save.type='submit';
  function update(){
    confirmed.checked=false;
    if(!validStaffRetirementDate(employee.hire_date,date.value,todaySeoul())){last.value='';hint.textContent=staffRetirementMessages.invalid_date;save.disabled=true;return;}
    const day=retirementDate(date.value);day.setUTCDate(day.getUTCDate()-1);last.value=day.toISOString().slice(0,10);hint.textContent='퇴직정산 기준일: '+last.value;save.disabled=false;
  }
  date.oninput=update;update();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(!host.isConnected||!form.reportValidity()||!validStaffRetirementDate(employee.hire_date,date.value,todaySeoul())||!confirmed.checked)return;
    save.disabled=true;close.disabled=true;date.disabled=true;confirmed.disabled=true;
    try{
      const result=await rpc('hr_register_retirement',{p_id:employee.id,p_date:date.value,p_expected_date:employee.termination_date||null});
      if(result!=='registered')throw Error(staffRetirementMessages[result]||'퇴사 등록에 실패했습니다.');
      if(host.isConnected){
        staffView='retired';staffSearch='';
        get('message').textContent='퇴사일 저장 완료 · 연차관리대상 제외';
        try{await master({retirementEmployeeNo:employee.employee_no});get('message').textContent='퇴사일 저장 완료 · 연차관리대상 제외';}
        catch{get('message').textContent='퇴사일은 저장되었습니다. 새로고침 후 퇴직정산을 열어 주세요.';}
      }
    }catch(err){if(host.isConnected)hint.textContent=err.message;}
    finally{save.disabled=false;close.disabled=false;date.disabled=false;confirmed.disabled=false;}
  };
  box.scrollIntoView({block:'start',behavior:'smooth'});date.focus();
}
if(typeof module!=='undefined'&&module.exports)module.exports={validStaffRetirementDate,staffRetirementMessages};
