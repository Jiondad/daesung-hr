const example={me:'000101',line:[],docs:[]};
function demo(action,data){
 const me=example.me,docs=example.docs;
 const used=docs.filter(d=>d.owner===me&&d.status==='승인').reduce((v,d)=>v+d.q,0);
 const held=docs.filter(d=>d.owner===me&&d.status==='진행').reduce((v,d)=>v+d.q,0);
 if(action==='state')return {me,name:people.find(p=>p.id===me).name,staff:people,eligible:me==='000101',balance:me==='000101'?[5-used,held,5-used-held]:null,line:example.line,docs:docs.filter(d=>d.owner===me||d.line.includes(me))};
 if(['line','apply','certApply'].includes(action)){
  if(!Array.isArray(data.line)||data.line.length>3||data.line.some(id=>id===me||id==='000001'||!people.some(p=>p.id===id)))throw Error('결재선을 확인하세요.');
  if(new Set(data.line).size!==data.line.length)throw Error('중간 결재자를 중복 지정할 수 없습니다.');
  if(action==='line'){example.line=data.line;return {}}
  if(action==='certApply'){
   if(!['재직증명서','경력증명서'].includes(data.kind)||!data.purpose?.trim()||!data.destination?.trim())throw Error('증명서 종류, 용도 및 제출처를 확인하세요.');
   const line=data.line.concat('000001');
   docs.unshift({id:docs.length+1,category:'certificate',owner:me,day:new Date().toISOString().slice(0,10),kind:data.kind,purpose:data.purpose.trim(),destination:data.destination.trim(),q:0,line,turn:line[0],status:'진행',history:[],sync:null});return {};
  }
  const days=data.days||[data.day];
  if(!Array.isArray(days)||!days.length||days.length>366||days.some((d,i)=>!/^\d{4}-\d{2}-\d{2}$/.test(d)||!calendarDates(d,d).length||(i>0&&d<=days[i-1]))||!data.reason?.trim())throw Error('신청일자와 사유를 확인하세요.');
  const q=quantities[data.kind]/4*days.length;
  if(q&&me!=='000101')throw Error('연차관리 대상만 차감 근태를 신청할 수 있습니다.');
  if(q>5-used-held||docs.some(d=>d.category!=='certificate'&&d.owner===me&&(d.days||[d.day]).some(day=>days.includes(day))&&['진행','승인'].includes(d.status)))throw Error('잔여 일수와 중복 신청일을 확인하세요.');
  const line=data.line.concat('000001');
  docs.unshift({id:docs.length+1,owner:me,day:days[0],days,reason:data.reason.trim(),kind:data.kind,q,line,turn:line[0],status:'진행',history:[],sync:null});return {}
 }
 const d=docs.find(d=>d.id===data.doc);
 if(action==='certPrint'){if(!d||d.category!=='certificate'||d.owner!==me||d.status!=='승인'||!d.certificate)throw Error('출력 권한이 없습니다.');d.printHistory.push(new Date().toISOString());return {...d.certificate};}
 if(!d||d.status!=='진행')throw Error('진행 중인 문서를 선택하세요.');
 if(!['approve','reject','recall'].includes(action)||(action==='recall'?d.owner!==me:d.turn!==me))throw Error('처리 권한이 없습니다.');
 if(action==='approve'){d.turn=d.line[d.line.indexOf(me)+1];if(!d.turn){d.status='승인';if(d.category==='certificate'){const employee=people.find(p=>p.id===d.owner);d.certificate={no:'DEMO-CERT-'+String(d.id).padStart(6,'0'),kind:d.kind,name:employee.name,employeeId:d.owner,department:dept(employee),purpose:d.purpose,destination:d.destination,issuedAt:new Date().toISOString().slice(0,10)};d.printHistory=[];}else d.sync=erpCodes[d.kind]?'모의 완료':'코드 확인 필요'}}
 else {d.status=action==='reject'?'반려':'회수';d.turn=null}
 d.history.push({actor:me,action:({approve:'승인',reject:'반려',recall:'회수'})[action],ts:new Date().toISOString().slice(0,19)});return {}
}
if(preview){el('demoBar').hidden=false;for(const p of people)el('persona').add(new Option(p.name,p.id));el('persona').onchange=e=>{example.me=e.target.value;page='dashboard';refresh()};document.querySelector('.tools button:last-child').hidden=true}

