'use strict';
// The selected fiscal year is independent of the current-year retirement calculation.
function annualOpeningYearControl(host,year){
  const bar=add(host,'form');bar.className='annual-opening-year';
  const label=add(bar,'label','회계연도 ');
  const input=add(label,'input');input.type='number';input.min='2026';input.max='2100';input.step='1';input.required=true;input.value=year;input.setAttribute('aria-label','조회 회계연도');
  const search=add(bar,'button','조회');search.type='submit';
  bar.onsubmit=async event=>{event.preventDefault();if(!bar.reportValidity())return;try{await ledger(Number(input.value));}catch(e){get('message').textContent=e.message;}};
}
function annualOpeningEditor(host,year){
  const box=add(host,'section');box.className='annual-opening-editor';box.hidden=true;
  const header=add(box,'div');header.className='annual-opening-heading';
  const title=add(header,'h2','기초연차 수정');
  button(header,'닫기',()=>{box.hidden=true;}).className='alt';
  const form=add(box,'form');form.className='annual-opening-form';
  const label=add(form,'label','기초연차 (일)');
  const amount=add(label,'input');amount.type='number';amount.min='0';amount.max='999999.99';amount.step='0.01';amount.required=true;
  const reasonLabel=add(form,'label','수정 사유');
  const reason=add(reasonLabel,'input');reason.type='text';reason.maxLength=500;reason.required=true;
  const save=add(form,'button','저장');save.type='submit';
  const note=add(box,'p','해당 연도의 기초연차만 수정합니다. 이미 사용·예약된 연차보다 부족하게 변경할 수 없습니다.');
  note.className='annual-opening-note';
  let selected=null;
  form.onsubmit=async e=>{
    e.preventDefault();
    if(!selected||!form.reportValidity()||!reason.value.trim())return;
    save.disabled=true;
    try{
      await request('/rest/v1/rpc/hr_save_annual_leave_opening',{method:'POST',body:JSON.stringify({p_employee_no:selected.employee_no,p_year:year,p_days:Number(amount.value),p_expected_days:selected.opening==null?null:Number(selected.opening),p_reason:reason.value.trim()})});
      if(host.isConnected){await ledger(year);get('message').textContent='기초연차가 저장되었습니다.';}
    }catch(err){get('message').textContent='저장하지 못했습니다. 이미 사용·예약된 일수, 입력값, 권한을 확인하고 다시 조회해 주세요.';}
    finally{save.disabled=false;}
  };
  return employee=>{
    selected=employee;title.textContent=year+'년 기초연차 · '+employee.name+' ('+employee.employee_no+')';
    amount.value=employee.opening??'';reason.value='';box.hidden=false;box.scrollIntoView({block:'nearest'});amount.focus();
  };
}
