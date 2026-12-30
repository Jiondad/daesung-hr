'use strict';
const endpoint = 'https://eglcxrzbycpqxyhszimt.supabase.co';
const apikey = 'sb_publishable_RHIWnn6gkU9LzkGbjrVmOw_3nE4830O';
const get = id => document.getElementById(id);
const workspace = get('workspace');
let token = '', epoch = 0, expiry, managedSession=null, refreshFlight=null;
const portalSessionKey='hr.portal.session.v1', portalPageKey='hr.portal.page.v1';
function clearStoredPortalSession(){
  try{sessionStorage.removeItem(portalSessionKey);sessionStorage.removeItem(portalPageKey);}catch{}
  try{
    const device=portalStoredCredential(true);
    // A stale tab must not erase another account's newer remembered session.
    if(!managedSession||managedSession.persistent&&device?.client_id===managedSession.client_id||!device)localStorage.removeItem(portalDeviceCredentialKey);
  }catch{}
}
function reset({preserveSession=false}={}) {
  if(!preserveSession)clearStoredPortalSession();
  const restoring=preserveSession&&Boolean(peekPortalSession());
  setPortalRestoringVisual(restoring);
  epoch++;
  clearTimeout(expiry);
  token = '';
  managedSession=null;refreshFlight=null;
  portalSession=null;
  workspace.replaceChildren();
  get('menu').replaceChildren();
  get('login').hidden = restoring;
  get('portalSidebar').hidden = true;
  get('portalLayout').classList.add('signed-out');
  get('activate').hidden = true;
  get('credentials').reset();
  get('activationForm').reset();
  if(get('accountMenu'))get('accountMenu').hidden=true;
  get('accountButton').setAttribute('aria-controls','login');
  if(typeof portalHistoryReset==='function')portalHistoryReset();
  get('accountButton').setAttribute('aria-expanded',restoring?'false':'true');
  get('accountButton').setAttribute('aria-label','마이페이지 로그인');
  get('accountButton').title='마이페이지 로그인';
}
window.addEventListener('pagehide',()=>reset({preserveSession:true}));
async function request(path, options = {}) {
  const version = epoch;
  const externalAuthorization=Boolean(options.headers?.Authorization);
  const authenticated=Boolean(token&&managedSession&&!externalAuthorization&&!path.startsWith('/auth/v1/token')&&!path.startsWith('/auth/v1/logout'));
  if(authenticated&&typeof ensurePortalAccess==='function')await ensurePortalAccess();
  if(version!==epoch)throw Error('세션이 변경되었습니다.');
  const send=()=>fetch(endpoint + path, {...options, cache:'no-store',
    headers:{apikey, ...(token && {Authorization:'Bearer '+token}), 'Content-Type':'application/json', ...options.headers}});
  const sentToken=token;
  let response=await send();
  if(version!==epoch)throw Error('세션이 변경되었습니다.');
  if(response.status===401&&authenticated&&typeof ensurePortalAccess==='function'){
    await ensurePortalAccess({force:true,rejectedToken:sentToken});
    if(version!==epoch)throw Error('세션이 변경되었습니다.');
    // Only safe reads are replayed. Writes remain under the user's control.
    if(!options.method||['GET','HEAD'].includes(options.method.toUpperCase()))response=await send();
    else throw Error('로그인 상태를 갱신했습니다. 다시 시도해 주세요.');
  }
  if(version!==epoch)throw Error('세션이 변경되었습니다.');
  if(response.status===401&&token&&!externalAuthorization){
    reset();openLogin();
  }
  if(!response.ok){
    const error=Error(response.status===401?'다시 로그인해 주세요.':'요청을 처리하지 못했습니다. 입력값과 계정 권한을 확인하세요.');
    error.status=response.status;throw error;
  }
  const body=await response.text();
  if(version!==epoch)throw Error('세션이 변경되었습니다.');
  return body?JSON.parse(body):null;
}
function add(parent, tag, value) {
  const item = document.createElement(tag);
  item.textContent = value || '';
  parent.append(item);
  return item;
}
function button(parent,label,action) {
  const item = add(parent,'button',label);
  item.type = 'button';
  item.onclick = async () => {
    item.disabled = true;
    try {get('message').textContent=''; await action();}
    catch (e) {get('message').textContent=e.message;}
    finally {item.disabled=false;}
  };
  return item;
}
function panel(title) {
  workspace.replaceChildren();
  const section = add(workspace,'section');
  section.className='module';
  add(section,'h1',title);
  return section;
}
const list = (table, query) => request('/rest/v1/'+table+'?'+query);
function table(parent, headings) {
  const container=add(parent,'div'); container.className='scrollTable';
  const t=add(container,'table');
  const h=t.insertRow();
  headings.forEach(x=>add(h,'th',x));
  return t;
}
async function ledger(year){
  if(!portalIsAdmin())throw Error('관리자만 접근할 수 있습니다.');
  const p=panel('연차관리대장');
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
  const currentYear=Number(today.slice(0,4));
  year=Number.isInteger(year)&&year>=2026&&year<=2100?year:Math.max(2027,currentYear);
  p.classList.add('annual-opening-ledger');
  annualOpeningYearControl(p,year);
  const [employees,staff,deps]=await Promise.all([
    request('/rest/v1/rpc/hr_annual_leave_ledger',{method:'POST',body:JSON.stringify({p_year:year})}),
    list('employees','select=employee_no,department_id,termination_date'),employeeDepartments()
  ]);
  if(!p.isConnected)return;
  const departmentFor=employeeDepartmentLookup(deps);
  const departmentByNo=new Map(staff.map(e=>[e.employee_no,departmentFor(e)]));
  const departmentName=e=>departmentByNo.get(e.employee_no)??'미지정';
  const staffByNo=new Map(staff.map(e=>[e.employee_no,e]));
  const sorted=orderEmployeesByDepartment(employees.filter(e=>!staffByNo.get(e.employee_no)?.termination_date),departmentName);
  const entered=sorted.filter(e=>e.opening!=null);
  const sum=entered.reduce((n,e)=>n+Number(e.opening),0);
  const formatDays=value=>value==null||String(value).trim()===''||!Number.isFinite(Number(value))?'—':Number(value).toFixed(2);
  add(p,'p',year+'년 · 등록 '+entered.length+'명 / '+sorted.length+'명 · 기초연차 합계 '+sum.toLocaleString('ko-KR',{minimumFractionDigits:2,maximumFractionDigits:2})+'일 · 미등록 '+(sorted.length-entered.length)+'명').className='annual-opening-summary';
  add(p,'p',year>currentYear?'예정 회기입니다. '+year+'년 1월 1일부터 적용됩니다.':year+'년 회기 사용·잔여 일수입니다.').className='annual-opening-note';
  add(p,'p','기초연차는 연도별로 별도 저장하며, 수정 사유를 기록합니다. 회기 참고일수는 예상치이며 확정 기초연차와 다를 수 있습니다. 2026년 기존 기록은 조회 전용입니다.');
  const editOpening=annualOpeningEditor(p,year);
  const t=table(p,['No.','부서','사번','성명','입사일','회기 참고일수','기초 기준일','기초연차','사용연차','장부 잔여','기초연차 수정']);t.classList.add('staff-order-table','staff-compact-table');
  for(const [index,e] of sorted.entries()){
    const row=t.insertRow();
    [index+1,departmentName(e),e.employee_no,e.name,e.hire_date,fiscalReference(e.hire_date,year).toLocaleString('ko-KR',{maximumFractionDigits:3}),e.as_of??'미등록',formatDays(e.opening),formatDays(e.used),formatDays(e.balance)].forEach(v=>add(row,'td',String(v)));
    const editCell=row.insertCell();if(year>=2027)button(editCell,e.opening==null?'등록':'수정',()=>editOpening(e)).className='alt annual-opening-edit';else add(editCell,'span','조회 전용');
  }
}

