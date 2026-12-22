async function approvalRouteEditor(back='settings'){
  const p=panel('기본 결재선 편집');
  const [org,initial]=await Promise.all([rpc('hr_organization'),rpc('hr_my_approval_route')]);
  if(!org)throw Error('조직도를 조회할 수 없습니다.');
  const departments=orderEmployeeDepartments(org.departments||[]);
  const employees=orderEmployeesByDepartment(org.employees,employeeDepartmentLookup(departments));
  const selected=initial.slice(),byId=new Map(employees.map(e=>[e.id,e]));
  const layout=add(p,'div');layout.className='route-editor-grid';
  const tree=add(layout,'div');tree.className='route-org';
  const search=formField(tree,'조직도 검색','input');search.type='search';
  const branches=add(tree,'div');
  const right=add(layout,'div');right.className='route-order';
  add(right,'h2','결재 순서');add(right,'p','기안자 · '+portalSession.name);
  const order=add(right,'div');
  function renderOrder(){
    order.replaceChildren();
    if(!selected.length)add(order,'p','결재자를 추가하세요.');
    selected.forEach((id,index)=>{
      const row=add(order,'div');row.className='routeRow';
      add(row,'span',(index+1)+'차 · '+(byId.get(id)?.name||'미등록'));
      const buttons=add(row,'div');buttons.className='rowTools';
      if(index>0)button(buttons,'↑',()=>{[selected[index-1],selected[index]]=[selected[index],selected[index-1]];renderOrder();});
      if(index<selected.length-1)button(buttons,'↓',()=>{[selected[index+1],selected[index]]=[selected[index],selected[index+1]];renderOrder();});
      button(buttons,'삭제',()=>{selected.splice(index,1);renderOrder();renderTree();});
    });
  }
  function renderTree(){
    branches.replaceChildren();
    const query=search.value.trim().toLowerCase();
    for(const dept of [...departments,{id:null,name:'미지정'}]){
      const people=employees.filter(e=>e.department_id===dept.id&&(!query||(e.name+' '+dept.name).toLowerCase().includes(query)));
      if(!people.length)continue;
      const branch=add(branches,'details');branch.open=true;add(branch,'summary',dept.name);
      for(const e of people){
        const b=button(branch,e.name+(e.id===portalSession.id?' (본인)':!e.can_approve?' (계정 미활성)':''),()=>{if(!selected.includes(e.id)){selected.push(e.id);renderOrder();renderTree();}});
        b.className='employee';b.disabled=e.id===portalSession.id||!e.can_approve||selected.includes(e.id);
      }
    }
  }
  search.oninput=renderTree;renderOrder();renderTree();
  const actions=add(p,'div');actions.className='actions';
  button(actions,'취소',()=>portalNavigate(back));
  button(actions,'저장',async()=>{
    if(!selected.length)throw Error('결재자를 지정하세요.');
    if(selected.length===initial.length&&selected.every((v,i)=>v===initial[i]))return portalNavigate(back);
    if(selected.includes(portalSession.id))throw Error('기존 시험용 본인 결재선은 유지할 수 있습니다. 새 결재선은 다른 활성 직원으로 지정하세요.');
    await rpc('hr_save_approval_route',{p_approvers:selected});await portalNavigate(back);get('message').textContent='결재선을 저장했습니다.';
  });
}
async function personalSettings(){
  const p=panel('개인설정');
  add(p,'p',portalSession.name+' · '+portalSession.employee_no);
  button(p,'기본 결재선 편집',()=>approvalRouteEditor());
  add(p,'h2','비밀번호 변경');
  const form=add(p,'form');form.className='settings-form';
  const current=formField(form,'현재 비밀번호','input');current.type='password';current.autocomplete='current-password';current.required=true;
  const next=formField(form,'새 비밀번호','input');next.type='password';next.autocomplete='new-password';next.minLength=6;next.maxLength=72;next.required=true;
  const verify=formField(form,'새 비밀번호 확인','input');verify.type='password';verify.autocomplete='new-password';verify.required=true;
  const submit=add(form,'button','비밀번호 변경');
  form.onsubmit=async e=>{
    e.preventDefault();
    if(!/[A-Za-z]/.test(next.value)||!/[0-9]/.test(next.value)||next.value.length<6||next.value!==verify.value){get('message').textContent='영문·숫자 6자 이상 및 확인값을 확인하세요.';return;}
    submit.disabled=true;
    try{
      const fresh=await request('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email:portalSession.employee_no+'@hr.daesung.invalid',password:current.value})});
      if(fresh.user.id!==portalSession.authId)throw Error('계정 확인 실패');
      await request('/auth/v1/user',{method:'PUT',headers:{Authorization:'Bearer '+fresh.access_token},body:JSON.stringify({password:next.value})});
      await request('/auth/v1/logout?scope=global',{method:'POST',headers:{Authorization:'Bearer '+fresh.access_token}});
      reset();openLogin();get('message').textContent='비밀번호를 변경했습니다. 다시 로그인하세요.';
    }catch(error){get('message').textContent='현재 비밀번호 또는 새 비밀번호를 확인하세요.';}
    finally{submit.disabled=false;}
  };
}
