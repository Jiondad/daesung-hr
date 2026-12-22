async function payroll(){
  const p=panel('급여명세서');
  const statements=await rpc('hr_my_pay');
  if(!statements.length){add(p,'p','공개된 급여명세서가 없습니다.');return;}
  const won=value=>Number(value).toLocaleString('ko-KR')+'원';
  for(const s of statements){
    const details=add(p,'details');add(details,'summary',s.pay_date+' · 실지급액 '+won(s.net_pay));
    const t=table(details,['구분','항목','산출 기준','금액']);
    for(const [label,items] of [['지급',s.earnings],['공제',s.deductions]])
      for(const item of items){
        const row=t.insertRow();
        [label,item.label,item.basis||'—',won(item.amount)].forEach(x=>add(row,'td',x));
      }
  }
}
