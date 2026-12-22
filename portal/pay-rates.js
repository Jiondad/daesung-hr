// Rate definition and administrator screen. Blank values are not zero.
const payRateFields=[["overtime","연장수당","연장시간 × 통상시급",1000],["overnight","철야수당","철야시간 × 통상시급",1000],["night","심야수당","심야시간 × 통상시급",1000],["special_15","1.5 특근수당","1.5 특근시간 × 통상시급",1000],["special_20","2.0 특근수당","2.0 특근시간 × 통상시급",1000],["special_25","2.5 특근수당","2.5 특근시간 × 통상시급",1000],["local_tax","지방세","근로소득세",100],["health","건강보험료","보수월액",100],["long_care","장기요양보험료","건강보험료",100],["pension","국민연금","보수월액",100],["employment","고용보험","금월 지급총액",100]];
const payRateSelect=['id','effective_from','created_at',...payRateFields.map(x=>x[0])].join(',');
const payNumber=value=>value===null||value===undefined||!['number','string'].includes(typeof value)||String(value).trim()===''||!Number.isFinite(Number(value))?null:Number(value);
function payPercent(value){
  const n=payNumber(value);
  return n===null?'미설정':n.toLocaleString('ko-KR',{maximumFractionDigits:4})+'%';
}
async function payRateHistory(){
  return list('hr_pay_rate_sets','select='+payRateSelect+'&order=effective_from.desc,created_at.desc,id.desc');
}
function payRateAt(history,date){
  return history.find(r=>r.effective_from<=date)||null;
}
function payFormulaText(field,rates){
  return field[2]+' × '+payPercent(rates?.[field[0]]);
}
async function payRateSettings(){
  if(!portalIsAdmin())throw Error('관리자만 접근할 수 있습니다.');
  const p=panel('급여산출기준');p.classList.add('pay-rate-module');
  add(p,'p','지급일 기준의 산출 비율(%)을 관리합니다. 급여 금액 자체는 변경하지 않으며, 이미 공개된 명세서의 안내 기준도 변경되지 않습니다.');
  const history=await payRateHistory();
  if(!p.isConnected)return;
  const form=add(p,'form');form.className='pay-rate-form';
  const tools=add(form,'div');tools.className='pay-rate-toolbar';
  const dateLabel=add(tools,'label','적용 시작일');const date=add(dateLabel,'input');date.type='date';date.required=true;date.value=todaySeoul();
  const current=add(tools,'span');current.className='pay-rate-current';
  const grid=add(form,'div');grid.className='pay-rate-grid';
  const inputs={};
  for(const [title,fields] of [['지급항목',payRateFields.slice(0,6)],['공제항목',payRateFields.slice(6)]]){
    const group=add(grid,'div');add(group,'h2',title);
    if(title==='공제항목'){const fixed=add(group,'div','근로소득세 · 간이세액표에 따라 산출');fixed.className='pay-rate-fixed';}
    for(const [key,name,basis,max] of fields){
      const row=add(group,'label');row.className='pay-rate-row';
      const desc=add(row,'span');add(desc,'strong',name);add(desc,'small',basis);
      const value=add(row,'span');value.className='pay-rate-input';
      const input=add(value,'input');input.type='number';input.min='0';input.max=String(max);input.step='0.0001';input.placeholder='미설정';input.inputMode='decimal';input.setAttribute('aria-label',name+' 산출 비율');
      add(value,'span','%');inputs[key]=input;
    }
  }
  function loadRate(){
    const rate=payRateAt(history,date.value);
    for(const [key] of payRateFields)inputs[key].value=rate?.[key]??'';
    current.textContent=rate?'불러온 기준: '+rate.effective_from:'등록된 적용 기준 없음';
  }
  button(tools,'적용 기준 불러오기',loadRate).className='alt';loadRate();
  add(form,'p','미입력 항목은 미설정으로 표시됩니다. 같은 적용일의 수정도 새로운 이력으로 저장됩니다.');
  const actions=add(form,'div');actions.className='pay-rate-actions';
  const save=add(actions,'button','산출기준 저장');save.type='submit';
  form.onsubmit=async e=>{
    e.preventDefault();if(!form.reportValidity())return;
    const data={effective_from:date.value};
    for(const [key,,,max] of payRateFields){
      const n=payNumber(inputs[key].value);if(n!==null&&(n<0||n>max)){get('message').textContent='비율의 입력 범위를 확인하세요.';return;}
      data[key]=n;
    }
    if(!payRateFields.some(([key])=>data[key]!==null)){get('message').textContent='한 개 이상의 비율을 입력하세요.';return;}
    save.disabled=true;
    try{
      await request('/rest/v1/hr_pay_rate_sets',{method:'POST',headers:{Prefer:'return=minimal'},body:JSON.stringify(data)});
      await portalNavigate('pay-rates');get('message').textContent='산출 기준을 저장했습니다.';
    }catch(err){get('message').textContent=err.message;}
    finally{save.disabled=false;}
  };
  add(p,'h2','설정 이력');
  if(!history.length){add(p,'p','등록된 산출기준이 없습니다.');return;}
  const t=table(p,['적용 시작일','등록일시 (한국시간)','설정 항목','불러오기']);
  for(const r of history){
    const tr=t.insertRow();add(tr,'td',r.effective_from);
    add(tr,'td',new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'medium'}).format(new Date(r.created_at)));
    add(tr,'td',payRateFields.filter(([key])=>r[key]!=null).length+' / '+payRateFields.length);
    button(tr.insertCell(),'불러오기',()=>{date.value=r.effective_from;for(const [key] of payRateFields)inputs[key].value=r[key]??'';current.textContent='이력 기준: '+r.effective_from;date.focus();}).className='alt';
  }
}
