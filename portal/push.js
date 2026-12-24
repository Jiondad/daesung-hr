// Web Push stores no credentials in the service worker. Each device opts in explicitly.
const pushLocalKey='hr.webpush.device.v1';
function pushLocal(){
 try{const d=JSON.parse(localStorage.getItem(pushLocalKey)||'null');return d&&typeof d.id==='string'&&typeof d.owner==='string'?d:null;}catch{return null;}
}
function savePushLocal(d){if(d)localStorage.setItem(pushLocalKey,JSON.stringify(d));else localStorage.removeItem(pushLocalKey);}
function pushSupported(){return window.isSecureContext&&'Notification' in window&&'serviceWorker' in navigator&&'PushManager' in window;}
function pushKeyBytes(s){const padded=s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4);return Uint8Array.from(atob(padded),c=>c.charCodeAt(0));}
let pushRegistrationPromise=null;
function pushRegistration(){
 if(!pushRegistrationPromise)pushRegistrationPromise=(async()=>{
   await navigator.serviceWorker.register(new URL('push-sw.js',location.href),{scope:'./'});
   return Promise.race([navigator.serviceWorker.ready,new Promise((_,rej)=>setTimeout(()=>rej(Error('서비스 준비 지연')),10000))]);
 })().catch(e=>{pushRegistrationPromise=null;throw e;});
 return pushRegistrationPromise;
}
async function disableCurrentPush(){
 const local=pushLocal();
 try{if(local&&token&&portalSession?.authId===local.owner)await rpc('hr_push_disable',{p_device:local.id});}catch{/* Local unsubscribe below is still attempted. */}
 try{if(pushSupported()){const reg=await navigator.serviceWorker.getRegistration(new URL('./',location.href));const sub=await reg?.pushManager.getSubscription();if(sub)await sub.unsubscribe();}}catch{}
 try{savePushLocal(null);}catch{}
}
// Called on explicit logout only, not on tab close, refresh or session expiration.
async function pushLogout(){await disableCurrentPush();}
async function reconcilePushOwner(){
 const local=pushLocal(),owner=portalSession?.authId;
 if(!local||!owner||local.owner===owner)return;
 try{if(pushSupported()){const reg=await navigator.serviceWorker.getRegistration(new URL('./',location.href));const sub=await reg?.pushManager.getSubscription();if(sub)await sub.unsubscribe();}}catch{}
 try{savePushLocal(null);}catch{}
}
function pushTarget(){
 const q=new URLSearchParams(location.search),v=q.get('hrpush');
 return ['pending','reference-unread','mine','settings','news'].includes(v)?v:null;
}
function clearPushTarget(){const u=new URL(location.href);u.searchParams.delete('hrpush');history.replaceState(history.state,'',u);}
async function mountPushSettings(parent,{compact=false}={}){
 const host=add(parent,'section');host.className='push-settings';
 add(host,'h2','스마트폰 알림');
 const status=add(host,'p','알림 수신 상태를 확인하고 있습니다.');
 const actions=add(host,'div');actions.className='push-actions';
 if(!pushSupported()){
  const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  status.textContent=ios?'iPhone/iPad: Safari에서 마이홈을 홈 화면에 추가한 후, 홈 화면의 마이홈 앱을 열어 알림을 허용하세요.':'이 브라우저에서는 웹 푸시를 지원하지 않습니다. Chrome 또는 Edge에서 열어 주세요.';
  return;
 }
 const current=epoch,owner=portalSession?.authId;
 let reg,key,local,sub,registered=false;
 function valid(){return host.isConnected&&current===epoch&&portalSession?.authId===owner;}
 async function refresh(){
  if(!valid())return;
  actions.replaceChildren();
  local=pushLocal();
  sub=await reg.pushManager.getSubscription();
  if(!valid())return;
  registered=false;
  let delivery=null;
  if(local?.owner===owner&&sub&&Notification.permission==='granted'){
    const result=await rpc('hr_push_status',{p_device:local.id});
    if(!valid())return;
    registered=result?.registered===true;delivery=result?.last_result;
  }
  if(registered){
    status.textContent='이 기기에서 결재·참조·중요 공지 푸시를 받습니다.'+(delivery?' · 최근 전송: '+({sent:'푸시 서비스 수락',pending:'대기',sending:'전송 중',failed:'실패',skipped:'종료'}[delivery]||'대기'):'');
    button(actions,'테스트 알림 보내기',async()=>{
      await rpc('hr_push_test',{p_device:local.id});
      if(valid())status.textContent='테스트 전송을 요청했습니다. 스마트폰 알림 화면을 확인하세요.';
    }).className='alt';
    button(actions,'알림 끄기',async()=>{await disableCurrentPush();if(valid())await refresh();}).className='alt';
  }else if(Notification.permission==='denied'){
    status.textContent='알림이 차단되어 있습니다. 브라우저 사이트 설정에서 알림을 허용한 뒤 다시 접속하세요.';
  }else{
    status.textContent='결재·참조 요청과 중요 공지를 놓치지 않도록 이 기기의 알림을 허용하세요.';
    if(key)button(actions,'알림 허용',async()=>{
      // The permission call occurs synchronously within the user's button click.
      const permission=await Notification.requestPermission();
      if(permission!=='granted'){if(valid())await refresh();return;}
      if(!valid())return;
      let active=await reg.pushManager.getSubscription();
      const saved=pushLocal();
      if(active&&saved?.owner!==owner){await active.unsubscribe();active=null;}
      if(active&&active.options.applicationServerKey){
        const actual=new Uint8Array(active.options.applicationServerKey),expected=pushKeyBytes(key);
        if(actual.length!==expected.length||actual.some((x,i)=>x!==expected[i])){await active.unsubscribe();active=null;}
      }
      if(!active)active=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:pushKeyBytes(key)});
      try{
        if(!valid())throw Error('다시 로그인해 주세요.');
        const data=active.toJSON(),id=await rpc('hr_push_register',{p_endpoint:data.endpoint,p_p256dh:data.keys?.p256dh,p_auth:data.keys?.auth});
        if(typeof id!=='string')throw Error('기기 등록 실패');
        savePushLocal({id,owner});
      }catch(e){try{await active.unsubscribe();}catch{}throw e;}
      if(valid())await refresh();
    });
  }
 }
 try{
  [reg,key]=await Promise.all([pushRegistration(),rpc('hr_push_key')]);
  if(!valid())return;
  if(typeof key!=='string'||!key){status.textContent='푸시 서비스 준비 중입니다. 잠시 뒤 다시 접속하세요.';return;}
  // Never inherit another employee's browser subscription on a shared device.
  if(pushLocal()?.owner&&pushLocal().owner!==owner){
   const prior=await reg.pushManager.getSubscription();if(prior)await prior.unsubscribe();savePushLocal(null);
  }
  await refresh();
 }catch{if(valid())status.textContent='알림 상태를 조회하지 못했습니다. 개인설정에서 다시 확인하세요.';}
}
