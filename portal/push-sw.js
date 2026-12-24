// Intentionally no fetch handler and no caching of HR pages or credentials.
const targets=new Set(['pending','reference-unread','mine','settings','news']);
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',event=>{
 let p={};try{p=event.data?.json()||{};}catch{}
 const target=targets.has(p.target)?p.target:'pending';
 const body=typeof p.body==='string'?p.body.slice(0,100):'마이홈에 확인할 업무가 있습니다.';
 event.waitUntil(self.registration.showNotification('대성스틸 마이홈',{body,icon:'push-icon-192.png',badge:'push-icon-192.png',tag:typeof p.id==='string'?p.id:undefined,data:{target}}));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const target=targets.has(event.notification.data?.target)?event.notification.data.target:'pending';
 const url=new URL('index.html',self.registration.scope);url.searchParams.set('hrpush',target);
 event.waitUntil((async()=>{
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const existing=windows.find(c=>c.url.startsWith(self.registration.scope));
  if(existing){const moved=await existing.navigate(url.href);if(moved)await moved.focus();else await self.clients.openWindow(url.href);}
  else await self.clients.openWindow(url.href);
 })());
});
