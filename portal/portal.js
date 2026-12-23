'use strict';
const endpoint = 'https://eglcxrzbycpqxyhszimt.supabase.co';
const apikey = 'sb_publishable_RHIWnn6gkU9LzkGbjrVmOw_3nE4830O';
const get = id => document.getElementById(id);
const workspace = get('workspace');
let token = '', epoch = 0, expiry;
const portalSessionKey='hr.portal.session.v1', portalPageKey='hr.portal.page.v1';
function clearStoredPortalSession(){try{sessionStorage.removeItem(portalSessionKey);sessionStorage.removeItem(portalPageKey);}catch{}}
function reset({preserveSession=false}={}) {
  if(!preserveSession)clearStoredPortalSession();
  const restoring=preserveSession&&Boolean(peekPortalSession());
  setPortalRestoringVisual(restoring);
  epoch++;
  clearTimeout(expiry);
  token = '';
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
  const response = await fetch(endpoint + path, {...options, cache:'no-store',
    headers:{apikey, ...(token && {Authorization:'Bearer '+token}), 'Content-Type':'application/json', ...options.headers}});
  if (version !== epoch) throw Error('세션이 변경되었습니다.');
  if (response.status === 401 && token) {reset();openLogin();}
  if (!response.ok) throw Error(response.status === 401 ? '다시 로그인해 주세요.' : '요청을 처리하지 못했습니다. 입력값과 계정 권한을 확인하세요.');
  const body = await response.text();
  if (version !== epoch) throw Error('세션이 변경되었습니다.');
  return body ? JSON.parse(body) : null;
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
async function ledger(){
  if(!portalIsAdmin())throw Error('관리자만 접근할 수 있습니다.');
  const p=panel('연차관리대장');
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
  const [employees,staff,deps]=await Promise.all([
    request('/rest/v1/rpc/hr_leave_usage_summary',{method:'POST',body:JSON.stringify({p_all:true})}),
    list('employees','select=employee_no,department_id'),employeeDepartments()
  ]);
  if(!p.isConnected)return;
  const departmentFor=employeeDepartmentLookup(deps);
  const departmentByNo=new Map(staff.map(e=>[e.employee_no,departmentFor(e)]));
  const departmentName=e=>departmentByNo.get(e.employee_no)??'미지정';
  const sorted=orderEmployeesByDepartment(employees,departmentName);
  add(p,'p',today+' 기준 · 연차관리 적용 '+sorted.length+'명 · 사용연차는 취소·복원 차감 후 일수이며, 잔여연차에는 추가 부여·소멸 등도 반영됩니다.');
  add(p,'p','회기 참고일수는 1월 1일 회기 시작과 출근율 80% 이상을 가정한 연초 부여 예상치입니다. 월 개근분은 별도이며 퇴직 정산은 아래 버튼에서 계산합니다.');
  const openRetirement=retirementSettlementPanel(p,sorted,today);
  const t=table(p,['No.','부서','사번','성명','입사일','회기 참고일수','기초 기준일','기초연차','사용연차','장부 잔여','퇴직정산']);t.classList.add('staff-order-table');
  for(const [index,e] of sorted.entries()){
    const row=t.insertRow();
    [index+1,departmentName(e),e.employee_no,e.name,e.hire_date,fiscalReference(e.hire_date,Number(today.slice(0,4))).toLocaleString('ko-KR',{maximumFractionDigits:3}),e.as_of??'미등록',e.opening??'—',e.used??'—',e.balance??'—'].forEach(v=>add(row,'td',String(v)));
    button(row.insertCell(),'계산',()=>openRetirement(e.employee_no)).className='alt retirement-row-button';
  }
}

