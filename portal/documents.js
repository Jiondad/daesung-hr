const rpc=(name,data={})=>request('/rest/v1/rpc/'+name,{method:'POST',body:JSON.stringify(data)});
async function documents(){
  const p=panel('근태 · 제증명 결재');p.classList.add('documents-module');
  const form=add(p,'form');form.className='fields attendance-form';
  const kind=add(add(form,'label','신청 구분'),'select');
  ['근태','재직증명서','경력증명서'].forEach(k=>kind.add(new Option(k,k)));
  const attendanceLabel=add(form,'label','근태 종류');const attendance=add(attendanceLabel,'select');
  ['연차휴가','보건휴가','사외근무','교육/훈련','오전 반차','오후 반차'].forEach(k=>attendance.add(new Option(k,k)));
  kind.onchange=()=>{attendanceLabel.hidden=kind.value!=='근태';};
  const date=add(add(form,'label','시작일(From)'),'input');date.type='date';date.required=true;
  const endLabel=add(form,'label','종료일(To)');const end=add(endLabel,'input');end.type='date';end.required=true;
  const options=add(form,'div');options.className='range-info';const amount=add(options,'strong');add(options,'small','실제 사용일을 확인하고 휴무일·공휴일은 선택 해제하세요.');const choices=add(options,'div');choices.className='date-options';
  const range=dateRangeController(date,end,choices,amount,()=>attendance.value.includes('반차')?0.5:1);
  attendance.onchange=range.summarize;
  kind.onchange=()=>{const isAttendance=kind.value==='근태';attendanceLabel.hidden=!isAttendance;endLabel.hidden=!isAttendance;options.hidden=!isAttendance;end.required=isAttendance;};
  const reasonLabel=add(form,'label','사유 / 증명서 용도·제출처');reasonLabel.className='attendance-reason';
  const detail=add(reasonLabel,'textarea');detail.rows=3;
  detail.required=true;detail.maxLength=500;
  const submit=add(form,'button','상신');
  let key=crypto.randomUUID();form.oninput=()=>{key=crypto.randomUUID();};
  form.onsubmit=async event=>{
    event.preventDefault();submit.disabled=true;
    try{
      const days=kind.value==='근태'?range.selected():[date.value];
      if(!days.length)throw Error('사용일자를 선택하세요.');
      await rpc('hr_submit_range',{p_key:key,p_kind:kind.value,p_dates:days,p_description:detail.value,p_attendance:kind.value==='근태'?attendance.value:null});
      await documents();get('message').textContent='상신했습니다.';
    }catch(e){get('message').textContent='상신하지 못했습니다. 결재선 등록 상태와 신청 내역을 확인하세요.';}
    finally{submit.disabled=false;}
  };
  const docs=await rpc('hr_documents_range');
  const t=table(p,['기준일','신청 구분','내용','상태','처리']);
  for(const d of docs){
    const row=t.insertRow();[selectedPeriod(d.work_dates),d.kind,d.description,d.status].forEach(v=>add(row,'td',v));
    const actions=row.insertCell();
    if(d.can_decide)for(const [label,approve] of [['승인',true],['반려',false]])button(actions,label,async()=>{
      await rpc('hr_decide',{p_id:d.id,p_approve:approve});await documents();
    });
    if(d.can_print)button(actions,'증명서 출력',async()=>{
      const [c]=await rpc('hr_certificate',{p_id:d.id});
      if(!c)throw Error('출력 권한을 확인하세요.');
      const sheet=panel(c.kind);
      for(const [label,value] of [['문서번호',c.document_no],['성명',c.name],['사번',c.employee_no],['입사일',c.hire_date],['퇴사일',c.termination_date],['용도 및 제출처',c.purpose],['최종승인일',c.approved_at.slice(0,10)]])
        if(value)add(sheet,'p',label+'　'+value);
      sheet.classList.add('printMe');document.body.classList.add('printing');
      try{window.print();}finally{document.body.classList.remove('printing');await documents();}
    });
  }
}
