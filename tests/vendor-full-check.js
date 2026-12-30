'use strict';
(async()=>{
 const assert=(ok,msg)=>{if(!ok)throw Error(msg)};
 await vendorLogin('990001','fixture-only');
 const menu=[...document.querySelectorAll('#menu button[data-page]')].map(x=>x.dataset.page);
 assert(menu.length===15,'expected all 14 production menus plus ERP preview: '+menu.join(','));
 assert(vendorEmployees().filter(e=>!e.termination_date).length===54,'54 active');
 assert(vendorEmployees().filter(e=>!e.termination_date&&e.leave_management_applies).length===53,'53 leave eligible');
 await portalNavigate('home');assert(document.querySelectorAll('.home-card').length===3,'dashboard cards');
 await portalNavigate('attendance');assert(document.querySelectorAll('.attendance-day-table tr').length>=30,'daily work rows');assert(document.querySelector('.attendance-report')?.textContent.includes('연장'),'overtime');
 await portalNavigate('pay');assert(document.querySelector('.pay-sheet')?.textContent.includes('실지급액'),'real pay renderer');assert(document.querySelector('.pay-controls select').options.length===3,'3 statements');
 await portalNavigate('ledger');assert(document.querySelectorAll('.annual-opening-edit').length===53,'ledger 53');
 await portalNavigate('staff');assert(document.querySelector('.staff-compact-table')?.rows.length>=55,'staff 54');
 await portalNavigate('retirement');assert(document.querySelector('.retirement-page-tools')?.textContent.includes('저장 정산내역'),'latest retirement');
 for(const page of ['leave','plan','news','cert','settings','pay-rates','inbox','apply','preview']){
  await portalNavigate(page);assert(document.querySelector('#workspace h1'),'page '+page);
 }
 const dates=vendorCalendar(todaySeoul(),new Date(Date.now()+86400000*10).toISOString().slice(0,10)).filter(x=>x.is_workday).map(x=>x.work_date);
 assert(dates.length,'working dates');
 await rpc('hr_submit_range',{p_key:crypto.randomUUID(),p_kind:'근태',p_dates:[dates[0]],p_description:'시험',p_attendance:'연차휴가'});
 const doc=(await rpc('hr_portal_documents')).find(x=>x.category==='근태'&&x.description==='시험');
 assert(doc?.can_decide,'submit appears inbox');await rpc('hr_decide',{p_id:doc.id,p_approve:true});await portalNavigate('preview');assert(workspace.textContent.includes('INPUT_CLS')&&workspace.textContent.includes('990001'),'ERP preview');
 await ledger(Number(dates[0].slice(0,4)));const ledgerRow=[...workspace.querySelectorAll('.staff-compact-table tr')].find(row=>row.cells[2]?.textContent==='990001');assert(ledgerRow?.cells[8]?.textContent==='1.00','approved leave reflected in requested fiscal year');
 const countBefore=fixtureCalls.length;
 await request('/auth/v1/user').then(()=>{throw Error('production auth allowed')},()=>{});
 assert(fixtureCalls.slice(countBefore).every(x=>x.endsWith('/hr_vendor_action_v1')),'no production auth/network');
 assert(fixtureCalls.every(x=>/\/hr_vendor_(?:login|action)_v1$/.test(x)),'vendor-only calls');
 document.body.dataset.vendorTest='PASS';
})().catch(e=>{document.body.dataset.vendorTest='FAIL';document.body.dataset.testError=e.message;console.error(e)});
