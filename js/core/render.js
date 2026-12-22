function draw(){
 if(!state)return;
 const pr=profile(),myDocs=state.docs.filter(d=>d.owner===state.me),waiting=state.docs.filter(d=>d.turn===state.me);
 const bal=state.balance,eligible=!!bal;
 if((!eligible&&['plan','leave'].includes(page))||(page==='staff'&&!adminAllowed()))page='dashboard';
 el('who').textContent=menus.find(m=>m[0]===page)[1];
 el('identity').textContent=state.name+' · '+state.me;
 el('metrics').hidden=true;
 el('apply').hidden=page!=='apply';el('inbox').hidden=page!=='inbox';
 const nav=el('navigation');nav.replaceChildren();
 menus.filter(([id])=>(eligible||!['plan','leave'].includes(id))&&(id!=='staff'||adminAllowed())).forEach(([id,label])=>{const b=button(nav,label,()=>go(id),page===id?'active':'navBtn');if(page===id)b.setAttribute('aria-current','page')});
 const w=view();w.replaceChildren();w.hidden=['apply','inbox'].includes(page);
 if(w.hidden)return;
 const renderers={staff:render_staff,dashboard:render_dashboard,leave:render_leave,attendance:render_attendance,pay:render_pay,cert:render_cert,plan:render_plan,news:render_news,alerts:render_alerts,prefs:render_prefs};
 (renderers[page]||render_prefs)({pr,myDocs,waiting,bal,eligible,w});
}
