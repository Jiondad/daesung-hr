function render_alerts({pr,myDocs,waiting,bal,eligible,w}){
const p=panel('내 업무 알림');if(eligible&&!pr.submitted)jump(p,'개별 연차 사용계획 제출 요청','plan');if(waiting.length)jump(p,'결재 대기 '+waiting.length+'건','inbox');if(pr.read.length<3)jump(p,'미확인 공지 '+(3-pr.read.length)+'건','news');if(!p.querySelector('button'))node(p,'p','새 알림이 없습니다.');return
}
