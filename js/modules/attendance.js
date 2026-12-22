function render_attendance({pr,myDocs,waiting,bal,eligible,w}){

 const p=panel('월별 근태');const m=field(p,'조회월','input');m.type='month';m.value=pr.month;m.onchange=()=>{pr.month=m.value;draw()};
 const data=myDocs.filter(d=>d.category!=='certificate'&&d.status==='승인').flatMap(d=>(d.days||[d.day]).filter(day=>day.startsWith(pr.month)).map(day=>[day,d.kind,'승인 근태']));
 if(pr.month==='2026-12')data.push(['2026-12-21','정상 근무','09:00 – 18:00'],['2026-12-18','정상 근무','09:00 – 18:00']);
 rows(p,['근무일','근태 구분','기록'],data);if(!data.length)node(p,'p','조회된 근태가 없습니다.');printButton(p);return
 
}
