'use strict';
// No database credentials, query text or private keys in browser storage.
async function erpReadCapabilities(){
  const result=await rpc('hr_erp_read_capabilities');if(!result||typeof result!=='object')throw Error('ERP 연동 상태를 확인할 수 없습니다.');return result;
}
const erpReadSleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function erpReadBase64(buffer){return btoa(String.fromCharCode(...new Uint8Array(buffer)));}
function erpReadBytes(text){return Uint8Array.from(atob(text),c=>c.charCodeAt(0));}
async function erpReadKey(){
  if(!globalThis.crypto?.subtle)throw Error('보안 연결에서만 ERP 정보를 조회할 수 있습니다.');
  const pair=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},false,['encrypt','decrypt']);
  return {privateKey:pair.privateKey,publicKey:erpReadBase64(await crypto.subtle.exportKey('spki',pair.publicKey))};
}
async function erpReadOpen(id,envelope,privateKey){
  if(!envelope||!privateKey)throw Error('보안 응답이 없습니다.');
  const raw=await crypto.subtle.decrypt({name:'RSA-OAEP'},privateKey,erpReadBytes(envelope.key));
  const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt']);
  const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:erpReadBytes(envelope.iv),additionalData:new TextEncoder().encode(id),tagLength:128},key,erpReadBytes(envelope.ciphertext));
  const parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));
  if(!Array.isArray(parsed))throw Error('잘못된 ERP 응답입니다.');
  return parsed;
}
async function erpReadRequest(kind,{employee=null,month=null,document=null,active=()=>true}={}){
  const keys=kind==='attendance'?null:await erpReadKey();
  if(!active())throw Error('조회 종료');
  const id=await rpc('hr_erp_read_start',{p_kind:kind,p_employee:employee,p_month:month,p_document:document,p_public_key:keys?.publicKey??null});
  if(typeof id!=='string')throw Error('ERP 조회 요청을 확인하지 못했습니다.');
  const deadline=Date.now()+35000;
  while(Date.now()<deadline){
    if(!active())throw Error('조회 종료');
    const r=await rpc('hr_erp_read_take',{p_id:id});
    if(!active())throw Error('조회 종료');
    if(r?.state==='ready')return {state:'ready',data:keys?await erpReadOpen(id,r.envelope,keys.privateKey):null};
    if(r?.state==='no_data')return {state:'no_data',data:[]};
    if(r?.state!=='pending')throw Error('ERP 조회를 완료하지 못했습니다. 잠시 후 다시 조회하세요.');
    await erpReadSleep(900);
  }
  throw Error('ERP 응답이 지연되고 있습니다. 잠시 후 다시 조회하세요.');
}
async function erpPayroll(p){
  const controls=add(p,'div');controls.className='pay-controls';
  const label=add(controls,'label','급여 귀속년월');const month=add(label,'input');month.type='month';month.max=todaySeoul().slice(0,7);
  const today=todaySeoul(),[y,m]=today.slice(0,7).split('-').map(Number);
  month.value=new Date(Date.UTC(y,m-2,1)).toISOString().slice(0,7);
  const content=add(p,'div');content.className='pay-preview';
  const status=add(p,'p');status.setAttribute('role','status');
  let revision=0,statement=null;
  const print=button(controls,'인쇄 / PDF',()=>{if(statement)printPay(p);});print.disabled=true;
  const draw=async()=>{
    const selected=month.value,rev=++revision;
    statement=null;print.disabled=true;content.replaceChildren();status.textContent='ERP 조회 중…';
    if(!selected||selected>month.max){status.textContent='조회년월을 확인하세요.';return;}
    try{
      const result=await erpReadRequest('payroll',{month:selected+'-01',active:()=>p.isConnected&&rev===revision});
      if(!p.isConnected||rev!==revision)return;
      if(result.state==='no_data'){status.textContent='공개된 해당월 급여명세서가 없습니다.';return;}
      if(result.data?.length!==1||result.data[0].statement_details?.pay_month!==selected)throw Error('급여 자료가 일치하지 않습니다.');
      const s=result.data[0];let rates=null;
      try{rates=payRateAt((await payRateHistory()).filter(r=>r.created_at&&new Date(r.created_at)<=new Date(s.published_at)),s.pay_date);}catch{}
      if(!p.isConnected||rev!==revision)return;
      payStatement(content,s,rates,false);statement=s;status.textContent='ERP 확정 자료';print.disabled=false;
    }catch(e){if(p.isConnected&&rev===revision){status.textContent='ERP 급여정보를 조회하지 못했습니다. 다시 시도하세요.';}}
  };
  button(controls,'조회',draw).className='alt';month.onchange=draw;await draw();
}
