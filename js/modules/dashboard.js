function render_dashboard({pr,myDocs,waiting,bal,eligible,w}){

 const hero=panel(state.name+'님의 업무 현황');hero.classList.add('hero');
 tiles(hero,eligible?[['신청 가능 연차',bal[2]+'일'],['결재 중 예약',bal[1]+'일'],['내 결재 대기',waiting.length+'건']]:[['내 결재 대기',waiting.length+'건'],['미확인 공지',(3-pr.read.length)+'건']]);
 const quick=node(hero,'div','','quick');jump(quick,'근태신청','apply');jump(quick,'결재함 열기','inbox');
 const grid=node(w,'div','','dashGrid'),todo=panel('나의 할 일',grid);
 if(eligible)jump(todo,pr.submitted?'제출한 연차계획 확인':'잔여연차 사용계획 제출','plan');
 jump(todo,'미확인 인사공지  '+(3-pr.read.length)+'건','news');jump(todo,'결재할 문서  '+waiting.length+'건','inbox');
 const service=panel('내 문서',grid);jump(service,'월별 급여명세서','pay');jump(service,'재직·경력증명서 발급','cert');jump(service,'월별 근태 조회','attendance');
 const notices=panel('최근 인사공지');newsItems.forEach(([cat,title],i)=>button(notices,cat+'  ·  '+title,()=>{pr.open=i;go('news')},'listBtn'));return
 
}
