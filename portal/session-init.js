// Synchronous pre-paint check: cached access token is only a restoration hint.
// No authorization or employee data is granted until the server revalidates it.
function peekPortalSession(){
  try{
    const data=JSON.parse(sessionStorage.getItem('hr.portal.session.v1')||'null');
    if(data&&typeof data.access_token==='string'&&data.access_token.trim()&&Number.isFinite(data.expires_at)&&data.expires_at>Date.now())return data;
  }catch{}
  return null;
}
function setPortalRestoringVisual(active){
  document.documentElement.classList.toggle('portal-restoring',Boolean(active));
}
setPortalRestoringVisual(Boolean(peekPortalSession()));
