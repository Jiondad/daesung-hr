// A4 portrait statement. Actual amounts are read-only ERP values.
// Resolve relative to this script, including the standalone print regression fixture.
const payLogoUrl=typeof document!=='undefined'&&document.currentScript?.src?new URL('daesung_logo.webp',document.currentScript.src).href:'daesung_logo.webp';
const payEarnings=['기본급','자격수당','나이프수당','OP수당','연장수당','철야수당','심야수당','1.5 특근수당','2.0 특근수당','2.5 특근수당','연차수당','학자금보조','통신비','차량유지비','식대','기타수당','비과세수당'];
const payDeductions=['근로소득세','지방세','건강보험료','장기요양보험료','건강보험료정산분','국민연금','고용보험','고용보험정산분','동호회비','경조금','물품대','기타공제1','기타공제2','연말정산소득세','연말정산주민세'];
const payAliases={'나이트수당':'나이프수당','지방소득세':'지방세','연말정산지방소득세':'연말정산주민세','고용보험료':'고용보험','국민연금보험료':'국민연금','고용보험료정산분':'고용보험정산분'};
const payKey=label=>String(label??'').replace(/\s/g,'').toLowerCase();
function payRows(labels,items){
  const remaining=Array.isArray(items)?items.map(x=>({...x})):[];const rows=[];
  for(const label of labels){
    const matches=remaining.filter(x=>payKey(payAliases[payKey(x.label)]||x.label)===payKey(label));
    if(!matches.length)rows.push({label,amount:null,basis:''});
    else{
      for(const item of matches){rows.push({...item,label});remaining.splice(remaining.indexOf(item),1);}
    }
  }
  return rows.concat(remaining.map(x=>({...x,label:x.label||'기타 항목'})));
}
function paySum(items){
  if(!Array.isArray(items)||!items.length)return null;
  const nums=items.map(x=>payNumber(x.amount));return nums.some(n=>n===null)?null:nums.reduce((a,b)=>a+b,0);
}
function payFormat(value){const n=payNumber(value);return n===null?'—':n.toLocaleString('ko-KR',{maximumFractionDigits:4});}
function payText(value){return value==null||String(value).trim()===''?'—':String(value);}
function payMeta(host,pairs,cls=''){
  const grid=add(host,'div');grid.className='pay-meta '+cls;
  for(const [label,value] of pairs){const entry=add(grid,'div');add(entry,'span',label);add(entry,'strong',payText(value));}
  return grid;
}
function payBlockTable(host,title,rows){
  const section=add(host,'div');section.className='pay-table-block';
  add(section,'h3',title);
  const t=add(section,'table');const head=t.createTHead().insertRow();
  add(head,'th','항목');add(head,'th','금액');
  const body=t.createTBody();
  for(const item of rows){const tr=body.insertRow();const label=add(tr,'td',item.label);if(item.basis){const basis=add(label,'small',String(item.basis));basis.className='pay-source-basis';}add(tr,'td',payFormat(item.amount));}
  return section;
}
function payStatement(host,statement,rates,preview){
  host.replaceChildren();
  const d=statement?.statement_details||{};
  const sheet=add(host,'div');sheet.className='pay-sheet';
  const title=add(sheet,'div');title.className='pay-heading';
  const brand=add(title,'div');brand.className='pay-brand';
  const logo=add(brand,'img');logo.className='pay-brand-logo';logo.alt='';logo.width=590;logo.height=275;logo.src=payLogoUrl;
  add(brand,'strong','(주)대성스틸');
  const titleText=add(title,'div');titleText.className='pay-title';add(titleText,'h2','임금명세서');
  add(titleText,'p',(d.pay_month?payText(d.pay_month)+' 귀속 · ':'')+'지급일 '+payText(statement?.pay_date));
  add(title,'span',preview?'양식 미리보기 · 발급용 아님':'본인 확인용').className='pay-document-state';
  payMeta(sheet,[['팀명',d.department_name],['사번',preview?null:portalSession.employee_no],['성명',preview?null:portalSession.name],['생년월일',d.birth_date]],'pay-person');
  payMeta(sheet,[['이월연차',payFormat(d.opening_leave)],['사용연차',payFormat(d.used_leave)],['잔여연차',payFormat(d.remaining_leave)]],'pay-leave');
  add(sheet,'h3','근무 및 근태 내역').className='pay-section-heading';
  payMeta(sheet,[['총근무일수',payFormat(d.work_days)],['총근무시간',payFormat(d.work_hours)],['연장근로시간',payFormat(d.overtime_hours)],['철야근로시간',payFormat(d.overnight_hours)],['심야근로시간',payFormat(d.night_hours)],['1.5 특근시간',payFormat(d.special_15_hours)],['2.0 특근시간',payFormat(d.special_20_hours)],['2.5 특근시간',payFormat(d.special_25_hours)],['결근/무급일수',payFormat(d.absence_unpaid_days)],['지각/조퇴/외출',payText(d.late_early_out)]],'pay-attendance');
  const sub=add(sheet,'div');sub.className='pay-section-bar';add(sub,'h3','급여 지급 및 공제 내역');add(sub,'span','단위: 원');
  const grid=add(sheet,'div');grid.className='pay-tables';
  payBlockTable(grid,'지급항목',payRows(payEarnings,statement?.earnings));
  payBlockTable(grid,'공제항목',payRows(payDeductions,statement?.deductions));
  const gross=payNumber(d.gross_pay)??paySum(statement?.earnings);
  const deductions=payNumber(d.deduction_total)??paySum(statement?.deductions);
  const totals=payMeta(sheet,[['지급총액',payFormat(gross)],['과세총액',payFormat(d.taxable_total)],['비과세총액',payFormat(d.nontaxable_total)],['공제총액',payFormat(deductions)]],'pay-totals');
  const net=add(sheet,'div');net.className='pay-net';add(net,'span','실지급액');add(net,'strong',payFormat(statement?.net_pay)+(payNumber(statement?.net_pay)===null?'':' 원'));
  add(sheet,'h3','임금항목 및 공제항목 산출방식 안내').className='pay-section-heading pay-formulas-title';
  const formulas=add(sheet,'div');formulas.className='pay-formulas';
  for(const [heading,fields] of [['지급항목',payRateFields.slice(0,6)],['공제항목',payRateFields.slice(6)]]){
    const host=add(formulas,'div');const t=add(host,'table');const head=t.createTHead().insertRow();add(head,'th',heading);add(head,'th','산출방법');
    const body=t.createTBody();
    if(heading==='공제항목'){const r=body.insertRow();add(r,'td','근로소득세');add(r,'td','간이세액표에 따라 산출');}
    for(const field of fields){const r=body.insertRow();add(r,'td',field[1]);add(r,'td',payFormulaText(field,rates));}
  }
  const notes=add(sheet,'div');notes.className='pay-notes';
  add(notes,'p',rates?.effective_from?'산출기준 적용일 '+rates.effective_from+' · '+(preview?'현재 기준 미리보기':'명세서 공개 당시 기준'):'등록된 적용 산출기준이 없습니다.');
  add(notes,'p','— : 원천 자료 미제공 · 미설정 : 관리자 비율 미등록. 급여 금액은 원천 자료를 표시합니다.');
  if(!preview&&gross!==null&&deductions!==null&&payNumber(statement?.net_pay)!==null&&Math.abs(gross-deductions-Number(statement.net_pay))>0.005){const warning=add(notes,'p','지급총액과 공제총액·실지급액의 차이가 있습니다. 인사팀에 확인하세요.');warning.className='pay-warning';}
  add(notes,'p','급여명세서는 본인 이외의 사람에게 공개하지 마세요.');
  return sheet;
}
async function payroll(){
  const p=panel('급여명세서');p.classList.add('pay-module');
  const statements=await rpc('hr_my_pay_a4');
  if(!p.isConnected)return;
  const controls=add(p,'div');controls.className='pay-controls';
  const content=add(p,'div');content.className='pay-preview';
  if(!statements.length){
    add(controls,'p','공개된 급여명세서가 없습니다. 아래는 양식 미리보기입니다.');
    let rates=null;
    try{rates=payRateAt(await payRateHistory(),todaySeoul());}
    catch{add(controls,'p','산출기준 조회에 실패했습니다.');}
    if(!p.isConnected)return;
    payStatement(content,null,rates,true);
    button(controls,'양식 인쇄 / PDF',()=>printPay(p)).className='alt';
    return;
  }
  const label=add(controls,'label','지급일');const select=add(label,'select');
  for(const [idx,s] of statements.entries()){const o=add(select,'option',s.pay_date+(s.statement_details?.pay_month?' · '+s.statement_details.pay_month+' 귀속':''));o.value=String(idx);}
  const draw=()=>{const s=statements[Number(select.value)];payStatement(content,s,s.formula_rates,false);};
  select.onchange=draw;draw();
  button(controls,'인쇄 / PDF',()=>printPay(p));
}
async function printPay(p){
  const logo=p.querySelector('.pay-brand-logo');
  if(logo&&(!logo.complete||!logo.naturalWidth)){
    try{await logo.decode();}catch{throw Error('회사 로고를 불러오지 못했습니다. 잠시 후 다시 인쇄해 주세요.');}
  }
  if(!p.isConnected)return;
  p.classList.add('printMe');document.body.classList.add('printing','pay-printing');
  try{window.print();}finally{p.classList.remove('printMe');document.body.classList.remove('printing','pay-printing');}
}
