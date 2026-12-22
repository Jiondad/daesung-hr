function render_plan({pr,myDocs,waiting,bal,eligible,w}){

 const p=panel('나의 사용촉진 통지');node(p,'p','개별 통지 예시 · 2026년 12월 31일까지 사용할 연차');const total=pr.plans.reduce((a,x)=>a+x.q,0);tiles(p,[['통지 당시 잔여','5일'],['계획 등록',total+'일'],['현재 확정 잔여',bal[0]+'일']]);const f=panel(pr.submitted?'제출한 사용계획':'사용계획 작성');
 if(!pr.submitted){const date=field(f,'사용 예정일','input');date.type='date';date.max='2026-12-31';date.min='2026-07-01';const k=selectList(f,'사용 단위',['연차','반차','반반차'],'연차',()=>{});button(f,'계획 추가',()=>{const q=({'연차':1,'반차':.5,'반반차':.25})[k.value];if(!date.value||!date.checkValidity()||pr.plans.some(x=>x.day===date.value)||total+q>5){el('msg').textContent='사용기간·중복 날짜·통지 일수를 확인하세요.';return}pr.plans.push({day:date.value,q});go('plan')})}
 pr.plans.forEach((x,i)=>{const l=node(f,'div','','planRow');node(l,'span',x.day+' · '+x.q+'일');if(!pr.submitted)button(l,'삭제',()=>{pr.plans.splice(i,1);draw()});else button(l,'휴가 신청',()=>{go('apply');el('day').value=x.day;el('dayTo').value=x.day;el('kind').value=({1:'연차',0.5:'오전 반차',0.25:'반반차'})[x.q];attendanceRange.redraw()})});
 node(f,'p','미지정 '+(5-total)+'일');if(pr.plans.length)button(f,pr.submitted?'계획 수정':'계획 제출',()=>{pr.submitted=!pr.submitted;draw()});printButton(f);return
 
}
