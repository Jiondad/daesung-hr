function render_pay({pr,myDocs,waiting,bal,eligible,w}){

 const p=panel('개인 급여명세서');const month=pr.payMonth||'2026-12';selectList(p,'지급월',['2026-12','2026-11'],month,v=>{pr.payMonth=v;draw()});const gross=month==='2026-12'?3400000:3300000, fmt=v=>v.toLocaleString('ko-KR')+'원';
 node(p,'p',state.name+' · '+state.me+' · 시연용 명세');tiles(p,[['지급 합계',fmt(gross)],['공제 합계',fmt(350000)],['실지급액',fmt(gross-350000)]]);rows(p,['구분','항목','금액'],[['지급','기본급',fmt(3000000)],['지급','기타 수당',fmt(gross-3000000)],['공제','보험료·세금 합계',fmt(350000)]]);printButton(p);return
 
}
