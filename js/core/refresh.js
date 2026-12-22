function append(parent,tag,text){const n=document.createElement(tag);n.textContent=text;parent.append(n);return n}
async function refresh(){
 try{state=await api('state');el('msg').textContent='';show('home','inbox','apply');
 const name=id=>state.staff.find(s=>s.id===id)?.name||id;
 el('who').textContent=state.name+' · 마이홈';el('metrics').replaceChildren();
 if(state.balance)state.balance.forEach((v,i)=>append(append(el('metrics'),'p',['확정 잔여','결재 중','신청 가능'][i]),'b',v+'일'));
 for(const opt of el('kind').options)opt.disabled=!state.eligible&&quantities[opt.value]>0;
 if(el('kind').selectedOptions[0]?.disabled)el('kind').value='출장';
 applied=state.line.slice();summary();
 el('docs').replaceChildren();if(!state.docs.length)append(el('docs'),'p','문서가 없습니다.');
 for(const d of state.docs){const a=append(el('docs'),'article','');append(a,'h3',selectedPeriod(d.days||[d.day])+' · '+d.kind+(d.category==='certificate'?' · 제증명서':''));append(a,'p',name(d.owner)+' · '+d.status+(d.turn?' · 다음 결재자 '+name(d.turn):'')+(d.sync?' · ERP '+d.sync:''));
 if(d.reason)append(a,'p','사유: '+d.reason);if(d.category==='certificate')append(a,'p','용도: '+d.purpose+' · 제출처: '+d.destination);const details=append(a,'details','');append(details,'summary','결재선 및 이력');append(details,'p',d.line.map(name).join(' → '));for(const h of d.history)append(details,'p',name(h.actor)+' · '+h.action+' · '+h.ts+' UTC');
 for(const [label,action,ok] of [['승인','approve',d.turn===state.me],['반려','reject',d.turn===state.me],['회수','recall',d.owner===state.me&&d.status==='진행']])if(ok)append(a,'button',label).onclick=()=>act(action,{doc:d.id})
 }draw()}catch(e){if(e.status===401)show('login');else if(e.status===403)show('change');else error(e)}
}
