'use strict';
const endpoint = 'https://eglcxrzbycpqxyhszimt.supabase.co';
const apikey = 'sb_publishable_RHIWnn6gkU9LzkGbjrVmOw_3nE4830O';
const get = id => document.getElementById(id);
const workspace = get('workspace');
let token = '', epoch = 0, expiry;
function reset() {
  epoch++;
  clearTimeout(expiry);
  token = '';
  workspace.replaceChildren();
  get('menu').replaceChildren();
  get('login').hidden = false;
  get('credentials').reset();
}
window.addEventListener('pagehide', reset);
async function request(path, options = {}) {
  const version = epoch;
  const response = await fetch(endpoint + path, {...options, cache:'no-store',
    headers:{apikey, ...(token && {Authorization:'Bearer '+token}), 'Content-Type':'application/json', ...options.headers}});
  if (version !== epoch) throw Error('세션이 변경되었습니다.');
  if (response.status === 401 && token) reset();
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
}
function panel(title) {
  workspace.replaceChildren();
  const section = add(workspace,'section');
  section.className='module';
  add(section,'h1',title);
  return section;
}
const list = (table, query) => request('/rest/v1/'+table+'?'+query);
const columns = 'id,employee_no,name,department_id,position_rank,hire_date,original_hire_date,promotion_date,termination_date';
const staffList = () => list('employees','select='+columns+'&order=position_rank.asc.nullslast,promotion_date.asc.nullslast,original_hire_date.asc.nullslast,employee_no.asc');
function table(parent, headings) {
  const container=add(parent,'div'); container.className='scrollTable';
  const t=add(container,'table');
  const h=t.insertRow();
  headings.forEach(x=>add(h,'th',x));
  return t;
}
async function master() {
  const p=panel('임직원마스터');
  const [staff,deps,ranks]=await Promise.all([staffList(),list('departments','select=id,name&order=name'),list('positions','select=rank,name&order=rank')]);
  const t=table(p,['사번','성명','부서','직급','입사일','관리']);
  for (const employee of staff) {
    const row=t.insertRow();
    [employee.employee_no,employee.name,deps.find(d=>d.id===employee.department_id)?.name,ranks.find(r=>r.rank===employee.position_rank)?.name,employee.hire_date].forEach(v=>add(row,'td',v||'—'));
    button(row.insertCell(),'수정',()=>edit(employee,deps,ranks));
  }
}
function edit(employee,deps,ranks) {
  const p=panel(employee.employee_no+' · 인사정보 수정');
  const fields={name:'성명',department_id:'부서',position_rank:'직급',hire_date:'입사일',original_hire_date:'최초입사일',promotion_date:'최근승진일',termination_date:'퇴사일'};
  const form=add(p,'form'); form.className='fields';
  for(const [key,label] of Object.entries(fields)) {
    const host=add(form,'label',label);
    const options=key==='department_id'?deps.map(d=>[d.id,d.name]):key==='position_rank'?ranks.map(r=>[r.rank,r.name]):null;
    const input=add(host,options?'select':'input');
    if(options) {input.add(new Option('미지정','')); options.forEach(([id,name])=>input.add(new Option(name,id)));}
    else input.type=key==='name'?'text':'date';
    input.name=key;input.value=employee[key]??''; input.required=['name','hire_date'].includes(key);
  }
  const save=add(form,'button','저장');button(p,'취소',master);
  form.onsubmit=async event=>{
    event.preventDefault(); save.disabled=true;
    try {
      const patch={}, filters=new URLSearchParams({id:'eq.'+employee.id,select:'id'});
      for(const key of Object.keys(fields)){
        let value=form.elements[key].value.trim()||null;
        if(key==='name'&&!value) throw Error('성명을 입력하세요.');
        if(key==='position_rank'&&value) value=Number(value);
        if(value!==employee[key]){
          patch[key]=value;
          filters.set(key,employee[key]===null?'is.null':'eq.'+employee[key]);
        }
      }
      if(Object.keys(patch).length){
        const changed=await request('/rest/v1/employees?'+filters,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify(patch)});
        if(changed.length!==1)throw Error('다른 사용자가 수정했거나 권한이 변경되었습니다. 목록에서 다시 열어 주세요.');
      }
      await master();get('message').textContent='저장했습니다.';
    }catch(e){get('message').textContent=e.message;}finally{save.disabled=false;}
  };
}
async function ledger(){
  const p=panel('연차관리대장');
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
  const employees=await request('/rest/v1/rpc/hr_leave_ledger',{method:'POST',body:'{}'});
  add(p,'p',today+' 기준 · 기초일 마감 이후 등록된 변동을 합산합니다.');
  add(p,'p','회기 참고일수는 1월 1일 회기 시작과 출근율 80% 이상을 가정한 연초 부여 예상치입니다. 월 개근분과 퇴직 정산은 별도입니다.');
  const t=table(p,['사번','성명','입사일','회기 참고일수','기초 기준일','기초연차','이후 변동','장부 잔여']);
  for(const e of employees){
    const row=t.insertRow();
    [e.employee_no,e.name,e.hire_date,fiscalReference(e.hire_date,Number(today.slice(0,4))).toLocaleString('ko-KR',{maximumFractionDigits:3}),e.as_of??'미등록',e.opening??'—',e.movement??'—',e.balance??'—'].forEach(v=>add(row,'td',String(v)));
  }
}
get('credentials').onsubmit=async event=>{
  event.preventDefault();const form=event.target;
  const email=form.email.value.trim(),password=form.password.value;
  reset();get('message').textContent='';
  try{
    const session=await request('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email,password})});
    token=session.access_token;
    expiry=setTimeout(()=>{reset();get('message').textContent='세션이 만료되었습니다.';},session.expires_in*1000);
    const roles=await list('user_roles','select=role&enabled=eq.true&user_id=eq.'+session.user.id);
    const [self]=await list('employees','select=name,employee_no&auth_user_id=eq.'+session.user.id);
    if(roles.length!==1||!self)throw Error('인사 계정 연결이 필요합니다.');
    get('login').hidden=true;
    const home=()=>add(panel('마이홈'),'p',self.name+' · '+self.employee_no);
    const menu=get('menu');button(menu,'마이홈',home);
    button(menu,"근태 · 제증명 결재",documents);
    button(menu,"급여명세서",payroll);
    if(['admin','super_admin'].includes(roles[0].role)){button(menu,'임직원마스터',master);button(menu,'연차관리대장',ledger);}
    button(menu,'로그아웃',async()=>{try{await request('/auth/v1/logout?scope=local',{method:'POST'});}finally{reset();}});
    home();
  }catch(e){reset();get('message').textContent=e.message;}
};
