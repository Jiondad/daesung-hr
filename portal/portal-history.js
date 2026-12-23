// Browser history contains only navigation metadata. Never write HR form inputs,
// credentials or employee records to history.state, URLs or browser storage.
const portalHistoryFilters=new Set(['all','pending','mine','attendance','reference','reference-unread']);
function portalHistoryOptions(page,options={}){
  const safe={};
  if(page==='inbox'&&portalHistoryFilters.has(options.filter))safe.filter=options.filter;
  if(page==='news'&&typeof options.noticeId==='string'&&/^[0-9a-f-]{36}$/i.test(options.noticeId))safe.noticeId=options.noticeId;
  return safe;
}
function portalHistoryRoute(){
  const value=history.state?.hrPortal;
  if(!value||value.v!==1||typeof value.page!=='string'||typeof value.key!=='string')return null;
  return {v:1,key:value.key,page:value.page,options:portalHistoryOptions(value.page,value.options||{}),...(value.sub==='approval-route'?{sub:value.sub,parentKey:value.parentKey}:{})};
}
const portalTransientViews=new Map();
function portalHistoryReset(){portalTransientViews.clear();}
function portalHistoryRemember(key,value){
  portalTransientViews.set(key,value);
  while(portalTransientViews.size>24)portalTransientViews.delete(portalTransientViews.keys().next().value);
}
function portalHistoryRecord(page,options={},mode='push'){
  if(mode==='none')return;
  const current=portalHistoryRoute(),safe=portalHistoryOptions(page,options);
  const same=current&&!current.sub&&current.page===page&&JSON.stringify(current.options)===JSON.stringify(safe);
  if(same&&mode!=='replace')return;
  const next={v:1,key:same?current.key:crypto.randomUUID(),page,options:safe};
  const replace=mode==='replace'||!current;
  try{history[replace?'replaceState':'pushState']({hrPortal:next},'');}catch{/* Navigation remains usable without browser history support. */}
}
// The route editor is a separate screen. Keep the unsent attendance draft only
// in memory so Android/iOS Back returns to the form, not outside the portal.
function portalHistoryOpenApproval(back,returnOptions){
  const current=portalHistoryRoute();
  if(!current||current.sub||current.page!==back)return;
  const key=crypto.randomUUID();
  portalHistoryRemember(current.key,{options:returnOptions});
  portalHistoryRemember(key,{options:returnOptions});
  try{history.pushState({hrPortal:{v:1,key,page:back,options:current.options,sub:'approval-route',parentKey:current.key}},'');}catch{}
}
function portalHistoryReturnApproval(back,options,message=''){
  const current=portalHistoryRoute();
  if(current?.sub==='approval-route'&&current.page===back&&current.parentKey){
    portalHistoryRemember(current.parentKey,{options,message});history.back();return;
  }
  return portalNavigate(back,options,{history:'replace'}).then(()=>{if(message)get('message').textContent=message;});
}
window.addEventListener('popstate',async()=>{
  if(!portalSession||!token)return;
  const route=portalHistoryRoute();
  if(typeof closeAccountMenu==='function')closeAccountMenu();
  const allowed=route&&portalMenus().some(m=>m[0]===route.page);
  try{
    if(!allowed){await portalNavigate('home',{},{history:'replace'});return;}
    const remembered=portalTransientViews.get(route.key);
    if(route.sub==='approval-route'&&remembered&&typeof approvalRouteEditor==='function'){
      await approvalRouteEditor(route.page,remembered.options,{fromHistory:true});return;
    }
    if(remembered)portalTransientViews.delete(route.key); // One-time draft restoration, never replay a submitted form.
    await portalNavigate(route.page,{...route.options,...(remembered?.options||{})},{history:route.sub?'replace':'none'});
    if(remembered?.message)get('message').textContent=remembered.message;
  }catch(e){get('message').textContent=e.message||'이전 화면을 다시 불러오지 못했습니다.';}
});
