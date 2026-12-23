function readRememberedId(){try{return localStorage.getItem('hr.rememberedEmployee')||'';}catch{return '';}}
function openLogin(){
  setPortalRestoringVisual(false);
  closeAccountMenu();
  get('accountButton').setAttribute('aria-controls','login');
  get('activate').hidden=true;
  get('login').hidden=false;
  get('accountButton').setAttribute('aria-expanded','true');
  const form=get('credentials');const remembered=readRememberedId();
  form.elements.employee_no.value=remembered;form.elements.remember.checked=!!remembered;
  form.elements.employee_no.focus();
}
function closeAccountMenu(restoreFocus=false){
  const menu=get('accountMenu');
  if(!menu)return;
  const wasOpen=!menu.hidden;menu.hidden=true;
  if(portalSession)get('accountButton').setAttribute('aria-expanded','false');
  if(wasOpen&&restoreFocus)get('accountButton').focus();
}
get('accountButton').onclick=()=>{
  if(restoringSession)return;
  if(token&&portalSession){
    const menu=get('accountMenu');if(!menu)return;
    menu.hidden=!menu.hidden;
    get('accountButton').setAttribute('aria-expanded',String(!menu.hidden));return;
  }
  if(!token)openLogin();
};
if(get('accountManage'))get('accountManage').onclick=async()=>{
  if(!portalSession||!token)return;
  closeAccountMenu(true);
  try{await portalNavigate('settings');}catch(e){get('message').textContent=e.message;}
};
if(get('accountLogout'))get('accountLogout').onclick=async()=>{
  if(!portalSession||!token)return;
  closeAccountMenu(true);
  if(confirm('로그아웃하시겠습니까?')){
    try{await logout();}catch{/* logout already clears the local session in finally */}
  }
};
document.addEventListener('click',event=>{
  const menu=get('accountMenu');
  if(menu&&!menu.hidden&&!menu.contains(event.target)&&!get('accountButton').contains(event.target))closeAccountMenu();
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&get('accountMenu')&&!get('accountMenu').hidden){event.preventDefault();closeAccountMenu(true);}
});
async function logout(){
  closeAccountMenu();
  if(typeof pushLogout==='function')await pushLogout();
  clearStoredPortalSession();
  try{if(token)await request('/auth/v1/logout?scope=local',{method:'POST'});}
  finally{reset();openLogin();}
}
get('cancelActivation').onclick=()=>{get('activationForm').reset();openLogin();};
get('credentials').elements.remember.onchange=event=>{if(!event.target.checked)try{localStorage.removeItem('hr.rememberedEmployee');}catch{}};
let restoringSession=false;
function readPortalSession(){
  const data=peekPortalSession();if(data)return data;
  clearStoredPortalSession();return null;
}
function persistPortalSession(accessToken,expiresAt){
  try{sessionStorage.setItem(portalSessionKey,JSON.stringify({access_token:accessToken,expires_at:expiresAt}));}catch{}
}
function sessionExpired(){
  reset();openLogin();get('message').textContent='세션이 만료되었습니다.';
}
async function attachPortalSession(user,expiresAt,preferred='home',preferredOptions={}){
  if(!user?.id||!token||!Number.isFinite(expiresAt)||expiresAt<=Date.now())throw Error('세션이 만료되었습니다.');
  const currentEpoch=epoch;
  clearTimeout(expiry);
  expiry=setTimeout(sessionExpired,Math.max(0,expiresAt-Date.now()));
  const [roles,selfRows]=await Promise.all([
    list('user_roles','select=role&enabled=eq.true&user_id=eq.'+user.id),
    list('employees','select=id,name,employee_no,termination_date&archived_at=is.null&auth_user_id=eq.'+user.id)
  ]);
  const self=selfRows[0];
  if(currentEpoch!==epoch||roles.length!==1||!self||self.termination_date&&self.termination_date<=todaySeoul())throw Error('인사 계정 또는 권한이 유효하지 않습니다.');
  portalSession={...self,authId:user.id,role:roles[0].role};
  persistPortalSession(token,expiresAt);
  mountPortalMenu();
  closeAccountMenu();
  get('accountButton').setAttribute('aria-controls','accountMenu');
  get('accountButton').setAttribute('aria-label','계정관리 메뉴');get('accountButton').title='계정관리 메뉴';
  get('login').hidden=true;get('activate').hidden=true;get('portalSidebar').hidden=false;
  get('portalLayout').classList.remove('signed-out');
  get('accountButton').setAttribute('aria-expanded','false');
  setPortalRestoringVisual(false);
  const target=typeof pushTarget==='function'?pushTarget():null;
  const page=target?(target==='settings'?'settings':'inbox'):portalMenus().some(m=>m[0]===preferred)?preferred:'home';
  if(typeof reconcilePushOwner==='function')void reconcilePushOwner();
  try{await portalNavigate(page,target&&target!=='settings'?{filter:target}:target?{}:preferredOptions,{history:'replace'});if(target)clearPushTarget();}catch(e){if(portalSession)get('message').textContent='자료를 조회하지 못했습니다. 메뉴를 다시 선택하세요.';}
}
async function restorePortalSession(){
  if(restoringSession)return;
  const saved=readPortalSession();
  if(!saved){openLogin();return;}
  let page='home',options={};try{page=sessionStorage.getItem(portalPageKey)||'home';}catch{}
  if(typeof portalHistoryRoute==='function'){const current=portalHistoryRoute();if(current){page=current.page;options=current.options;}}
  restoringSession=true;
  reset({preserveSession:true});token=saved.access_token;
  const submit=get('credentials').querySelector('button');submit.disabled=true;
  get('message').textContent='';
  try{
    const user=await request('/auth/v1/user');
    await attachPortalSession(user,saved.expires_at,page,options);
  }catch(e){reset();openLogin();get('message').textContent='로그인 상태를 확인할 수 없습니다. 다시 로그인하세요.';}
  finally{restoringSession=false;submit.disabled=false;}
}
window.addEventListener('pageshow',event=>{if(event.persisted)restorePortalSession();});
async function signIn(employee_no,password){
  const email=employee_no+'@hr.daesung.invalid';
  reset();get('message').textContent='';
  try{
    const session=await request('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email,password})});
    token=session.access_token;
    const expiresAt=session.expires_at?Number(session.expires_at)*1000:Date.now()+Number(session.expires_in)*1000;
    await attachPortalSession(session.user,expiresAt);
  }catch(e){reset();openLogin();get('message').textContent='사번과 비밀번호 또는 계정 활성화 상태를 확인하세요.';}
}
get('credentials').onsubmit=async event=>{
  event.preventDefault();if(restoringSession)return;const form=event.target;
  const employee_no=form.elements.employee_no.value.trim(),password=form.elements.password.value;
  if(!/^\d{6}$/.test(employee_no))return;
  try{if(form.elements.remember.checked)localStorage.setItem('hr.rememberedEmployee',employee_no);else localStorage.removeItem('hr.rememberedEmployee');}catch{}
  if(password==='1234'){
    form.reset();get('login').hidden=true;get('activationForm').reset();
    get('activationForm').elements.employee_no.value=employee_no;
    get('activate').hidden=false;get('activationForm').elements.activation_code.focus();
    get('message').textContent='';return;
  }
  const submit=form.querySelector('button');submit.disabled=true;
  try{await signIn(employee_no,password);}finally{submit.disabled=false;}
};
get('activationForm').onsubmit=async event=>{
  event.preventDefault();
  const form=event.target,pw=form.elements.new_password.value,employee_no=form.elements.employee_no.value;
  if(pw!==form.elements.confirm.value||pw.length<6||!/[A-Za-z]/.test(pw)||!/[0-9]/.test(pw)){
    get('message').textContent='영문과 숫자 6자 이상으로 설정하고 비밀번호 확인값을 일치시켜 주세요.';return;
  }
  const submit=form.querySelector('button');submit.disabled=true;
  try{
    await request('/functions/v1/hr-activate',{method:'POST',body:JSON.stringify({employee_no,initial_password:'1234',activation_code:form.elements.activation_code.value.trim(),new_password:pw})});
    form.reset();await signIn(employee_no,pw);
  }catch(e){get('message').textContent='개별 인증키와 사번을 확인하세요. 인증키 만료 또는 5회 실패 시 관리자에게 재발급을 요청하세요. 이미 변경했다면 새 비밀번호를 사용하세요.';}
  finally{submit.disabled=false;}
};

// A reload restores only an unexpired access token from this browser tab; never store passwords or refresh tokens.
restorePortalSession();
