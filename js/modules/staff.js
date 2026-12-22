function render_staff({pr,myDocs,waiting,bal,eligible,w}){

 const p=panel('임직원정보 관리');node(p,'p','관리자 전용 시연 · 원본 명부 기준 · 변경 사항은 현재 세션에만 유지됩니다.');
 const tools=node(p,'div','','staffTools');const q=field(tools,'통합 검색','input');q.type='search';q.placeholder='성명 · 사번 · 부서 · 직급';
 const dep=selectList(tools,'부서',['전체',...new Set(roster.map(x=>x.department))],'전체',()=>paint());
 const list=node(p,'div','');const edit=panel('임직원정보 수정');edit.hidden=true;
 function openEdit(x){edit.replaceChildren();edit.hidden=false;node(edit,'h2',x.name+' · '+x.id);const f=node(edit,'div','','staffEdit');const fields={};for(const [k,l] of Object.entries({name:'성명',site:'근무처',department:'부서',grade:'직급',first:'최초입사일',joined:'입사일',promotion:'최근승진일',job:'직종'})){const a=field(f,l,k==='grade'?'select':'input');if(k==='grade')for(const g of new Set([...gradeOrder,x.grade]))a.add(new Option(g,g));else if(['first','joined','promotion'].includes(k))a.type='date';a.value=x[k];fields[k]=a;}button(f,'변경사항 저장',()=>{if(!adminAllowed())return;if(!fields.name.value.trim()){fields.name.focus();return}for(const [k,a] of Object.entries(fields))x[k]=a.value;edit.hidden=true;paint()});button(f,'취소',()=>edit.hidden=true);edit.scrollIntoView({block:'nearest'});}
 function paint(){list.replaceChildren();const data=sortedStaff().filter(x=>(dep.value==='전체'||x.department===dep.value)&&Object.values(x).join(' ').includes(q.value.trim()));node(list,'p','조회 '+data.length+'명 / 전체 '+roster.length+'명');rows(list,['사번','성명','근무처','부서','직급','최근승진일','최초입사일','관리'],data.map(x=>[x.id,x.name,x.site,x.department,x.grade,x.promotion,x.first,'']));const trs=list.querySelectorAll('tr');data.forEach((x,i)=>button(trs[i+1].lastElementChild,'수정',()=>openEdit(x)));}q.oninput=paint;paint();return;
 
}
