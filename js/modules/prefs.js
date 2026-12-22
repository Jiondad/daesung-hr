function render_prefs({pr,myDocs,waiting,bal,eligible,w}){
 const p=panel('개인 정보');rows(p,['항목','정보'],[['사번',state.me],['이름',state.name],['소속',dept(person(state.me))],['기본 결재선',state.line.map(id=>person(id).name).concat('대표이사').join(' → ')]]);
 if(eligible)button(p,'기본 결재선 편집',()=>{go('apply');el('editRoute').click()})
}
