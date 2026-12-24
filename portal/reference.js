// Reference access is read-only; only the recipient's displayed event IDs may be marked read.
const referenceTime=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
function renderReferenceInbox(parent,docs,unreadOnly,refresh){
  if(!Array.isArray(docs))throw Error('참조문서를 조회할 수 없습니다.');
  const visible=docs.filter(d=>!unreadOnly||Number(d.unread_count)>0);
  if(!visible.length){add(parent,'p',unreadOnly?'미확인 참조 알림이 없습니다.':'참조문서가 없습니다.');return;}
  const box=add(parent,'div');box.className='reference-inbox';
  for(const doc of visible){
    const details=add(box,'details');details.className='reference-document';
    const label=doc.owner_name+' · '+doc.kind+' · '+selectedPeriod(doc.work_dates)+' · '+doc.status;
    add(details,'summary',label+(doc.unread_count?' · 미확인 '+doc.unread_count+'건':''));
    const who=add(details,'p','신청자 '+doc.owner_name+' ('+doc.owner_no+') · '+(doc.status==='진행'?doc.step+'/'+doc.route_length+'차 결재 진행':doc.status));
    who.className='reference-meta';
    add(details,'p','사유: '+doc.description).className='reference-description';
    const timeline=add(details,'ol');timeline.className='reference-timeline';
    for(const event of doc.events||[]){
      const li=add(timeline,'li');add(li,'strong',event.event+(event.step?' · '+event.step+'차':''));
      add(li,'span',event.actor_name+' · '+referenceTime.format(new Date(event.occurred_at)));
      if(!event.read_at)add(li,'small','미확인').className='reference-unread';
    }
    const ids=(doc.events||[]).filter(e=>!e.read_at).map(e=>e.id);
    if(ids.length)button(details,'알림 확인 ('+ids.length+'건)',async()=>{
      await rpc('hr_reference_mark_read',{p_ids:ids});await refresh();void refreshReferenceBadge();
    }).className='alt';
  }
}
let referenceBadgeBusy=false;
async function refreshReferenceBadge(){
  if(!portalSession||!token||referenceBadgeBusy)return;
  const current=epoch;referenceBadgeBusy=true;
  try{
    const count=Number(await rpc('hr_reference_unread'));
    if(epoch!==current||!portalSession||!Number.isSafeInteger(count)||count<0)return;
    const b=get('menu')?.querySelector('button[data-page="inbox"]');
    if(b){b.querySelector('.reference-menu-badge')?.remove();if(count){const badge=add(b,'span',count>99?'99+':String(count));badge.className='reference-menu-badge';b.setAttribute('aria-label','전자결재함 · 미확인 참조 알림 '+count+'건');}else b.removeAttribute('aria-label');}
  }catch{/* A failed background notification lookup must not block the portal. */}
  finally{referenceBadgeBusy=false;}
}
window.addEventListener('focus',()=>{void refreshReferenceBadge();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refreshReferenceBadge();});
setInterval(()=>{if(!document.hidden)void refreshReferenceBadge();},60000);
