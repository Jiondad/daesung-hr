// Administrative calculation and separate versioned settlement snapshots. Reference totals assume complete monthly
// attendance and >=80% annual attendance. Actual totals must be verified by HR.
const retirementDayMs=86400000;
const retirementRound=n=>Math.round((n+Number.EPSILON)*10000)/10000;
function retirementDate(s){
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))throw Error('날짜를 확인하세요.');
  const d=new Date(s+'T00:00:00Z');
  if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==s||d.getUTCFullYear()<1900||d.getUTCFullYear()>2100)throw Error('날짜를 확인하세요.');
  return d;
}
// If an equivalent day does not exist, the period ends on that month's
// last day and entitlement starts on the next calendar day.
function retirementAnniversary(hire,months){
  const y=hire.getUTCFullYear(),m=hire.getUTCMonth()+months,day=hire.getUTCDate();
  const last=new Date(Date.UTC(y,m+1,0)).getUTCDate();
  return new Date(Date.UTC(y,m,day<=last?day:last+1));
}
function retirementNormalDays(completed){
  if(!Number.isInteger(completed)||completed<1)throw Error('근속연수를 확인하세요.');
  return Math.min(25,15+Math.floor((completed-1)/2));
}
function retirementReference(hireText,lastText){
  const hire=retirementDate(hireText),last=retirementDate(lastText);
  if(last<hire)throw Error('마지막 재직일은 입사일보다 빠를 수 없습니다.');
  const rows=[];
  function push(date,label,statutory,fiscal){
    rows.push({date:date.toISOString().slice(0,10),label,statutory,fiscal});
  }
  let months=0;
  for(let m=1;m<=11;m++){
    const date=retirementAnniversary(hire,m);
    if(date<=last){months++;push(date,'월 개근 가정',1,1);}
  }
  for(let years=1;;years++){
    const date=retirementAnniversary(hire,years*12);
    if(date>last)break;
    push(date,'입사일 기준 연차',retirementNormalDays(years),0);
  }
  const startYear=hire.getUTCFullYear();
  for(let year=startYear+1;year<=last.getUTCFullYear();year++){
    const start=new Date(Date.UTC(year,0,1)),previous=new Date(Date.UTC(year-1,0,1));
    if(start>last)break;
    if(hire>previous){
      const proportion=15*(start-hire)/(start-previous);
      push(start,'회계연도 전환 비례(0.5일 올림)',0,Math.ceil(proportion*2-1e-10)/2);
    }else{
      let completed=year-startYear;
      if(retirementAnniversary(hire,completed*12)>start)completed--;
      if(completed>=1)push(start,'회계연도 정상연차',0,retirementNormalDays(completed));
    }
  }
  rows.sort((a,b)=>a.date.localeCompare(b.date)||a.label.localeCompare(b.label,'ko'));
  return {months,statutory:retirementRound(rows.reduce((n,r)=>n+r.statutory,0)),fiscal:retirementRound(rows.reduce((n,r)=>n+r.fiscal,0)),rows};
}
function retirementNumber(raw,label,optional=false){
  if(raw==null||String(raw).trim()===''){if(optional)return null;throw Error(label+'을(를) 입력하세요.');}
  const n=Number(raw);
  if(!Number.isFinite(n)||n<0||n>10000||Math.abs(n-retirementRound(n))>1e-8)throw Error(label+'은(는) 0 이상, 소수 4자리 이내로 입력하세요.');
  return retirementRound(n);
}
function retirementCalculate({statutory,fiscal,balance,priorCompensation=0}){
  const legal=retirementNumber(statutory,'입사일 누적연차');
  const company=retirementNumber(fiscal,'회계연도 누적연차');
  const remaining=retirementNumber(balance,'정산 기준 잔여연차');
  const prior=retirementNumber(priorCompensation,'기정산 보전일수');
  const difference=retirementRound(legal-company);
  const supplement=retirementRound(Math.max(0,difference-prior));
  return {legal,company,remaining,prior,difference,supplement,settlement:retirementRound(remaining+supplement)};
}
function retirementFormat(n,signed=false){
  if(n==null)return '미확인';
  return (signed&&n>0?'+':'')+Number(n).toLocaleString('ko-KR',{maximumFractionDigits:4})+'일';
}
// Daily pay is a manually verified whole-won input, never inferred from ERP pay.
function retirementDailyWage(raw,optional=false){
  if(raw==null||String(raw).trim()===''){if(optional)return null;throw Error('통상일급을 입력하세요.');}
  const wage=Number(raw);
  if(!Number.isSafeInteger(wage)||wage<1||wage>100000000)throw Error('통상일급은 1원 이상, 100,000,000원 이하의 정수로 입력하세요.');
  return wage;
}
// The existing day calculation preserves up to four decimals. Multiply in
// integer ten-thousandths of a won and round UP to avoid fractional won.
function retirementAllowance(days,rawWage){
  const wage=retirementDailyWage(rawWage);
  if(!Number.isFinite(days)||days<0||days>20000||Math.abs(days-retirementRound(days))>1e-8)throw Error('최종 정산일수를 확인하세요.');
  const units=BigInt(Math.round(days*10000))*BigInt(wage);
  return Number((units+9999n)/10000n);
}
const retirementWon=n=>Number(n).toLocaleString('ko-KR',{maximumFractionDigits:0})+'원';
const retirementLogoUrl=typeof document!=='undefined'&&document.currentScript?.src?new URL('daesung_logo.webp',document.currentScript.src).href:'daesung_logo.webp';
function retirementSettlementReport(host,data){
  const {employee,lastDate,issuedDate,confirmed,value,wage,allowance,referenceUsed,record}=data;
  const sheet=add(host,'section');sheet.className='retirement-print-sheet';
  const heading=add(sheet,'div');heading.className='retirement-print-heading';
  const company=add(heading,'div');company.className='retirement-print-company';
  const logo=add(company,'img');logo.src=retirementLogoUrl;logo.alt='';logo.width=590;logo.height=275;
  add(company,'strong','(주)대성스틸');
  const title=add(heading,'div');title.className='retirement-print-title';
  add(title,'h1','퇴직 연차수당 정산서');
  add(title,'p','산출일 '+issuedDate);
  add(heading,'span',confirmed?'정산확정':'참고용 · 확정 전').className='retirement-print-state';
  const identity=add(sheet,'div');identity.className='retirement-print-identity';
  for(const [label,text] of [['사번',employee.employee_no],['성명',employee.name],['입사일',employee.hire_date],['퇴사일 (마지막 재직일)',lastDate]]){
    const cell=add(identity,'div');add(cell,'span',label);add(cell,'strong',text||'—');
  }
  add(sheet,'h2','연차 정산 내역');
  const dayTable=add(sheet,'table');dayTable.className='retirement-print-days';
  const head=dayTable.createTHead().insertRow();add(head,'th','항목');add(head,'th','일수');
  const tbody=dayTable.createTBody();
  const days=n=>Number(n).toLocaleString('ko-KR',{minimumFractionDigits:2,maximumFractionDigits:4})+'일';
  for(const [label,n,signed] of [['입사일 기준 누적연차',value.legal],['회계연도 기준 누적연차',value.company],['입사일 − 회계연도 차이',value.difference,true],['이미 별도 정산한 보전일수',value.prior],['추가 보전일수',value.supplement],['정산 기준일 잔여연차',value.remaining],['최종 정산일수 (잔여 + 추가 보전)',value.settlement]]){
    const tr=tbody.insertRow();add(tr,'td',label);add(tr,'td',(signed&&n>0?'+':'')+days(n));
    if(n===value.settlement&&label.startsWith('최종'))tr.className='retirement-print-total-days';
  }
  add(sheet,'h2','퇴직연차수당 산출');
  const money=add(sheet,'div');money.className='retirement-print-money';
  const row=add(money,'div');row.className='retirement-print-money-detail';
  for(const [label,text] of [['최종 정산일수',days(value.settlement)],['통상일급 (수기 입력)',retirementWon(wage)]]){
    const cell=add(row,'div');add(cell,'span',label);add(cell,'strong',text);
  }
  const total=add(money,'div');total.className='retirement-print-allowance';add(total,'span','퇴직연차수당');add(total,'strong',retirementWon(allowance));
  add(money,'p',days(value.settlement)+' × '+retirementWon(wage)+' = '+retirementWon(allowance)+' (원 미만 올림)').className='retirement-print-equation';
  const notes=add(sheet,'div');notes.className='retirement-print-notes';
  if(confirmed&&record)add(notes,'p','확정: '+retirementRecordDate(record.confirmed_at)+' · '+record.confirmed_by+' · 수당 지급 여부와는 별개입니다.');
  if(!confirmed)add(notes,'p','참고용: 정산확정 전 자료이며 지급 확정 자료가 아닙니다.');
  if(referenceUsed)add(notes,'p','확인된 누적일수가 없는 항목은 월 개근·연 출근율 80% 이상을 가정한 자동 참고값을 반영했습니다.');
  if(value.difference<0)add(notes,'p','회계연도 기준이 더 유리한 경우 차이를 잔여연차에서 차감하지 않는 기존 정산 방식입니다.');
  add(notes,'p','입력된 통상일급과 정산일수를 기준으로 산출한 금액입니다. 과거 별도 미지급 수당 및 소멸·촉진의 유효성은 포함하지 않습니다.');
  const signature=add(sheet,'div');signature.className='retirement-print-signature';
  add(signature,'h2','본인 확인');
  add(signature,'p','위 연차 정산내역 및 퇴직연차수당 산출 내용을 확인합니다.').className='retirement-print-confirm-text';
  const sign=add(signature,'div');sign.className='retirement-print-sign-row';
  add(sign,'span','확인일:　　　　 년　　 월　　 일');
  const name=add(sign,'div');add(name,'span','성명: '+(employee.name||'')+'　');add(name,'span','(서명)').className='retirement-print-sign-line';
  return sheet;
}
async function retirementPrint(origin,data){
  if(!portalIsAdmin()||!origin.isConnected)return;
  const host=origin.closest('#workspace');
  if(!host||host.querySelector('.retirement-print-sheet'))return;
  const sheet=retirementSettlementReport(host,data);sheet.classList.add('printMe');
  const logo=sheet.querySelector('img');
  try{
    if(logo&&(!logo.complete||!logo.naturalWidth)){try{await logo.decode();}catch{logo.remove();}}
    if(!origin.isConnected||!sheet.isConnected||!portalIsAdmin())return;
    document.documentElement.classList.add('retirement-printing-root');
    document.body.classList.add('printing','retirement-printing');
    window.print();
  }finally{
    document.documentElement.classList.remove('retirement-printing-root');
    document.body.classList.remove('printing','retirement-printing');
    sheet.remove();
  }
}
const retirementRecordDate=value=>value?new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'short'}).format(new Date(value)):'—';
const retirementRecordStatus=r=>r?.status==='confirmed'?'확정':r?'임시저장':'미저장';
function retirementRecordSnapshot(r){
  return {employee:{employee_no:r.employee_no,name:r.employee_name,hire_date:r.hire_date},lastDate:r.last_date,
    issuedDate:retirementRecordDate(r.confirmed_at||r.updated_at).slice(0,10),confirmed:r.status==='confirmed',
    value:{legal:Number(r.statutory),company:Number(r.fiscal),remaining:Number(r.remaining),prior:Number(r.prior),
      difference:Number(r.difference),supplement:Number(r.supplement),settlement:Number(r.settlement)},
    wage:r.wage==null?null:Number(r.wage),allowance:r.allowance==null?null:Number(r.allowance),
    referenceUsed:!r.statutory_actual||!r.fiscal_actual,record:r};
}
function retirementStoredDetails(host,r){
  host.replaceChildren();
  const data=retirementRecordSnapshot(r);
  add(host,'h3',r.status==='confirmed'?'확정 정산자료':'임시저장 정산자료');
  add(host,'p',r.employee_no+' · '+r.employee_name+'　입사일 '+r.hire_date+'　마지막 재직일 '+r.last_date).className='retirement-note';
  const info=add(host,'p',r.status==='confirmed'?'확정 '+retirementRecordDate(r.confirmed_at)+' · '+r.confirmed_by:'저장 '+retirementRecordDate(r.updated_at)+' · '+r.updated_by);
  info.className='retirement-note';
  const t=table(host,['입사일 누적','회계연도 누적','잔여연차','기정산 보전','추가 보전','정산일수','통상일급','퇴직연차수당']);
  const row=t.insertRow();
  [data.value.legal,data.value.company,data.value.remaining,data.value.prior,data.value.supplement,data.value.settlement].forEach(n=>add(row,'td',retirementFormat(n)));
  add(row,'td',data.wage===null?'미입력':retirementWon(data.wage));add(row,'td',data.allowance===null?'미산출':retirementWon(data.allowance));
  add(host,'p',r.status==='confirmed'?'확정자료는 변경할 수 없습니다. 연차장부·급여·실제 지급에는 반영되지 않습니다.':'임시저장 자료입니다. 정산확정 전에는 지급 확정 자료가 아닙니다.').className='retirement-note';
  if(data.allowance!==null){
    const actions=add(host,'div');actions.className='retirement-print-actions';
    const print=button(actions,r.status==='confirmed'?'정산서 인쇄 / PDF':'참고용 인쇄 / PDF',()=>retirementPrint(print,data));print.className='alt retirement-print-button';
  }
}
function retirementSettlementPanel(host,employees,today,records=new Map(),onSaved=()=>{}){
  if(!portalIsAdmin())throw Error('관리자만 접근할 수 있습니다.');
  const box=add(host,'section');box.className='retirement-panel';box.hidden=true;
  const title=add(box,'div');title.className='retirement-panel-heading';
  add(title,'h2','퇴직 연차정산');
  button(title,'닫기',()=>{box.hidden=true;}).className='alt';
  add(box,'p','입사일 기준과 회계연도 기준의 누적 발생일수를 비교합니다. 계산 후 임시저장하고 실제 퇴사일과 자료를 확인한 뒤 정산확정합니다. 연차장부 또는 급여는 변경하지 않습니다.').className='retirement-note';
  const form=add(box,'form');form.className='retirement-form';
  const grid=add(form,'div');grid.className='retirement-fields';
  function field(label,type,parent=grid){
    const wrapper=add(parent,'label',label);
    const input=add(wrapper,type==='select'?'select':'input');
    if(type!=='select')input.type=type;
    return input;
  }
  const employee=field('대상 임직원','select');employee.required=true;
  for(const e of employees){const o=add(employee,'option',e.employee_no+' · '+e.name);o.value=e.employee_no;}
  const hire=field('입사일','date');hire.readOnly=true;
  const last=field('퇴사일(마지막 재직일)','date');last.required=true;last.max='2100-12-31';
  const current=field('현재 장부 잔여연차(일)','text');current.readOnly=true;
  const registered=add(form,'p');registered.className='retirement-note';registered.hidden=true;
  const ref=add(form,'div');ref.className='retirement-reference';
  const refHead=add(ref,'div');refHead.className='retirement-reference-heading';
  add(refHead,'strong','자동 계산 참고값');
  add(refHead,'small','월 개근·연 출근율 80% 이상 가정');
  const refTiles=add(ref,'div');refTiles.className='retirement-metrics';
  function metric(parent,label,cls=''){
    const item=add(parent,'div');item.className='retirement-metric '+cls;
    add(item,'span',label);return add(item,'strong','—');
  }
  const legalRef=metric(refTiles,'입사일 기준 누적');
  const fiscalRef=metric(refTiles,'회계연도 기준 누적');
  const diffRef=metric(refTiles,'누적 차이');
  const details=add(ref,'details');add(details,'summary','자동 산정일자별 내역 보기');
  const detailHost=add(details,'div');
  const verify=add(form,'div');verify.className='retirement-verify';
  add(verify,'h3','실제 정산자료 확인');
  add(verify,'p','과거 출근율과 부여내역이 모두 이관된 상태가 아닙니다. 참고값과 실제 값이 다르면 확인한 누적일수를 입력하세요. 과거 차액 보전분이 이미 회계연도 누적 부여에 포함된 경우 중복 입력하지 않습니다.').className='retirement-note';
  const actualGrid=add(verify,'div');actualGrid.className='retirement-fields';
  const statutory=field('확인된 입사일 기준 누적연차(일)','number',actualGrid);
  const fiscal=field('확인된 회계연도 기준 누적연차(일)','number',actualGrid);
  const remaining=field('정산 기준일 잔여연차(일)','number',actualGrid);
  const prior=field('이미 별도 정산한 보전일수(일)','number',actualGrid);
  const wage=field('통상일급(원)','number',actualGrid);
  wage.min='1';wage.max='100000000';wage.step='1';wage.inputMode='numeric';wage.placeholder='예: 120000';
  add(wage.parentElement,'small','정산일수 × 통상일급 · 원 미만 올림').className='retirement-wage-hint';
  for(const input of [statutory,fiscal,remaining,prior]){input.min='0';input.max='10000';input.step='0.0001';input.inputMode='decimal';}
  prior.value='0';
  const checkLabel=add(verify,'label');checkLabel.className='retirement-confirm';
  const checked=add(checkLabel,'input');checked.type='checkbox';
  add(checkLabel,'span','실제 개근·출근율, 누적 부여, 잔여 및 기존 수당 정산내역을 확인했습니다.');
  const actions=add(form,'div');actions.className='retirement-actions';
  const submit=add(actions,'button','정산일수 계산');submit.type='submit';
  const status=add(form,'p');status.setAttribute('role','status');status.className='retirement-note';
  const result=add(box,'div');result.className='retirement-result';result.hidden=true;
  let selected=null,estimate=null,saved=null,busy=false;
  function lockForm(locked){
    busy=locked;
    for(const item of form.querySelectorAll('input,select,button'))item.disabled=locked;
    for(const item of result.querySelectorAll('button'))item.disabled=locked;
  }
  function storedStatus(r){
    return retirementRecordStatus(r)+(r?' · '+retirementRecordDate(r.updated_at)+' · '+r.updated_by:'');
  }
  async function persist(action,input,revision){
    const response=await request('/rest/v1/rpc/hr_retirement_record_save',{method:'POST',body:JSON.stringify({
      p_employee_no:selected.employee_no,p_expected_revision:revision,p_action:action,p_input:input
    })});
    if(response?.result!=='ok'){
      const messages={state_changed:'다른 관리자가 변경했습니다. 메뉴를 다시 열어 최신 자료를 조회하세요.',
        already_confirmed:'이미 확정된 정산자료입니다. 메뉴를 다시 열어 확인하세요.',
        retirement_date_required:'임직원 마스터에 실제 퇴사일을 등록하고 해당 날짜 기준으로 다시 확인하세요.',
        verification_required:'실제 누적일수, 확인 체크, 통상일급을 입력하고 임시저장하세요.',
        draft_required:'먼저 임시저장하세요.',not_eligible:'정산 대상 정보를 확인하세요.'};
      throw Error(messages[response?.result]||'정산자료를 저장하지 못했습니다.');
    }
    saved=response.record;records.set(saved.employee_no,saved);onSaved(saved);
    return saved;
  }
  function clearResult(){result.hidden=true;result.replaceChildren();status.textContent='';}
  function refreshReference(){
    clearResult();checked.checked=false;statutory.value='';fiscal.value='';prior.value='0';wage.value='';
    remaining.value=last.value===(selected?.balance_as_of||today)&&selected?.balance!=null?String(selected.balance):'';
    detailHost.replaceChildren();estimate=null;legalRef.textContent=fiscalRef.textContent=diffRef.textContent='—';
    statutory.placeholder=fiscal.placeholder='확인값 입력';
    if(!selected||!last.value)return;
    try{
      estimate=retirementReference(selected.hire_date,last.value);
      legalRef.textContent=retirementFormat(estimate.statutory);fiscalRef.textContent=retirementFormat(estimate.fiscal);
      diffRef.textContent=retirementFormat(retirementRound(estimate.statutory-estimate.fiscal),true);
      statutory.placeholder='참고 '+estimate.statutory;fiscal.placeholder='참고 '+estimate.fiscal;
      if(estimate.rows.length){
        const t=table(detailHost,['발생일','구분','입사일 기준','회계연도 기준']);
        for(const r of estimate.rows){const tr=t.insertRow();[r.date,r.label,retirementFormat(r.statutory),retirementFormat(r.fiscal)].forEach(v=>add(tr,'td',v));}
      }else add(detailHost,'p','해당 기간에 발생한 참고연차가 없습니다.');
      if(last.value!==(selected.balance_as_of||today))status.textContent='조회된 잔여연차는 '+(selected.balance_as_of||today)+' 기준입니다. 선택한 날짜의 잔여연차를 직접 입력하세요.';
    }catch(e){status.textContent=e.message;}
  }
  function selectEmployee(number){
    if(busy)return;
    selected=employees.find(e=>e.employee_no===number)||null;
    saved=records.get(number)||null;
    form.hidden=false;
    if(!selected){submit.disabled=true;return;}
    submit.disabled=false;employee.value=selected.employee_no;
    hire.value=selected.hire_date||'';current.value=selected.balance==null?'미등록':retirementFormat(Number(selected.balance));
    last.min=hire.value||'1900-01-01';last.value=selected.termination_date||selected.last_work_date||today;last.readOnly=!!selected.termination_date;
    registered.hidden=!selected.termination_date;
    registered.textContent=selected.termination_date?'등록 퇴사일(마지막 재직일) '+selected.termination_date+' · 장부 기준일 '+(selected.balance_as_of||'미확인'):'';
    current.parentElement.firstChild.textContent=selected.termination_date?'퇴직 기준 장부 잔여연차(일)':'현재 장부 잔여연차(일)';
    refreshReference();
    if(saved?.status==='confirmed'){
      form.hidden=true;result.hidden=false;retirementStoredDetails(result,saved);return;
    }
    if(saved){
      const sameDate=!selected.termination_date||selected.termination_date===saved.last_date;
      if(sameDate&&selected.hire_date===saved.hire_date){
        last.value=saved.last_date;refreshReference();
        statutory.value=saved.statutory_actual?String(saved.statutory):'';
        fiscal.value=saved.fiscal_actual?String(saved.fiscal):'';
        remaining.value=String(saved.remaining);prior.value=String(saved.prior);
        wage.value=saved.wage==null?'':String(saved.wage);checked.checked=saved.checked;
        status.textContent=storedStatus(saved)+' · 수정 후 다시 계산·저장하세요.';
      }else status.textContent=storedStatus(saved)+' · 입사일 또는 실제 퇴사일이 변경되었습니다. 다시 입력하고 계산하세요.';
    }
  }
  employee.onchange=()=>selectEmployee(employee.value);
  last.onchange=refreshReference;
  for(const input of [statutory,fiscal,remaining,prior])input.addEventListener('input',()=>{checked.checked=false;clearResult();});
  wage.addEventListener('input',clearResult);
  checked.onchange=clearResult;
  form.onsubmit=e=>{
    e.preventDefault();if(busy)return;clearResult();
    try{
      if(!form.reportValidity())return;
      if(!estimate)throw Error('입사일과 마지막 재직일을 확인하세요.');
      const a=retirementNumber(statutory.value,'입사일 누적연차',true);
      const b=retirementNumber(fiscal.value,'회계연도 누적연차',true);
      const value=retirementCalculate({statutory:a??estimate.statutory,fiscal:b??estimate.fiscal,balance:remaining.value,priorCompensation:prior.value});
      const verified=a!==null&&b!==null&&checked.checked&&last.value<=today;
      const confirmed=false;
      const dailyWage=retirementDailyWage(wage.value,true);
      const allowance=dailyWage===null?null:retirementAllowance(value.settlement,dailyWage);
      add(result,'h3',verified?'확인값 기준 정산일수 (확정 전)':'참고 정산일수 (확정 전)');
      const metrics=add(result,'div');metrics.className='retirement-metrics';
      metric(metrics,'정산 기준 잔여').textContent=retirementFormat(value.remaining);
      metric(metrics,'입사일 - 회계연도 차이').textContent=retirementFormat(value.difference,true);
      metric(metrics,'추가 보전일수').textContent=retirementFormat(value.supplement);
      metric(metrics,verified?'정산일수':'예상 정산일수','retirement-total').textContent=retirementFormat(value.settlement);
      add(result,'p','잔여 '+retirementFormat(value.remaining)+' + 추가 보전 '+retirementFormat(value.supplement)+' = '+retirementFormat(value.settlement)).className='retirement-equation';
      if(allowance!==null){
        const money=add(result,'div');money.className='retirement-metrics retirement-money-result';
        metric(money,'통상일급').textContent=retirementWon(dailyWage);
        const amount=metric(money,verified?'퇴직연차수당':'예상 퇴직연차수당');
        amount.className='retirement-allowance-amount';amount.textContent=retirementWon(allowance);
        amount.parentElement.classList.add('retirement-money-total');
        add(result,'p',retirementFormat(value.settlement)+' × '+retirementWon(dailyWage)+' = '+retirementWon(allowance)+' (원 미만 올림)').className='retirement-equation';
      }else add(result,'p','통상일급을 입력하고 다시 계산하면 퇴직연차수당과 인쇄 / PDF 기능이 제공됩니다.').className='retirement-note';
      if(value.prior>0)add(result,'p','별도 기정산 보전 '+retirementFormat(value.prior)+'을 추가 보전액 산정에서 제외했습니다.').className='retirement-note';
      if(value.difference<0)add(result,'p','회계연도 기준이 더 유리하므로 차이를 잔여연차에서 빼지 않았습니다. 취업규칙에 별도 입사일 재산정 규정이 있다면 개별 확인하세요.').className='retirement-note';
      if(!verified)add(result,'p','실제 누적일수 입력과 확인 체크가 없거나 기준일이 미래인 경우 참고값입니다. 지급 확정에 사용하기 전에 관리자 확인이 필요합니다.').className='retirement-note';
      add(result,'p','과거의 별도 미지급 연차수당, 통상일급의 적정성 및 소멸·촉진의 유효성은 이 계산에 포함하지 않습니다.').className='retirement-note';
      const input={last_date:last.value,statutory:value.legal,fiscal:value.company,remaining:value.remaining,prior:value.prior,
        statutory_actual:a!==null,fiscal_actual:b!==null,checked:checked.checked,wage:dailyWage};
      const controls=add(result,'div');controls.className='retirement-print-actions retirement-save-actions';
      const saveStatus=add(result,'p');saveStatus.className='retirement-note';saveStatus.setAttribute('role','status');
      if(selected.termination_date!==last.value||last.value>today)add(result,'p','정산확정은 임직원마스터에 등록된 실제 퇴사일(마지막 재직일)이 도래한 뒤 가능합니다.').className='retirement-note';
      else if(!verified||dailyWage===null)add(result,'p','정산확정 전 실제 누적연차 두 항목, 확인 체크, 통상일급을 입력해야 합니다.').className='retirement-note';
      let savedRevision=saved?.revision||0;
      function matches(r){
        return !!r&&r.status==='draft'&&r.hire_date===selected.hire_date&&Object.entries(input).every(([k,v])=>typeof v==='number'?Number(r[k])===v:r[k]===v);
      }
      const saveButton=add(controls,'button','임시저장');saveButton.type='button';saveButton.onclick=async()=>{
        if(busy)return;
        lockForm(true);
        try{const r=await persist('draft',input,savedRevision);
          savedRevision=r.revision;saveStatus.textContent='임시저장 완료 · '+retirementRecordDate(r.updated_at);
        }catch(err){saveStatus.textContent=err.message;}
        finally{lockForm(false);syncButtons();}
      };saveButton.className='alt';
      const confirmButton=add(controls,'button','정산확정');confirmButton.type='button';confirmButton.onclick=async()=>{
        if(busy||!matches(saved))return;
        if(!window.confirm('이 정산자료를 확정하시겠습니까? 확정 후에는 수정할 수 없으며 실제 수당 지급과는 별개입니다.'))return;
        lockForm(true);
        try{const r=await persist('confirm',null,savedRevision);
          form.hidden=true;retirementStoredDetails(result,r);
        }catch(err){saveStatus.textContent=err.message;}
        finally{lockForm(false);if(controls.isConnected)syncButtons();}
      };
      if(allowance!==null){
        const snapshot={employee:{employee_no:selected.employee_no,name:selected.name,hire_date:selected.hire_date},lastDate:last.value,issuedDate:today,confirmed,value,wage:dailyWage,allowance,referenceUsed:a===null||b===null};
        const printButton=button(controls,'참고용 인쇄 / PDF',()=>retirementPrint(printButton,snapshot));printButton.className='alt retirement-print-button';
      }
      function syncButtons(){
        const same=matches(saved);
        saveButton.disabled=same;
        confirmButton.disabled=!same||!verified||dailyWage===null||selected.termination_date!==last.value;
        if(!saveStatus.textContent){
          saveStatus.textContent=same?'저장된 임시자료입니다. 실제 퇴사일 등록 및 확인 요건을 충족하면 확정할 수 있습니다.':'계산 결과는 아직 저장되지 않았습니다. 임시저장 후 확정할 수 있습니다.';
        }
      }
      syncButtons();
      result.hidden=false;
    }catch(err){status.textContent=err.message;}
  };
  return function open(number){
    if(!portalIsAdmin())throw Error('관리자만 접근할 수 있습니다.');
    if(busy)return;selectEmployee(number);box.hidden=false;box.scrollIntoView({block:'start',behavior:'smooth'});
  };
}
if(typeof module!=='undefined'&&module.exports)module.exports={retirementDate,retirementAnniversary,retirementNormalDays,retirementReference,retirementCalculate,retirementDailyWage,retirementAllowance};

