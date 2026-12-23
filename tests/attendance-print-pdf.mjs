// Browser PDF regression, using Chrome DevTools device emulation rather than CSS-only resizing.
import {spawn} from 'node:child_process';
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {once} from 'node:events';
const [browser,out]=process.argv.slice(2);
if(!browser||!out||typeof WebSocket!=='function')throw Error('Chrome, output directory, and Node WebSocket required');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const profile=await mkdtemp(join(tmpdir(),'attendance-print-'));
await mkdir(out,{recursive:true});
const chrome=spawn(browser,['--headless','--no-sandbox','--disable-dev-shm-usage','--no-first-run','--allow-file-access-from-files','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','ignore']});
let ws;
try{
 let port;
 for(let i=0;i<150;i++){
  try{port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];break;}catch{await sleep(100);}
 }
 if(!port)throw Error('Chrome DevTools did not start');
 const tabs=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 const url=tabs.find(t=>t.type==='page')?.webSocketDebuggerUrl;
 if(!url)throw Error('No Chrome page target');
 ws=new WebSocket(url);
 await new Promise((res,rej)=>{ws.addEventListener('open',res,{once:true});ws.addEventListener('error',rej,{once:true});});
 let id=0;const pending=new Map();
 ws.addEventListener('message',e=>{
  const data=JSON.parse(e.data),job=pending.get(data.id);
  if(!job)return;clearTimeout(job.timer);pending.delete(data.id);
  if(data.error)job.reject(Error(JSON.stringify(data.error)));else job.resolve(data.result);
 });
 function send(method,params={}){
  return new Promise((resolve,reject)=>{
   const n=++id,timer=setTimeout(()=>{pending.delete(n);reject(Error('CDP timeout '+method));},30000);
   pending.set(n,{resolve,reject,timer});ws.send(JSON.stringify({id:n,method,params}));
  });
 }
 async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;}
 await send('Page.enable');
 const desktopUA=(await send('Browser.getVersion')).userAgent;
 const cases=[
  {name:'pc-1440x900',w:1440,h:900,dpr:1,mobile:false,css:true},
  {name:'pc-1280x1280-dense',w:1280,h:1280,dpr:1,mobile:false,css:false,dense:true},
  {name:'mobile-320x640',w:320,h:640,dpr:2,mobile:true,css:true},
  {name:'mobile-360x800',w:360,h:800,dpr:3,mobile:true,css:false},
  {name:'mobile-390x844',w:390,h:844,dpr:3,mobile:true,css:true},
  {name:'mobile-430x1050-dense',w:430,h:1050,dpr:3,mobile:true,css:false,dense:true}
 ];
 for(const test of cases){
  await send('Emulation.setDeviceMetricsOverride',{width:test.w,height:test.h,deviceScaleFactor:test.dpr,mobile:test.mobile,screenWidth:test.w,screenHeight:test.h});
  await send('Emulation.setUserAgentOverride',{userAgent:test.mobile?'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36':desktopUA});
  const file=pathToFileURL(resolve('tests/attendance-review-print.html')).href+'?case='+test.name+(test.dense?'&dense=1':'');
  await send('Page.navigate',{url:file});
  let ready=false;
  for(let i=0;i<150;i++){
   const r=await evaluate('({url:location.href,status:document.body?.dataset.attendanceTest,width:innerWidth,height:innerHeight})').catch(()=>null);
   if(r?.url===file&&r.status==='PASS'){
    if(r.width!==test.w||r.height!==test.h)throw Error(test.name+' viewport '+JSON.stringify(r));
    ready=true;break;
   }
   await sleep(100);
  }
  if(!ready)throw Error(test.name+' fixture did not pass');
  await evaluate('Promise.race([document.fonts.ready.then(()=>true),new Promise(r=>setTimeout(()=>r(false),5000))])');
  const pdf=await send('Page.printToPDF',{landscape:false,displayHeaderFooter:false,printBackground:true,preferCSSPageSize:test.css,paperWidth:210/25.4,paperHeight:297/25.4,marginTop:8/25.4,marginBottom:8/25.4,marginLeft:9/25.4,marginRight:9/25.4});
  if(!pdf.data)throw Error(test.name+' PDF missing');
  await writeFile(join(out,test.name+'.pdf'),Buffer.from(pdf.data,'base64'));
  console.log(test.name+' PDF generated (CSS A4 preference='+test.css+')');
 }
}finally{
 if(ws)ws.close();
 if(chrome.exitCode===null){chrome.kill();await Promise.race([once(chrome,'exit'),sleep(3000)]);}
 await rm(profile,{recursive:true,force:true}).catch(()=>{});
}
