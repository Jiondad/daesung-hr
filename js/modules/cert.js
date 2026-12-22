function render_cert({pr,myDocs}){
 const p=panel('제증명서 신청');
 const form=pr.certForm||(pr.certForm={kind:'재직증명서',purpose:'',destination:''});
 const type=selectList(p,'증명서 종류',['재직증명서','경력증명서'],form.kind,v=>form.kind=v);
 const purpose=field(p,'발급용도','input');purpose.value=form.purpose;purpose.oninput=()=>form.purpose=purpose.value;
 const destination=field(p,'제출처','input');destination.value=form.destination;destination.oninput=()=>form.destination=destination.value;
 const line=pr.certLine||state.line;
 node(p,'h3','결재선');node(p,'p',['작성자',...line.map(id=>person(id)?.name||id),'대표이사'].join(' → '));
 button(p,'결재선 편집',()=>openRoute('certificate'));
 const submit=button(p,'발급신청',async()=>{submit.disabled=true;try{await api('certApply',{kind:type.value,purpose:purpose.value,destination:destination.value,line:line.slice()});pr.certForm=null;pr.certLine=null;await refresh();el('msg').textContent='발급신청이 상신되었습니다.'}catch(e){error(e)}finally{submit.disabled=false}});
 const list=panel('신청 및 발급 내역');const docs=myDocs.filter(d=>d.category==='certificate');
 if(!docs.length)node(list,'p','신청 내역이 없습니다.');
 for(const d of docs){const row=node(list,'div','','module');node(row,'h3',d.kind+' · '+d.status);node(row,'p',d.day+' · '+d.purpose+' · '+d.destination);if(d.turn)node(row,'p','다음 결재자: '+(person(d.turn)?.name||d.turn));
 if(d.status==='승인'&&d.certificate){button(row,'증명서 출력 · PDF 저장',async()=>{try{const c=await api('certPrint',{doc:d.id});if(state.me!==d.owner||page!=='cert')return;const doc=panel(c.kind);node(doc,'p','시연용 / 실제 증명서 아님 · '+c.no);rows(doc,['항목','내용'],[['성명',c.name],['사번',c.employeeId],['소속',c.department],['발급용도',c.purpose],['제출처',c.destination],['발급일',c.issuedAt]]);node(doc,'p','(주)대성스틸 · 시연용 (직인 없음)');document.body.classList.add('printing');doc.classList.add('printMe');try{window.print()}finally{document.body.classList.remove('printing');doc.remove()}}catch(e){error(e)}})}else node(row,'p','최종결재 완료 후 출력 가능합니다.');}
}
