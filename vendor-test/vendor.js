// Only vendor-specific RPCs using the publishable key. Never use the production portal's Auth session.
'use strict';
const ENDPOINT='https://eglcxrzbycpqxyhszimt.supabase.co';
const PUBLIC_KEY='sb_publishable_RHIWnn6gkU9LzkGbjrVmOw_3nE4830O';
const KEY='hr.vendor.trial.session.v1';
const $=id=>document.getElementById(id),work=$('workspace');
let token='',state=null,view='home';
const menus=[['home','마이홈'],['leave','연차관리대장'],['apply','근태신청'],['inbox','전자결재함'],['staff','임직원마스터'],['preview','ERP 전송 미리보기']];
const el=(parent,tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;parent.append(e);return e;};
function button(parent,label,task,cls=''){const b=el(parent,'button',label,cls);b.type='button';b.onclick=async()=>{b.disabled=true;try{$('message').textContent='';await task();}catch(e){$('message').textContent=e.message;}finally{b.disabled=false;}};return b;}
function panel(title){work.replaceChildren();const p=el(work,'section',undefined,'vendor-panel');el(p,'h1',title);return p;}
function dateKST(){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());}
function niceDate(t){return t?new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'short'}).format(new Date(t)):'—';}
async function rpc(name,args){
 if(!['hr_vendor_login_v1','hr_vendor_action_v1'].includes(name))throw Error('테스트 전용 API만 사용할 수 있습니다.');
 const res=await fetch(ENDPOINT+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:PUBLIC_KEY,'Content-Type':'application/json'},body:JSON.stringify(args),cache:'no-store'});
 if(!res.ok)throw Error('테스트 서버에 연결하지 못했습니다.');
 return res.json();
}
async function action(p_action,p_data={}){
 const r=await rpc('hr_vendor_action_v1',{p_token:token,p_action,p_data});
 if(!r?.ok){if((r?.error||'').includes('세션'))signedOut();throw Error(r?.error||'요청을 처리하지 못했습니다.');}
 return r;
}
async function refresh(){state=await action('status');}
function signedOut(){token='';state=null;try{sessionStorage.removeItem(KEY);}catch{}$('login').hidden=false;$('logout').hidden=true;$('sidebar').hidden=true;work.hidden=true;work.replaceChildren();}
function signedIn(){$('login').hidden=true;$('logout').hidden=false;$('sidebar').hidden=false;work.hidden=false;draw();}
function draw(){const nav=$('menu');nav.replaceChildren();for(const [id,label] of menus){const b=button(nav,label,()=>go(id),id===view?'active':'');b.setAttribute('aria-current',id===view?'page':'false');}switch(view){case 'leave':ledger();break;case 'apply':apply();break;case 'inbox':inbox();break;case 'staff':staff();break;case 'preview':preview();break;default:home();}}
async function go(id){view=id;await refresh();draw();}
function table(p,headers){const wrapper=el(p,'div',undefined,'vendor-scroll'),t=el(wrapper,'table',undefined,'vendor-table'),h=el(t,'thead'),tr=el(h,'tr');headers.forEach(v=>el(tr,'th',v));return el(t,'tbody');}
function row(t,vals){const tr=el(t,'tr');vals.forEach(v=>el(tr,'td',String(v??'—')));return tr;}
function person(n){return state.people.find(p=>p.employee_no===n);}
function code(c){return state.codes.find(x=>x.code===c);}
function home(){const p=panel('마이홈');el(p,'p','마이크로모스 테스트 관리자 · 990001 · 테스트 관리자');el(p,'p','계정 만료: '+niceDate(state.account_expires_at));const grid=el(p,'div',undefined,'vendor-cards');for(const [id,label,num] of [['leave','테스트 임직원',state.people.length+'명'],['inbox','결재 대기',state.requests.filter(r=>r.status==='진행').length+'건'],['preview','ERP 등록값 미리보기',state.preview.length+'건']]){const b=button(grid,'',()=>go(id),'vendor-card');el(b,'span',label);el(b,'strong',num);}
 el(p,'h2','테스트 순서');el(p,'p','근태신청에서 가상 직원을 선택하여 상신하고, 전자결재함에서 승인한 뒤 ERP 전송 미리보기의 일자별 등록 컬럼을 확인하세요.');button(p,'근태신청',()=>go('apply'));}
