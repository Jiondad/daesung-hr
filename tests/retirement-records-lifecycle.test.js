'use strict';
// Minimal DOM and mock REST transport: exercises actual UI event handlers without a live account.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
class El{
 constructor(tag,value='',parent=null){this.tag=tag;this.textContent=String(value||'');this.children=[];this.parentElement=parent;this.firstChild={textContent:this.textContent};this.value='';this.classList={add(){}};this.events={};this.hidden=false;this.disabled=false;}
 setAttribute(k,v){this[k]=v}
 addEventListener(k,f){this.events[k]=f}
 replaceChildren(){this.children=[]}
 scrollIntoView(){}
 reportValidity(){return true}
 insertRow(){return add(this,'tr')}
 querySelectorAll(q){return walk(this).filter(e=>q.split(',').includes(e.tag))}
 get isConnected(){return true}
}
function add(parent,tag,value){const e=new El(tag,value,parent);parent.children.push(e);return e}
function walk(e){return e.children.flatMap(x=>[x,...walk(x)])}
function table(parent,headers){const t=add(parent,'table'),r=t.insertRow();headers.forEach(x=>add(r,'th',x));return t}
function button(parent,label,fn){const b=add(parent,'button',label);b.onclick=fn;b.type='button';return b}
const emp={employee_no:'TEST001',name:'테스트',hire_date:'2022-01-01',termination_date:'2026-12-31',balance:15,balance_as_of:'2026-12-31'};
const records=new Map();let server,writes=0;
let context;
async function request(url,options){
 writes++;const p=JSON.parse(options.body),i=p.p_input;
 if(p.p_action==='draft'){
  const v=context.retirementCalculate({statutory:i.statutory,fiscal:i.fiscal,balance:i.remaining,priorCompensation:i.prior});
  server={...i,employee_no:p.p_employee_no,employee_name:emp.name,hire_date:emp.hire_date,status:'draft',revision:(server?.revision||0)+1,
   difference:v.difference,supplement:v.supplement,settlement:v.settlement,allowance:i.wage===null?null:context.retirementAllowance(v.settlement,i.wage),updated_at:'2027-01-01T00:00:00Z',updated_by:'test'};
 }else{
  assert.equal(p.p_expected_revision,server.revision);assert.equal(server.status,'draft');
  server={...server,status:'confirmed',revision:server.revision+1,confirmed_at:'2027-01-01T01:00:00Z',confirmed_by:'test'};
 }
 return {result:'ok',record:structuredClone(server)}
}
context=vm.createContext({add,table,button,portalIsAdmin:()=>true,request,window:{confirm:()=>true},console,Intl,URL});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../portal/retirement-settlement.js'),'utf8'),context);
let host;
function open(){host=new El('main');context.retirementSettlementPanel(host,[emp],'2027-01-01',records)('TEST001')}
const find=(tag,text)=>walk(host).find(e=>e.tag===tag&&e.textContent===text);
const field=label=>find('label',label).children[0];
const submit=()=>walk(host).find(e=>e.tag==='form').onsubmit({preventDefault(){}});
const fill=(label,value)=>{const f=field(label);f.value=value;f.events.input?.()};
(async()=>{
 open();
 fill('확인된 입사일 기준 누적연차(일)','73');
 fill('확인된 회계연도 기준 누적연차(일)','73');
 fill('정산 기준일 잔여연차(일)','15');
 fill('통상일급(원)','185000');
 const check=walk(host).find(e=>e.type==='checkbox');check.checked=true;check.onchange();
 submit();assert.equal(writes,0);
 assert.equal(find('button','정산확정').disabled,true);
 await find('button','임시저장').onclick();
 assert.equal(writes,1);
 assert.equal(find('button','정산확정').disabled,false);
 assert.equal(find('button','임시저장').disabled,true);
 open();assert.equal(field('통상일급(원)').value,'185000');submit();
 assert.equal(find('button','정산확정').disabled,false);
 await find('button','정산확정').onclick();
 assert.equal(writes,2);assert.equal(server.status,'confirmed');
 assert.equal(walk(host).find(e=>e.tag==='form').hidden,true);
 assert.ok(find('button','정산서 인쇄 / PDF'));
 open();assert.ok(find('h3','확정 정산자료'));assert.equal(writes,2);
 assert.equal(walk(host).find(e=>e.tag==='form').hidden,true);
 console.log('RETIREMENT_RECORDS_LIFECYCLE_PASS: no-write calculation, draft save, reload, confirm, immutable view');
})().catch(e=>{console.error(e);process.exitCode=1});