async function retirementSettlements(){
  if(!portalIsAdmin())throw Error('관리자만 접근할 수 있습니다.');
  const p=panel('연차퇴직정산');
  p.classList.add('retirement-settlement-page');
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
  const [current,staff,deps,saved]=await Promise.all([
    request('/rest/v1/rpc/hr_retirement_settlement_summary',{method:'POST',body:JSON.stringify({p_employee_no:null})}),
    list('employees','select=employee_no,department_id'),employeeDepartments(),
    request('/rest/v1/rpc/hr_retirement_records',{method:'POST',body:'{}'})
  ]);
  if(!p.isConnected)return;
  if(!Array.isArray(saved))throw Error('저장된 정산자료를 조회하지 못했습니다.');
  const records=new Map(saved.map(r=>[r.employee_no,r]));
  const departmentFor=employeeDepartmentLookup(deps);
  const departmentByNo=new Map(staff.map(e=>[e.employee_no,departmentFor(e)]));
  const departmentName=e=>departmentByNo.get(e.employee_no)??'미지정';
  const ordered=orderEmployeesByDepartment(current,departmentName);
  const groups={active:ordered.filter(e=>!e.termination_date),retired:ordered.filter(e=>e.termination_date)};
  const toolbar=add(p,'div');toolbar.className='retirement-page-tools';
  toolbar.setAttribute('role','group');toolbar.setAttribute('aria-label','정산 조회 구분');
  const buttons={};
  buttons.active=button(toolbar,'정산 계산 ('+groups.active.length+'명)',()=>render('active'));
  buttons.retired=button(toolbar,'퇴직자 정산 조회 ('+groups.retired.length+'명)',()=>render('retired'));
  buttons.saved=button(toolbar,'저장 정산내역 ('+records.size+'건)',()=>render('saved'));
  const content=add(p,'div');content.className='retirement-page-content';
  function render(mode,openNo){
    const retired=mode==='retired',rows=groups[mode]||[];
    for(const [key,b] of Object.entries(buttons)){
      b.classList.toggle('alt',key!==mode);b.setAttribute('aria-pressed',String(key===mode));
    }
    content.replaceChildren();
    if(mode==='saved'){
      const savedPanel=add(content,'section');savedPanel.className='retirement-panel';savedPanel.hidden=true;
      const details=add(savedPanel,'div');const close=button(savedPanel,'닫기',()=>{savedPanel.hidden=true;});close.className='alt';
      add(content,'p','임시저장 및 확정자료를 조회합니다. 확정자료는 저장 당시의 수치 그대로 보존됩니다.').className='retirement-note';
      if(!records.size){add(content,'p','저장된 정산자료가 없습니다.');return;}
      const t=table(content,['사번','성명','퇴사일','상태','정산일수','통상일급','퇴직연차수당','저장/확정일','처리']);
      t.classList.add('staff-order-table','staff-compact-table');
      for(const r of [...records.values()].sort((a,b)=>String(b.updated_at).localeCompare(a.updated_at))){
        const tr=t.insertRow();
        for(const v of [r.employee_no,r.employee_name,r.last_date,retirementRecordStatus(r),retirementFormat(r.settlement),r.wage==null?'미입력':retirementWon(r.wage),r.allowance==null?'미산출':retirementWon(r.allowance),retirementRecordDate(r.confirmed_at||r.updated_at)])add(tr,'td',v);
        const actions=tr.insertCell();
        button(actions,'조회',()=>{retirementStoredDetails(details,r);savedPanel.hidden=false;savedPanel.scrollIntoView({block:'start',behavior:'smooth'});}).className='alt retirement-row-button';
        if(r.status==='draft'&&ordered.some(e=>e.employee_no===r.employee_no)){
          button(actions,'수정',()=>render(groups.retired.some(e=>e.employee_no===r.employee_no)?'retired':'active',r.employee_no)).className='alt retirement-row-button';
        }
      }
      return;
    }
    add(content,'p',retired?'등록된 마지막 재직일 기준으로 퇴직자 정산내역을 조회·계산합니다.':'재직 중인 연차관리대상자의 퇴직 예정일 기준 정산일수를 계산합니다.').className='retirement-note';
    if(!rows.length){add(content,'p',retired?'등록된 퇴직자가 없습니다.':'정산 대상 재직자가 없습니다.');return;}
    const states=new Map();
    const openRetirement=retirementSettlementPanel(content,rows,today,records,r=>{
      buttons.saved.textContent='저장 정산내역 ('+records.size+'건)';
      const state=states.get(r.employee_no);if(state)state.textContent=retirementRecordStatus(r);
    });
    const t=table(content,['No.','부서','사번','성명','입사일',...(retired?['퇴사일']:[]),'장부 잔여','정산 상태','퇴직정산']);
    t.classList.add('staff-order-table','staff-compact-table');
    for(const [index,e] of rows.entries()){
      const tr=t.insertRow();
      [index+1,departmentName(e),e.employee_no,e.name,e.hire_date,...(retired?[e.termination_date]:[]),e.balance==null?'미등록':e.balance].forEach(v=>add(tr,'td',String(v??'—')));
      const state=add(tr,'td',retirementRecordStatus(records.get(e.employee_no)));states.set(e.employee_no,state);
      button(tr.insertCell(),'조회 / 계산',()=>openRetirement(e.employee_no)).className='alt retirement-row-button';
    }
    if(openNo)openRetirement(openNo);
  }
  render('active');
}
