'use strict';
// This fixture is inserted only into a temporary CI page, never in the published site.
const fixturePeople=[];
const groups=[['관리팀',8],['영업팀',9],['생산팀',33],['임원',4],['생산팀',1]];
for(const [department,count] of groups)for(let i=0;i<count;i++){const n=fixturePeople.length+1;fixturePeople.push({employee_no:String(990000+n),name:'가상 직원 '+n,department,opening:n===54?0:20,used:0,reserved:0});}
const fixtureCodes=[['02','연차휴가','1',1],['17','반차휴가','1',.5],['22','반반차','1',.25],['19','육아휴직','0',0]].map(([code,label,fg_money,leave_unit])=>({code,label,fg_money,leave_unit}));
const fixtureRequests=[],fixturePreview=[],fixtureCalls=[];
window.fetch=async(url,options)=>{
 fixtureCalls.push(String(url));const n=String(url).split('/').at(-1),p=JSON.parse(options.body);
 if(n==='hr_vendor_login_v1')return new Response(JSON.stringify({ok:true,token:'a'.repeat(64)}));
 if(n!=='hr_vendor_action_v1')throw Error('Unexpected network call '+url);
 if(p.p_action==='submit'){
  const x=p.p_data,id=crypto.randomUUID();fixtureRequests.push({id,employee_no:x.employee_no,code:x.code,dates:x.dates||[x.from],days:(x.dates||[x.from]).length*(fixtureCodes.find(c=>c.code===x.code)?.leave_unit||0),reason:x.reason,status:'진행',submitted_at:new Date().toISOString()});
  return new Response(JSON.stringify({ok:true,id}));
 }
 if(p.p_action==='approve'){const r=fixtureRequests.find(x=>x.id===p.p_data.id);r.status='승인';fixturePreview.push({payload:{DT_DAY:r.dates[0].replaceAll('-',''),CD_EMP:r.employee_no,CD_DILIG:r.code,INPUT_CLS:'Y'}});}
 if(p.p_action==='opening'){const e=fixturePeople.find(x=>x.employee_no===p.p_data.employee_no);e.opening=p.p_data.opening;}
 return new Response(JSON.stringify({ok:true,account_expires_at:'2027-01-07T00:00:00Z',people:fixturePeople,codes:fixtureCodes,requests:fixtureRequests,preview:fixturePreview}));
};
