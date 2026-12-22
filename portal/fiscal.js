// Calendar-year reference amount. Actual entitlement requires attendance evidence.
function fiscalReference(hired, year) {
  const start=Date.UTC(year,0,1), previous=Date.UTC(year-1,0,1);
  const hire=Date.parse(hired+'T00:00:00Z');
  if(!Number.isFinite(hire)||hire>=start)return 0;
  if(hire>previous)return 15*(start-hire)/(start-previous);
  const d=new Date(hire);
  const completed=year-d.getUTCFullYear()-(d.getUTCMonth()!==0||d.getUTCDate()!==1?1:0);
  return Math.min(25,15+Math.floor((completed-1)/2));
}
