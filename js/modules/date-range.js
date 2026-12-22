// The applicant confirms actual workdays; weekends are deselected by default for ranges.
function calendarDates(start,end){
 const a=Date.parse(start+'T00:00:00Z'),b=Date.parse(end+'T00:00:00Z');
 if(!Number.isFinite(a)||!Number.isFinite(b)||b<a||b-a>365*86400000)return [];
 return Array.from({length:(b-a)/86400000+1},(_,i)=>new Date(a+i*86400000).toISOString().slice(0,10));
}
function selectedPeriod(days){return days.length>1?days[0]+' ~ '+days[days.length-1]+' ('+days.length+'일)':days[0]||'';}
function dateRangeController(start,end,choices,count,unit){
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
 start.value=today;end.value=today;
 let lastStart='',lastEnd='';
 function selected(){return Array.from(choices.querySelectorAll('input:checked'),x=>x.value);}
 function summarize(){const n=selected().length; count.textContent=n?'사용일수 '+(n*unit())+'일':'사용일을 선택해 주세요.';}
 function redraw(){
  if(start.value===lastStart&&end.value===lastEnd){summarize();return;}
  lastStart=start.value;lastEnd=end.value;choices.replaceChildren();
  const dates=calendarDates(start.value,end.value);
  for(const date of dates){
   const label=document.createElement('label'),cb=document.createElement('input');cb.type='checkbox';cb.value=date;
   const weekday=new Date(date+'T00:00:00Z').getUTCDay();
   cb.checked=dates.length===1||weekday!==0&&weekday!==6;
   cb.onchange=summarize;label.append(cb,document.createTextNode(date+' ('+'일월화수목금토'[weekday]+')'));choices.append(label);
  }
  choices.hidden=dates.length<=1;summarize();
 }
 start.addEventListener('change',()=>{if(!end.value||end.value<start.value)end.value=start.value;redraw();});
 end.addEventListener('change',redraw);redraw();
 return {selected,redraw,summarize};
}