function ledger(){const p=panel('연차관리대장');el(p,'p','가상 기초연차 기준 · 승인 차감 및 결재 중 예약 반영');const t=table(p,['No.','부서','사번','성명','기초연차','사용연차','잔여연차','결재 중','신청가능']);state.people.forEach((x,i)=>row(t,[i+1,x.department,x.employee_no,x.name,x.opening,x.used,Number(x.opening)-Number(x.used),x.reserved,Number(x.opening)-Number(x.used)-Number(x.reserved)]));}
function staff(){const p=panel('임직원마스터 (테스트 조회)');el(p,'p','가상 임직원만 표시됩니다. 운영 직원 정보 및 수정 권한은 제공하지 않습니다.');const t=table(p,['No.','부서','사번','성명','권한']);state.people.forEach((x,i)=>row(t,[i+1,x.department,x.employee_no,x.name,x.employee_no==='990001'?'테스트 관리자':'테스트 일반사용자']));}
function field(f,label,tag,cls){const l=el(f,'label',label,cls);return el(l,tag);}
function opt(s,value,label){const o=el(s,'option',label);o.value=value;}
function apply(){const p=panel('근태신청'),f=el(p,'form',undefined,'fields');const emp=field(f,'신청자','select'),kind=field(f,'근태 종류','select');for(const x of state.people)opt(emp,x.employee_no,x.employee_no+' · '+x.name);for(const c of state.codes){if(c.code==='17'){opt(kind,'17-am','17 오전 반차');opt(kind,'17-pm','17 오후 반차');}else opt(kind,c.code,c.code+' '+c.label);}const from=field(f,'시작일(From)','input'),to=field(f,'종료일(To)','input');from.type=to.type='date';from.value=to.value=dateKST();from.required=to.required=true;const reason=field(f,'사유','textarea','full');reason.required=true;reason.maxLength=500;const info=el(f,'p','','route full');el(f,'div','결재선: 신청자 → 마이크로모스 테스트 관리자 (시험용 본인·대리 상신 및 승인 허용)','route full');const controls=el(f,'div',undefined,'actions full'),submit=el(controls,'button','근태 상신');submit.type='submit';let requestKey=crypto.randomUUID();
 function summary(){const x=person(emp.value),c=code(kind.value.split('-')[0]);let days=0;const a=new Date(from.value+'T00:00:00Z'),b=new Date(to.value+'T00:00:00Z');if(Number.isFinite(+a)&&Number.isFinite(+b)&&b>=a&&b-a<=30*86400000){for(let d=new Date(a);d<=b;d.setUTCDate(d.getUTCDate()+1)){const mmdd=d.toISOString().slice(5,10);if(d.getUTCDay()!==0&&d.getUTCDay()!==6&&!['01-01','12-25'].includes(mmdd))days++;}}const available=Number(x.opening)-Number(x.used)-Number(x.reserved),needed=days*Number(c.leave_unit);info.textContent='테스트 근무일 '+days+'일 · 신청가능 연차 '+available+'일 · 연차 차감 예정 '+needed+'일';submit.disabled=!days||needed>available;}
 f.oninput=()=>{requestKey=crypto.randomUUID();summary();};summary();f.onsubmit=async e=>{e.preventDefault();if(submit.disabled)return;submit.disabled=true;try{await action('submit',{employee_no:emp.value,code:kind.value.split('-')[0],from:from.value,to:to.value,reason:reason.value.trim(),request_key:requestKey});await go('inbox');$('message').textContent='테스트 근태를 상신했습니다.';}catch(e){$('message').textContent=e.message;summary();}};}
function inbox(){const p=panel('전자결재함');const t=table(p,['신청자','기간','구분','사용연차','사유','상태','처리']);if(!state.requests.length)row(t,['조회된 테스트 문서가 없습니다.','','','','','','']);for(const r of state.requests){const tr=row(t,[person(r.employee_no)?.name+' · '+r.employee_no,r.dates[0]+(r.dates.length>1?' ~ '+r.dates.at(-1):''),code(r.code)?.label,r.days,r.reason,r.status==='승인'?'승인 · ERP 미리보기':r.status]);tr.children[4].className='reason';const cell=el(tr,'td');const process=async(op,label)=>{if(!confirm(label+'하시겠습니까?'))return;await action(op,{id:r.id});await go('inbox');$('message').textContent=label+' 처리 완료 (실제 ERP 미전송)';};if(r.status==='진행'){button(cell,'승인',()=>process('approve','승인'));button(cell,'반려',()=>process('reject','반려'),'alt');}if(['진행','승인'].includes(r.status))button(cell,'취소',()=>process('cancel','취소'),'alt');}}
function preview(){const p=panel('ERP 전송 미리보기');el(p,'p','최종 승인된 가상 근태의 E_DILDAY 등록값입니다. 운영 ERP 접속, INSERT 및 COMMIT은 실행되지 않습니다.');if(!state.preview.length){el(p,'p','승인된 테스트 근태가 없습니다.');return;}const cols=['DT_YYMM','DT_DAY','CD_EMP','CD_DILIG','FG_WORK','FG_PENAL','FG_MONEY','E_DESCR','USER_ID','USE_DATE','WEEK_CLS','INPUT_CLS'];const t=table(p,cols);for(const r of state.preview)row(t,cols.map(c=>r.payload[c]));const data=state.preview.map(r=>r.payload);el(p,'h2','JSON 등록값');el(p,'pre',JSON.stringify(data,null,2));button(p,'JSON 복사',async()=>{await navigator.clipboard.writeText(JSON.stringify(data,null,2));$('message').textContent='테스트 JSON을 복사했습니다.';},'alt');}
$('credentials').onsubmit=async e=>{e.preventDefault();const f=e.target,b=f.querySelector('button');b.disabled=true;$('message').textContent='';try{const r=await rpc('hr_vendor_login_v1',{p_employee_no:f.elements.employee_no.value.trim(),p_password:f.elements.password.value});f.elements.password.value='';if(!r?.ok)throw Error('테스트 사번·비밀번호 또는 계정 만료 여부를 확인해 주세요.');token=r.token;sessionStorage.setItem(KEY,token);await refresh();view='home';signedIn();}catch(e){signedOut();$('message').textContent=e.message;}finally{b.disabled=false;}};
$('logout').onclick=async()=>{if(!confirm('로그아웃하시겠습니까?'))return;try{await action('logout');}catch{}signedOut();};
(async()=>{try{token=sessionStorage.getItem(KEY)||'';if(token){await refresh();signedIn();}}catch{signedOut();}})();
