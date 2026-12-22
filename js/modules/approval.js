let applied=[],draft=[],routeContext='attendance';
const selected=()=>applied.slice();
const person=id=>state.staff.find(p=>p.id===id);
const sampleDepartments={'000101':'가상 직원','000201':'생산팀','000202':'관리팀','000203':'영업팀','000001':'임원'};
const dept=p=>p.department||sampleDepartments[p.id]||'소속 미지정';
function summary(){
 el('steps').textContent=['작성자',...applied.map(id=>person(id)?.name||id),'대표이사'].join('   ›   ');
}
function place(id,index){
 if(!person(id)||id===state.me||id==='000001')return;
 const old=draft.indexOf(id);
 if(old<0&&draft.length>=3){el('routeMsg').textContent='중간 결재자는 최대 3명입니다.';return}
 if(old>=0)draft.splice(old,1);
 draft.splice(Math.min(index,draft.length),0,id);paintRoute()
}
function paintRoute(){
 el('routeMsg').textContent='';
 el('count').textContent=draft.length+' / 3명';
 const tree=el('tree');tree.replaceChildren();
 const query=el('findPerson').value.trim().toLowerCase();
 const groups=new Map();
 for(const p of state.staff){
  const group=dept(p);
  if(![p.name,p.id,group].join(' ').toLowerCase().includes(query))continue;
  if(!groups.has(group))groups.set(group,[]);
  groups.get(group).push(p)
 }
 for(const [group,members] of groups){
  const branch=append(tree,'details','');branch.open=true;append(branch,'summary',group);
  for(const p of members){
   const fixed=p.id===state.me||p.id==='000001',added=draft.includes(p.id);
   const b=append(branch,'button',p.name+' · '+p.id+(fixed?' (고정)':added?' (추가됨)':''));
   b.className='employee';b.disabled=fixed||added;b.draggable=!b.disabled;
   b.onclick=()=>place(p.id,draft.length);
   b.ondragstart=e=>{e.dataTransfer.setData('text/plain',p.id);e.dataTransfer.effectAllowed='copyMove'}
  }
 }
 if(!groups.size)append(tree,'p','검색 결과가 없습니다.');
 const list=el('routeRows');list.replaceChildren();
 draft.forEach((id,i)=>{
  const row=append(list,'div','');row.className='routeRow';row.draggable=true;
  append(row,'b',(i+1)+'차');append(row,'span',person(id)?.name||id);
  const controls=append(row,'div','');controls.className='rowTools';
  for(const [label,off,fn] of [['↑',i===0,()=>place(id,i-1)],['↓',i===draft.length-1,()=>place(id,i+1)],['삭제',false,()=>{draft.splice(i,1);paintRoute()}]]){
   const b=append(controls,'button',label);b.className='alt';b.disabled=off;b.setAttribute('aria-label',(person(id)?.name||id)+' '+({'↑':'앞으로','↓':'뒤로','삭제':'삭제'}[label]));b.onclick=fn
  }
  row.ondragstart=e=>e.dataTransfer.setData('text/plain',id);
  row.ondragover=e=>e.preventDefault();row.ondrop=e=>{e.preventDefault();e.stopPropagation();place(e.dataTransfer.getData('text/plain'),i)}
 })
}
el('dropArea').ondragover=e=>e.preventDefault();
el('dropArea').ondrop=e=>{e.preventDefault();place(e.dataTransfer.getData('text/plain'),draft.length)};
el('findPerson').oninput=paintRoute;
function openRoute(context='attendance'){routeContext=context;draft=context==='certificate'?(profile().certLine||state.line).slice():selected();el('findPerson').value='';el('author').textContent=state.name;paintRoute();el('editor').showModal()}
el('editRoute').onclick=()=>openRoute();
el('cancelRoute').onclick=()=>el('editor').close();
el('useRoute').onclick=()=>{if(routeContext==='certificate'){profile().certLine=draft.slice();el('editor').close();draw();return}applied=draft.slice();summary();el('editor').close()};
el('save').onclick=async()=>{const line=draft.slice();try{await api('line',{line});state.line=line;applied=line.slice();summary();el('editor').close();if(routeContext==='certificate'){profile().certLine=line.slice();draw();}el('msg').textContent='기본 결재선을 저장했습니다.'}catch(e){el('routeMsg').textContent=e.message}};
const attendanceRange=dateRangeController(el('day'),el('dayTo'),el('dayChoices'),el('dayCount'),()=>quantities[el('kind').value]>0?quantities[el('kind').value]/4:1);
el('kind').addEventListener('change',attendanceRange.summarize);
el('submit').onclick=()=>{
 const days=attendanceRange.selected(),reason=el('attendanceReason').value.trim();
 if(!days.length||!reason){el('msg').textContent='신청일자 및 사유를 입력하세요.';return;}
 return act('apply',{day:days[0],days,reason,kind:el('kind').value,line:selected()});
};
