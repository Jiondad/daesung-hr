import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const handlers={},shown=[],opened=[];
const scope='https://example.test/daesung-hr/portal/';
const self={registration:{scope,showNotification:async(...args)=>shown.push(args)},clients:{claim:async()=>{},matchAll:async()=>[],openWindow:async url=>opened.push(url)},skipWaiting:async()=>{},addEventListener:(name,handler)=>handlers[name]=handler};
vm.runInNewContext(fs.readFileSync(new URL('../portal/push-sw.js',import.meta.url),'utf8'),{self,URL,Set});
assert.ok(!handlers.fetch,'Do not cache private HR pages');
async function fire(name,event={}){let task;handlers[name]({...event,waitUntil:p=>{task=p}});await task;}
await fire('push',{data:{json:()=>({id:'test',body:'결재할 문서가 있습니다.',target:'reference-unread'})}});
assert.equal(shown[0][0],'대성스틸 마이홈');
assert.equal(shown[0][1].data.target,'reference-unread');
await fire('push',{data:{json:()=>({target:'https://evil.test'})}});
assert.equal(shown[1][1].data.target,'pending');
await fire('notificationclick',{notification:{data:{target:'reference-unread'},close(){}}});
assert.equal(opened[0],scope+'index.html?hrpush=reference-unread');
await fire('notificationclick',{notification:{data:{target:'https://evil.test'},close(){}}});
assert.equal(opened[1],scope+'index.html?hrpush=pending');
console.log('WEB_PUSH_WORKER_PASS');
