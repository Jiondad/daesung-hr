// Pre-paint only: a saved credential is a hint, never an authorization decision.
const portalTabCredentialKey='hr.portal.session.v1';
const portalDeviceCredentialKey='hr.portal.device-session.v1';
function portalStoredCredential(persistent=false){
  try{
    const storage=persistent?localStorage:sessionStorage;
    const data=JSON.parse(storage.getItem(persistent?portalDeviceCredentialKey:portalTabCredentialKey)||'null');
    if(!data||typeof data.access_token!=='string'||!data.access_token.trim()||!Number.isFinite(data.expires_at))return null;
    const refreshable=typeof data.refresh_token==='string'&&data.refresh_token.length>0&&typeof data.client_id==='string'&&typeof data.user_id==='string';
    if(persistent&&(!refreshable||!navigator.locks?.request))return null;
    if(data.expires_at<=Date.now()&&!refreshable)return null;
    return {...data,persistent};
  }catch{return null;}
}
function peekPortalSession(){return portalStoredCredential(false)||portalStoredCredential(true);}
function setPortalRestoringVisual(active){
  document.documentElement.classList.toggle('portal-restoring',Boolean(active));
}
setPortalRestoringVisual(Boolean(peekPortalSession()));
