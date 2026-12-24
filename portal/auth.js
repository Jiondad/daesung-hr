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
  const keep=form.elements.keep_login;if(keep&&!navigator.locks?.request){keep.checked=false;keep.disabled=true;}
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
  try{if(managedSession)await ensurePortalAccess();}catch{}
  const access=token;
  reset();openLogin();
  try{if(access)await request('/auth/v1/logout?scope=local',{method:'POST',headers:{Authorization:'Bearer '+access}});}
  catch{get('message').textContent='이 기기에서 로그아웃했습니다. 서버 연결 상태를 확인해 주세요.';}
}
get('cancelActivation').onclick=()=>{get('activationForm').reset();openLogin();};
get('credentials').elements.remember.onchange=event=>{if(!event.target.checked)try{localStorage.removeItem('hr.rememberedEmployee');}catch{}};
let restoringSession=false, restoreRetry=false, activationKeepLogin=false;
const refreshBuffer=60000;
class PortalInvalidSession extends Error{}
function credentialFromAuth(session,previous=null,persistent=false){
  const expiresAt=session.expires_at?Number(session.expires_at)*1000:Date.now()+Number(session.expires_in)*1000;
  if(typeof session.access_token!=='string'||!session.access_token||!Number.isFinite(expiresAt)||expiresAt<=Date.now()||
     typeof session.refresh_token!=='string'||!session.refresh_token||!session.user?.id||
     previous?.user_id&&previous.user_id!==session.user.id)throw new PortalInvalidSession('인증 세션이 유효하지 않습니다.');
  return {access_token:session.access_token,refresh_token:session.refresh_token,expires_at:expiresAt,user_id:session.user.id,client_id:previous?.client_id||crypto.randomUUID(),persistent};
}
function persistPortalSession(record=managedSession){
  if(!record)return;
  const {persistent,...data}=record;
  try{
    if(persistent){
      localStorage.setItem(portalDeviceCredentialKey,JSON.stringify(data));
      sessionStorage.removeItem(portalSessionKey);
    }else sessionStorage.setItem(portalSessionKey,JSON.stringify(data));
  }catch{
    // A browser that denies persistent storage can still retain a tab session.
    if(persistent){record.persistent=false;try{sessionStorage.setItem(portalSessionKey,JSON.stringify(data));}catch{}}
  }
}
function sessionExpired(message='세션이 만료되었습니다. 다시 로그인하세요.'){
  restoreRetry=false;reset();openLogin();get('message').textContent=message;
}
function scheduleSessionCheck(delay){
  clearTimeout(expiry);
  if(!managedSession)return;
  const lead=managedSession.refresh_token?refreshBuffer:0;
  expiry=setTimeout(()=>{if(!document.hidden)void maintainPortalSession();},delay??Math.max(1000,managedSession.expires_at-Date.now()-lead));
}
async function fetchRefresh(record){
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),15000);
  try{
    const response=await fetch(endpoint+'/auth/v1/token?grant_type=refresh_token',{
      method:'POST',cache:'no-store',headers:{apikey,'Content-Type':'application/json'},
      body:JSON.stringify({refresh_token:record.refresh_token}),signal:controller.signal
    });
    if([400,401,403].includes(response.status))throw new PortalInvalidSession('로그인 유지가 종료되었습니다.');
    if(!response.ok)throw Error('인증 서버 연결을 확인해 주세요.');
    return credentialFromAuth(await response.json(),record,record.persistent);
  }finally{clearTimeout(timeout);}
}
async function verifyPortalIdentity(userId,accessToken){
  const opts={headers:{Authorization:'Bearer '+accessToken}};
  const [roles,selfRows]=await Promise.all([
    request('/rest/v1/user_roles?select=role&enabled=eq.true&user_id=eq.'+userId,opts),
    request('/rest/v1/employees?select=id,name,employee_no,termination_date&archived_at=is.null&auth_user_id=eq.'+userId,opts)
  ]);
  const self=selfRows[0];
  if(roles.length!==1||!self||self.termination_date&&self.termination_date<=todaySeoul())throw new PortalInvalidSession('인사 계정 또는 권한이 유효하지 않습니다.');
  return {...self,authId:userId,role:roles[0].role};
}
async function ensurePortalAccess({force=false,rejectedToken=null}={}){
  let current=managedSession;
  if(!current)return;
  if(refreshFlight)return refreshFlight;
  if(current.persistent){
    const shared=portalStoredCredential(true);
    if(!shared||shared.client_id!==current.client_id){
      sessionExpired('이 기기의 로그인 상태가 변경되었습니다.');throw new PortalInvalidSession('로그인 상태가 변경되었습니다.');
    }
    if(shared.access_token!==current.access_token){managedSession=current=shared;token=shared.access_token;}
  }
  const version=epoch;
  if(!current.refresh_token){
    if(current.expires_at<=Date.now()||force){sessionExpired();throw new PortalInvalidSession('세션이 만료되었습니다.');}
    scheduleSessionCheck();return;
  }
  if((!force||rejectedToken&&current.access_token!==rejectedToken)&&current.expires_at>Date.now()+refreshBuffer){scheduleSessionCheck();return;}
  const work=async()=>{
    let record=managedSession;
    if(version!==epoch||!record)throw Error('세션이 변경되었습니다.');
    if(record.persistent){
      const shared=portalStoredCredential(true);
      if(!shared||shared.client_id!==record.client_id)throw new PortalInvalidSession('이 기기의 로그인 상태가 변경되었습니다.');
      record=shared;
      if(record.access_token!==managedSession.access_token){
        managedSession=record;token=record.access_token;
        if(record.expires_at>Date.now()+refreshBuffer&&(!force||record.access_token!==rejectedToken)){scheduleSessionCheck();return;}
      }
    }
    if(record.expires_at>Date.now()+refreshBuffer&&(!force||rejectedToken&&record.access_token!==rejectedToken)){scheduleSessionCheck();return;}
    const next=await fetchRefresh(record);
    if(version!==epoch||!managedSession)throw Error('세션이 변경되었습니다.');
    if(record.persistent&&portalStoredCredential(true)?.client_id!==record.client_id)throw new PortalInvalidSession('이 기기의 로그인 상태가 변경되었습니다.');
    managedSession=next;token=next.access_token;
    // Save the rotated token immediately, before any further network request.
    persistPortalSession(next);
    if(portalSession){
      const verified=await verifyPortalIdentity(next.user_id,next.access_token);
      if(version!==epoch)throw Error('세션이 변경되었습니다.');
      // Never silently retain administrative UI when permission has changed.
      if(verified.role!==portalSession.role)throw new PortalInvalidSession('계정 권한이 변경되었습니다. 다시 로그인하세요.');
      portalSession=verified;
    }
    scheduleSessionCheck();
  };
  const task=(async()=>{
    try{
      if(current.persistent)await navigator.locks.request('daesung-hr-device-session',work);
      else await work();
    }catch(error){
      if(version!==epoch)throw error;
      if(error instanceof PortalInvalidSession||error.status===401||error.status===403){sessionExpired(error.message);throw error;}
      // Offline, timeout or server outage must not discard a valid refresh token.
      scheduleSessionCheck(15000);
      if(force||!managedSession||managedSession.expires_at<=Date.now())throw error;
    }
  })();
  refreshFlight=task;
  try{await task;}finally{if(refreshFlight===task)refreshFlight=null;}
}
async function maintainPortalSession(){
  if(!managedSession||restoringSession)return;
  try{await ensurePortalAccess();}
  catch(e){if(managedSession&&!document.hidden)get('message').textContent='연결 복구 중입니다. 로그인 상태는 유지됩니다.';}
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden){if(restoreRetry)void restorePortalSession();else void maintainPortalSession();}});
window.addEventListener('focus',()=>{if(restoreRetry)void restorePortalSession();else void maintainPortalSession();});
window.addEventListener('online',()=>{if(restoreRetry)void restorePortalSession();else void maintainPortalSession();});
window.addEventListener('storage',event=>{
  if(event.key!==portalDeviceCredentialKey||!managedSession?.persistent)return;
  const shared=portalStoredCredential(true);
  if(!shared||shared.client_id!==managedSession.client_id){
    // Do not delete a new login written by another tab.
    reset({preserveSession:true});openLogin();get('message').textContent='다른 탭에서 로그인 상태가 변경되었습니다.';
  }else if(shared.access_token!==managedSession.access_token){
    managedSession=shared;token=shared.access_token;scheduleSessionCheck();
  }
});
async function attachPortalSession(user,expiresAt,preferred='home',preferredOptions={}){
  if(!user?.id||!token||!Number.isFinite(expiresAt)||expiresAt<=Date.now())throw new PortalInvalidSession('세션이 만료되었습니다.');
  const currentEpoch=epoch;
  const verified=await verifyPortalIdentity(user.id,token);
  if(currentEpoch!==epoch)throw Error('세션이 변경되었습니다.');
  portalSession=verified;
  if(!managedSession)managedSession={access_token:token,expires_at:expiresAt,persistent:false};
  persistPortalSession();scheduleSessionCheck();
  mountPortalMenu();
  closeAccountMenu();
  get('accountButton').setAttribute('aria-controls','accountMenu');
  get('accountButton').setAttribute('aria-label','계정관리 메뉴');get('accountButton').title='계정관리 메뉴';
  get('login').hidden=true;get('activate').hidden=true;get('portalSidebar').hidden=false;
  get('portalLayout').classList.remove('signed-out');
  get('accountButton').setAttribute('aria-expanded','false');
  setPortalRestoringVisual(false);
  const target=typeof pushTarget==='function'?pushTarget():null;
  const page=target?(target==='settings'?'settings':target==='news'?'news':'inbox'):portalMenus().some(m=>m[0]===preferred)?preferred:'home';
  if(typeof reconcilePushOwner==='function')void reconcilePushOwner();
  try{await portalNavigate(page,target&&target!=='settings'&&target!=='news'?{filter:target}:target?{}:preferredOptions,{history:'replace'});if(target)clearPushTarget();}catch(e){if(portalSession)get('message').textContent='자료를 조회하지 못했습니다. 메뉴를 다시 선택하세요.';}
}
async function restorePortalSession(){
  if(restoringSession)return;
  const saved=peekPortalSession();
  if(!saved){restoreRetry=false;clearStoredPortalSession();openLogin();return;}
  let page='home',options={};try{page=sessionStorage.getItem(portalPageKey)||'home';}catch{}
  if(typeof portalHistoryRoute==='function'){const current=portalHistoryRoute();if(current){page=current.page;options=current.options;}}
  restoringSession=true;restoreRetry=false;
  reset({preserveSession:true});managedSession=saved;token=saved.access_token;
  const version=epoch,submit=get('credentials').querySelector('button');submit.disabled=true;
  get('message').textContent='';if(get('portalRestoreStatus'))get('portalRestoreStatus').textContent='로그인 상태 확인 중…';
  try{
    await ensurePortalAccess();
    if(version!==epoch)throw Error('세션이 변경되었습니다.');
    const user=await request('/auth/v1/user',{headers:{Authorization:'Bearer '+token}});
    if(managedSession?.user_id&&user.id!==managedSession.user_id)throw new PortalInvalidSession('계정 확인 실패');
    await attachPortalSession(user,managedSession.expires_at,page,options);
  }catch(e){
    if(version!==epoch)return;
    if(e instanceof PortalInvalidSession||[400,401,403].includes(e.status)||!peekPortalSession()){
      sessionExpired('로그인 상태를 확인할 수 없습니다. 다시 로그인하세요.');
    }else{
      reset({preserveSession:true});restoreRetry=true;
      if(get('portalRestoreStatus'))get('portalRestoreStatus').textContent='연결 복구 중… 로그인 상태를 유지합니다.';
      expiry=setTimeout(()=>{if(!document.hidden)void restorePortalSession();},15000);
    }
  }finally{restoringSession=false;submit.disabled=false;}
}
window.addEventListener('pageshow',event=>{if(event.persisted)void restorePortalSession();});
async function signIn(employee_no,password,keepLogin=false){
  const email=employee_no+'@hr.daesung.invalid';
  reset();get('message').textContent='';restoreRetry=false;
  try{
    const session=await request('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email,password})});
    managedSession=credentialFromAuth(session,null,Boolean(keepLogin&&navigator.locks?.request));
    token=managedSession.access_token;
    await attachPortalSession(session.user,managedSession.expires_at);
  }catch(e){reset();openLogin();get('message').textContent='사번과 비밀번호 또는 계정 활성화 상태를 확인하세요.';}
}
get('credentials').onsubmit=async event=>{
  event.preventDefault();if(restoringSession)return;const form=event.target;
  const employee_no=form.elements.employee_no.value.trim(),password=form.elements.password.value;
  if(!/^\d{6}$/.test(employee_no))return;
  try{if(form.elements.remember.checked)localStorage.setItem('hr.rememberedEmployee',employee_no);else localStorage.removeItem('hr.rememberedEmployee');}catch{}
  const keepLogin=Boolean(form.elements.keep_login?.checked);
  if(password==='1234'){
    activationKeepLogin=keepLogin;
    form.reset();get('login').hidden=true;get('activationForm').reset();
    get('activationForm').elements.employee_no.value=employee_no;
    get('activate').hidden=false;get('activationForm').elements.activation_code.focus();
    get('message').textContent='';return;
  }
  const submit=form.querySelector('button');submit.disabled=true;
  try{await signIn(employee_no,password,keepLogin);}finally{submit.disabled=false;}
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
    form.reset();await signIn(employee_no,pw,activationKeepLogin);
  }catch(e){get('message').textContent='개별 인증키와 사번을 확인하세요. 인증키 만료 또는 5회 실패 시 관리자에게 재발급을 요청하세요. 이미 변경했다면 새 비밀번호를 사용하세요.';}
  finally{submit.disabled=false;}
};

// Revalidate saved credentials before showing employee data; passwords are never stored.
restorePortalSession();
