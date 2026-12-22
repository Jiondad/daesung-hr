function render_leave({pr,myDocs,waiting,bal,eligible,w}){

 const p=panel('개인 연차명세');tiles(p,[['확정 잔여',bal[0]+'일'],['결재 중',bal[1]+'일'],['신청 가능',bal[2]+'일']]);rows(p,['일자','변동 항목','일수'],[['시연 기준일','기초잔여','5일'],...myDocs.filter(d=>d.status==='승인'&&d.q>0).map(d=>[selectedPeriod(d.days||[d.day]),d.kind,'−'+d.q+'일'])]);printButton(p);return
 
}
