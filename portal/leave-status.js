// Annual personal leave view. Keep the existing ledger summary and authorization.
const annualLeaveNumber=value=>{
  if(value===null||value===undefined||String(value).trim()===''||!Number.isFinite(Number(value)))return null;
  return Number(value);
};
const annualLeaveDays=value=>value===null?'—':value.toLocaleString('ko-KR',{maximumFractionDigits:3})+'일';
const annualLeaveQty=e=>Math.abs(annualLeaveNumber(e.days)??0);
function annualLeaveIsAggregate(e){
  return /^opening-import-/i.test(e.source_key||'')||/개별 사용일 미제공|상세 사용일 미제공/.test(e.reason||'')||annualLeaveQty(e)>1;
}
// Exact linked cancellation events can reduce the original leave day.
// Unlinked restoration is shown separately; do not guess the original date.
function annualLeaveDetail(events,today){
  const uses=events.filter(e=>e.event_type==='use');
  const reversals=events.filter(e=>e.event_type==='reversal');
  const byId=new Map(uses.filter(e=>e.id).map(e=>[e.id,e]));
  const matched=new Map(),unlinked=[];
  for(const r of reversals){
    const id=String(r.source_key||'').startsWith('hr-cancel:')?String(r.source_key).slice(10):'';
    const use=byId.get(id);
    if(use&&use.effective_date===r.effective_date){
      if(!matched.has(id))matched.set(id,[]);
      matched.get(id).push(r);
    }else unlinked.push(r);
  }
  const groups=new Map(),aggregate=[];
  for(const e of uses){
    const related=matched.get(e.id)||[];
    const gross=annualLeaveQty(e),restored=related.reduce((n,r)=>n+annualLeaveQty(r),0);
    if(annualLeaveIsAggregate(e)){
      aggregate.push({date:e.effective_date,gross,restored,net:Math.max(0,gross-restored),reason:e.reason||'개별 사용일자가 확인되지 않은 일괄 기록'});
      continue;
    }
    if(!groups.has(e.effective_date))groups.set(e.effective_date,{date:e.effective_date,gross:0,restored:0,reasons:[],cancellations:[]});
    const row=groups.get(e.effective_date);row.gross+=gross;row.restored+=restored;
    row.reasons.push(e.reason||'연차 사용');row.cancellations.push(...related.map(r=>r.reason).filter(Boolean));
  }
  const dated=[...groups.values()].map(row=>{
    const net=Math.max(0,row.gross-row.restored);
    const state=row.restored>0?(net===0?'취소·복원':row.date>today?'일부 취소 · 예정':'일부 취소'):(row.date>today?'사용예정':'사용');
    const reasons=[...new Set(row.reasons)];
    if(row.cancellations.length)reasons.push('복원: '+[...new Set(row.cancellations)].join(' · '));
    return {date:row.date,kind:row.gross===0.25?'반반차':row.gross===0.5?'반차':row.gross===1&&row.reasons.length===1?'연차':row.gross===0.75?'반차·반반차':'연차·반차·반반차',net,restored:row.restored,state,reason:reasons.join(' · '),restoreOnly:false};
  });
  for(const r of unlinked)dated.push({date:r.effective_date,kind:'복원',net:null,restored:annualLeaveQty(r),state:'복원 처리',reason:r.reason||'원 사용일 미확인',restoreOnly:true});
  dated.sort((a,b)=>a.date.localeCompare(b.date)||Number(a.restoreOnly)-Number(b.restoreOnly));
  aggregate.sort((a,b)=>a.date.localeCompare(b.date));
  const other=events.filter(e=>!['use','reversal'].includes(e.event_type)).sort((a,b)=>a.effective_date.localeCompare(b.effective_date));
  return {dated,aggregate,other};
}
async function annualLeaveEvents(employeeId,year){
  const from=year+'-01-01',to=(Number(year)+1)+'-01-01',all=[];
  const pageSize=250;
  for(let offset=0;;offset+=pageSize){
    const rows=await list('leave_events','select=id,effective_date,event_type,days,reason,source_key,created_at&employee_id=eq.'+encodeURIComponent(employeeId)
      +'&effective_date=gte.'+from+'&effective_date=lt.'+to+'&order=effective_date.asc,created_at.asc,id.asc&limit='+pageSize+'&offset='+offset);
    if(!Array.isArray(rows))throw Error('연차 사용내역 조회 실패');
    all.push(...rows);if(rows.length<pageSize)return all;
  }
}
function annualLeaveCards(host,summary,failed=false){
  const cards=add(host,'div');cards.className='leave-status-cards';
  for(const [key,label,value] of [['opening','기초연차',summary?.opening],['used','사용연차',summary?.used],['balance','잔여연차',summary?.balance]]){
    const card=add(cards,'div');card.className='leave-status-card';card.dataset.metric=key;
    add(card,'span',label);add(card,'strong',failed?'조회 실패':leaveValue(value));
  }
  return cards;
}
function annualLeaveStateCell(row,text){
  const cell=add(row,'td');const badge=add(cell,'span',text);
  badge.className='leave-date-state';
  badge.dataset.state=text.includes('취소')||text.includes('복원')?'restored':text.includes('예정')?'planned':'used';
}
function renderAnnualLeaveList(p,events,year,today){
  const section=add(p,'section');section.className='leave-annual-panel';
  const head=add(section,'div');head.className='leave-annual-heading';
  add(head,'h2',year+'년 연차 사용내역');
  add(head,'span',year+'.01.01 ~ '+year+'.12.31');
  if(!Array.isArray(events)){add(section,'p','연차 사용내역을 조회하지 못했습니다. 다시 조회해 주세요.').className='leave-list-empty';return;}
  const {dated,aggregate,other}=annualLeaveDetail(events,today);
  if(aggregate.length){
    const box=add(section,'div');box.className='leave-import-box';
    add(box,'strong','개별 사용일자 미제공 · 누적/일괄 기록');
    for(const e of aggregate){
      const row=add(box,'div');row.className='leave-import-row';
      add(row,'span','기준일 '+e.date+' · '+e.reason);
      add(row,'b',annualLeaveDays(e.net)+(e.restored?' (복원 '+annualLeaveDays(e.restored)+')':''));
    }
    add(box,'small','상세 사용일자를 확인할 수 없어 날짜별 목록과 별도로 표시합니다.');
  }
  const t=table(section,['사용일자 / 처리일','구분','사용일수','복원일수','상태','사유']);
  t.className='leave-date-table';
  for(const d of dated){
    const r=t.insertRow();
    add(r,'td',d.date+(d.restoreOnly?' (복원일)':''));
    add(r,'td',d.kind);
    add(r,'td',annualLeaveDays(d.net));
    add(r,'td',d.restored?annualLeaveDays(d.restored):'—');
    annualLeaveStateCell(r,d.state);add(r,'td',d.reason);
  }
  if(!dated.length)add(section,'p','일자별로 등록된 연차 사용내역이 없습니다.').className='leave-list-empty';
  else add(section,'p','사용일수는 연결된 취소·복원을 제외한 일수입니다. 예정일은 현재 사용연차 합계에 포함되지 않습니다.').className='leave-list-note';
  if(other.length){
    const details=add(section,'details');details.className='leave-other-events';add(details,'summary','기타 연차 변동 ('+other.length+'건)');
    const changes=table(details,['기준일','구분','변동일수','사유']);
    const labels={grant:'부여',expiry:'소멸',adjustment:'조정'};
    for(const e of other){const row=changes.insertRow();[e.effective_date,labels[e.event_type]||e.event_type,annualLeaveNumber(e.days)===null?'—':annualLeaveDays(Number(e.days)),e.reason||'—'].forEach(v=>add(row,'td',v));}
  }
}
async function personalLeave(){
  const p=panel('연차현황');p.classList.add('leave-status-module');
  const employeeId=portalSession.id,today=todaySeoul(),year=today.slice(0,4);
  const body=add(p,'div');add(body,'p','조회 중');
  const [s,e]=await Promise.allSettled([rpc('hr_leave_usage_summary',{p_all:false}),annualLeaveEvents(employeeId,year)]);
  if(!p.isConnected)return;
  body.replaceChildren();
  const ok=s.status==='fulfilled'&&Array.isArray(s.value),summary=ok?s.value[0]:null;
  annualLeaveCards(body,summary,!ok);
  if(summary?.as_of){
    add(body,'p','기초잔액 기준일 '+summary.as_of+' · '+today+' 현재 · 사용연차는 기준일 이후 취소·복원 차감 후 일수').className='leave-status-note';
  }else add(body,'p',ok?'기초연차가 등록되지 않았습니다.':'연차 잔액을 조회하지 못했습니다.').className='leave-status-note';
  renderAnnualLeaveList(body,e.status==='fulfilled'?e.value:null,year,today);
}
