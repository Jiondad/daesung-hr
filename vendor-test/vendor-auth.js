'use strict';
// The vendor's existing login token is not a Supabase Auth access token.
const vendorRemember='hr.vendor.trial.remember.v2';
let vendorLoginBusy=false;
function closeAccountMenu(){get('accountMenu').hidden=true;get('accountButton').setAttribute('aria-expanded','false');}
function vendorSignedOut(){
 token='';portalSession=null;vendorState=null;vendorFetched=0;epoch++;
 try{sessionStorage.removeItem(VENDOR_SESSION);sessionStorage.removeItem(portalPageKey);}catch{}
 workspace.replaceChildren();get('menu').replaceChildren();
 get('portalSidebar').hidden=true;get('portalLayout').classList.add('signed-out');get('login').hidden=false;get('activate').hidden=true;get('portalRestoreStatus').hidden=true;get('vendorEmployeeHost').hidden=true;
 get('credentials').elements.password.value='';closeAccountMenu();
}
async function vendorChoose(no){
 const e=vendorEmp(no);if(!e||e.archived_at||e.termination_date)throw Error('재직 테스트 직원만 선택할 수 있습니다.');
 portalSession={id:e.id,employee_no:e.employee_no,name:e.name,role:'super_admin',authId:'vendor-synthetic'};
 get('vendorEmployee').value=e.employee_no;mountPortalMenu();
 await portalNavigate('home',{}, {history:'replace'});
}
function vendorFillSelector(){
 const sel=get('vendorEmployee');sel.replaceChildren();
 for(const e of vendorEmployees().filter(x=>!x.archived_at&&!x.termination_date))option(sel,e.employee_no,e.employee_no+' · '+e.name);
 sel.value=portalSession?.employee_no||'990001';
}
async function vendorSignedIn(){
 vendorLoad();
 await vendorRefresh(true);
 get('login').hidden=true;get('portalSidebar').hidden=false;get('portalLayout').classList.remove('signed-out');get('portalRestoreStatus').hidden=true;get('vendorEmployeeHost').hidden=false;
 vendorFillSelector();await vendorChoose('990001');
}
async function vendorLogin(employee,password){
 const r=await vendorRPC('hr_vendor_login_v1',{p_employee_no:employee,p_password:password});
 if(!r?.ok)throw Error('테스트 사번·비밀번호 또는 계정 만료 여부를 확인해 주세요.');
 token=r.token;try{sessionStorage.setItem(VENDOR_SESSION,token);}catch{}
 await vendorSignedIn();
}
async function vendorLogout(){if(!confirm('테스트홈에서 로그아웃하시겠습니까?'))return;try{await vendorAction('logout');}catch{}vendorSignedOut();}
// The real password and the vendor credential are deliberately not changed by this test form.
function vendorPersonalSettings(){
 const p=panel('개인설정');add(p,'p',portalSession.name+' · '+portalSession.employee_no);
 button(p,'기본 결재선 편집',()=>approvalRouteEditor());mountPushSettings(p);add(p,'h2','비밀번호 변경');
 add(p,'p','비밀번호 변경 테스트 전용 · 현재 시험용 비밀번호 test1234 · 실제 업체 계정 비밀번호 미변경');
 const form=add(p,'form');form.className='settings-form';const current=formField(form,'현재 비밀번호','input'),next=formField(form,'새 비밀번호','input'),verify=formField(form,'새 비밀번호 확인','input');
 for(const x of [current,next,verify]){x.type='password';x.required=true;}
 const status=add(form,'p');status.className='password-save-status';status.setAttribute('role','status');const b=add(form,'button','저장');b.type='submit';
 form.onsubmit=e=>{e.preventDefault();const valid=current.value==='test1234'&&/[A-Za-z]/.test(next.value)&&/[0-9]/.test(next.value)&&next.value.length>=6&&next.value===verify.value&&next.value!==current.value;status.textContent=valid?'테스트 비밀번호 변경 확인 완료 (실제 비밀번호 미변경)':'현재 시험용 비밀번호, 영문·숫자 6자 이상 및 새 비밀번호 일치 여부를 확인하세요.';status.dataset.state=valid?'success':'error';[current,next,verify].forEach(x=>x.value='');};
}
// Keep all production menu groups/IDs, with one additional isolated ERP payload inspector.
for(const entry of commonPortalMenus)if(entry[0]==='settings')entry[2]=vendorPersonalSettings;
adminPortalMenus.push(['preview','ERP 전송 미리보기',vendorPreview]);
portalMenuPaths.preview='M4 4h16v16H4zM8 8h8M8 12h8M8 16h5';
get('vendorEmployee').onchange=()=>vendorChoose(get('vendorEmployee').value).catch(e=>get('message').textContent=e.message);
get('accountButton').onclick=()=>{if(!portalSession){get('login').scrollIntoView();return;}const menu=get('accountMenu');menu.hidden=!menu.hidden;get('accountButton').setAttribute('aria-expanded',String(!menu.hidden));};
get('accountManage').onclick=()=>{closeAccountMenu();portalNavigate('settings');};get('accountLogout').onclick=vendorLogout;
get('credentials').onsubmit=async ev=>{
 ev.preventDefault();if(vendorLoginBusy)return;vendorLoginBusy=true;
 const f=ev.target,b=f.querySelector('button');b.disabled=true;get('message').textContent='';
 try{const no=f.elements.employee_no.value.trim();await vendorLogin(no,f.elements.password.value);if(f.elements.remember.checked)localStorage.setItem(vendorRemember,no);else localStorage.removeItem(vendorRemember);}
 catch(e){vendorSignedOut();get('message').textContent=e.message;}finally{f.elements.password.value='';vendorLoginBusy=false;b.disabled=false;}
};
(async()=>{try{const id=localStorage.getItem(vendorRemember);if(id){get('credentials').elements.employee_no.value=id;get('credentials').elements.remember.checked=true;}token=sessionStorage.getItem(VENDOR_SESSION)||'';if(token)await vendorSignedIn();else vendorSignedOut();}catch(e){vendorSignedOut();get('message').textContent='테스트 세션을 다시 로그인해 주세요.';}})();
