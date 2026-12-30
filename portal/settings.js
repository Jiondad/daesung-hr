async function approvalRouteEditor(back='settings',returnOptions={},{fromHistory=false}={}){
  if(!fromHistory&&typeof portalHistoryOpenApproval==='function')portalHistoryOpenApproval(back,returnOptions);
  const returnToParent=message=>typeof portalHistoryReturnApproval==='function'?portalHistoryReturnApproval(back,returnOptions,message):portalNavigate(back,returnOptions).then(()=>{if(message)get('message').textContent=message;});
  const p=panel('기본 결재선 편집');
  const [org,members]=await Promise.all([rpc('hr_organization'),rpc('hr_my_route_members')]);
  if(!members||!Array.isArray(members.approvers)||!Array.isArray(members.references))throw Error('결재선 정보를 조회할 수 없습니다.');
  const initial=members.approvers,initialRefs=members.references;
  if(!org)throw Error('조직도를 조회할 수 없습니다.');
  const departments=orderEmployeeDepartments(org.departments||[]);
  const employees=orderEmployeesByDepartment(org.employees,employeeDepartmentLookup(departments));
  const selected=initial.slice(),references=initialRefs.slice(),byId=new Map(employees.map(e=>[e.id,e]));
  const layout=add(p,'div');layout.className='route-editor-grid';
  const tree=add(layout,'div');tree.className='route-org';
  const search=formField(tree,'조직도 검색','input');search.type='search';
  const teamPicker=add(tree,'div');teamPicker.className='reference-team-picker';
  add(teamPicker,'h3','팀 전체 참조');
  const teamButtons=add(teamPicker,'div');teamButtons.className='reference-team-buttons';teamButtons.setAttribute('role','group');teamButtons.setAttribute('aria-label','팀 전체 참조');
  add(teamPicker,'small','본인·결재자·미활성 계정 제외').className='reference-team-help';
  const teamCandidates=()=>referenceTeamCandidates({departments,employees},selected,portalSession.id);
  const referenceLimit=59; // Existing hr_save_route_members API limit.
  const branches=add(tree,'div');
  const right=add(layout,'div');right.className='route-order';
  add(right,'h2','결재 순서');add(right,'p','기안자 · '+portalSession.name);
  const order=add(right,'div');
  const refHeading=add(right,'h2','참조자');add(right,'p','근태신청 진행 알림을 받으며 승인·반려 권한은 없습니다.');
  const refOrder=add(right,'div');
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
    refHeading.textContent='참조자'+(references.length?' ('+references.length+'명)':'');
    refOrder.replaceChildren();
    if(!references.length)add(refOrder,'p','지정된 참조자 없음');
    const removeReferences=ids=>{
      const remove=new Set(ids);
      for(let i=references.length-1;i>=0;i--)if(remove.has(references[i]))references.splice(i,1);
      renderOrder();renderTree();
    };
    const personRow=(host,id)=>{
      const row=add(host,'div');row.className='routeRow reference-row';
      add(row,'span',byId.get(id)?.name||'미등록');
      button(row,'삭제',()=>removeReferences([id])).className='alt';
    };
    const names=new Map(employees.map(e=>[e.id,e.name]));
    for(const group of referenceDisplayGroups(references,teamCandidates())){
      if(!group.team){personRow(refOrder,group.ids[0]);continue;}
      const row=add(refOrder,'div');row.className='reference-group-row';row.dataset.referenceGroup=group.team;
      const details=add(row,'details');details.className='reference-group-details';
      add(details,'summary',referenceGroupLabel(group,names));
      const people=add(details,'div');people.className='reference-group-members';
      for(const id of group.ids)personRow(people,id);
      const remove=button(row,'삭제',()=>removeReferences(group.ids));remove.className='alt';remove.setAttribute('aria-label',group.team+' 전체 참조 삭제');
    }
  }
  function renderTeamPicker(){
    teamButtons.replaceChildren();
    // Search filters the visible tree only, never the team-wide selection.
    for(const {name,ids:eligible} of teamCandidates()){
      const chosen=eligible.filter(id=>references.includes(id)).length;
      const all=eligible.length>0&&chosen===eligible.length;
      const label=name+' '+(chosen?chosen+'/'+eligible.length:eligible.length)+'명';
      const chip=button(teamButtons,label,()=>{
        if(all){
          const remove=new Set(eligible);
          for(let i=references.length-1;i>=0;i--)if(remove.has(references[i]))references.splice(i,1);
        }else{
          const missing=eligible.filter(id=>!references.includes(id));
          if(references.length+missing.length>referenceLimit)throw Error('참조자는 최대 '+referenceLimit+'명까지 지정할 수 있습니다. 기존 참조자를 일부 해제해 주세요.');
          references.push(...missing);
        }
        renderOrder();renderTree();
      });
      chip.type='button';chip.className='reference-team-chip alt';chip.dataset.referenceTeam=name;
      chip.disabled=!eligible.length;
      chip.setAttribute('aria-pressed',all?'true':chosen?'mixed':'false');
      chip.setAttribute('aria-label',name+(all?' 전체 참조 해제':' 전체 참조 추가')+' ('+eligible.length+'명 대상)');
      chip.title=eligible.length?(all?'이 팀의 참조자 전체 해제':'이 팀의 대상자 전체 추가'):'선택 가능한 활성 직원 없음';
    }
  }
  function renderTree(){
    renderTeamPicker();
    branches.replaceChildren();
    const query=search.value.trim().toLowerCase();
    for(const dept of [...departments,{id:null,name:'미지정'}]){
      const people=employees.filter(e=>e.department_id===dept.id&&(!query||(e.name+' '+dept.name).toLowerCase().includes(query)));
      if(!people.length)continue;
      const branch=add(branches,'details');branch.open=true;add(branch,'summary',dept.name);
      for(const e of people){
        const line=add(branch,'div');line.className='reference-person';
        add(line,'span',e.name+(e.id===portalSession.id?' (본인)':!e.can_approve?' (계정 미활성)':''));
        const tools=add(line,'div');tools.className='reference-person-tools';
        const disabled=e.id===portalSession.id||!e.can_approve||selected.includes(e.id)||references.includes(e.id);
        const a=button(tools,selected.includes(e.id)?'결재자 ✓':'결재자 추가',()=>{selected.push(e.id);renderOrder();renderTree();});
        a.className='alt';a.disabled=disabled;a.setAttribute('aria-label',e.name+' 결재자 추가');
        const b=button(tools,references.includes(e.id)?'참조자 ✓':'참조자 추가',()=>{if(references.length>=referenceLimit)throw Error('참조자는 최대 '+referenceLimit+'명까지 지정할 수 있습니다.');references.push(e.id);renderOrder();renderTree();});
        b.className='alt';b.disabled=disabled;b.setAttribute('aria-label',e.name+' 참조자 추가');
      }
    }
  }
  search.oninput=renderTree;renderOrder();renderTree();
  const actions=add(p,'div');actions.className='actions';
  button(actions,'취소',()=>returnToParent());
  button(actions,'저장',async()=>{
    if(!selected.length)throw Error('결재자를 지정하세요.');
    const sameApprovers=selected.length===initial.length&&selected.every((v,i)=>v===initial[i]);
    const sameRefs=references.length===initialRefs.length&&references.every((v,i)=>v===initialRefs[i]);
    if(sameApprovers&&sameRefs)return returnToParent();
    if(selected.includes(portalSession.id)&&!sameApprovers)throw Error('기존 시험용 본인 결재선은 유지할 수 있습니다. 새 결재선은 다른 활성 직원으로 지정하세요.');
    await rpc('hr_save_route_members',{p_approvers:selected,p_references:references});await returnToParent('결재선과 참조자를 저장했습니다.');
  });
}
async function personalSettings(){
  const p=panel('개인설정');
  add(p,'p',portalSession.name+' · '+portalSession.employee_no);
  button(p,'기본 결재선 편집',()=>approvalRouteEditor());
  if(typeof mountPushSettings==='function')void mountPushSettings(p);
  add(p,'h2','비밀번호 변경');
  const form=add(p,'form');form.className='settings-form';form.noValidate=true;
  const current=formField(form,'현재 비밀번호','input');current.type='password';current.autocomplete='current-password';current.required=true;
  const next=formField(form,'새 비밀번호','input');next.type='password';next.autocomplete='new-password';next.minLength=6;next.maxLength=72;next.required=true;
  const verify=formField(form,'새 비밀번호 확인','input');verify.type='password';verify.autocomplete='new-password';verify.required=true;
  const status=add(form,'p');status.className='password-save-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.hidden=true;
  const submit=add(form,'button','저장');submit.type='submit';
  const show=(message,kind='error',field=null)=>{
    status.textContent=message;status.dataset.state=kind;status.hidden=false;
    [current,next,verify].forEach(x=>x.removeAttribute('aria-invalid'));
    if(field){field.setAttribute('aria-invalid','true');field.focus();}
  };
  form.addEventListener('input',()=>{if(!submit.disabled){status.hidden=true;[current,next,verify].forEach(x=>x.removeAttribute('aria-invalid'));}});
  form.onsubmit=async e=>{
    e.preventDefault();
    if(submit.disabled)return;
    if(!current.value){show('현재 비밀번호를 입력하세요.','error',current);return;}
    if(!next.value){show('새 비밀번호를 입력하세요.','error',next);return;}
    if(!/[A-Za-z]/.test(next.value)||!/[0-9]/.test(next.value)||next.value.length<6||new TextEncoder().encode(next.value).length>72){show('새 비밀번호는 영문과 숫자를 포함하여 6자 이상으로 입력하세요. (최대 72바이트)','error',next);return;}
    if(next.value!==verify.value){show('새 비밀번호와 확인 비밀번호가 일치하지 않습니다.','error',verify);return;}
    if(next.value===current.value){show('현재 비밀번호와 다른 새 비밀번호를 설정하세요.','error',next);return;}
    const owner=portalSession.authId,employeeNo=portalSession.employee_no,version=epoch;
    const oldPassword=current.value,newPassword=next.value;
    submit.disabled=true;[current,next,verify].forEach(x=>x.disabled=true);show('비밀번호를 확인하고 저장 중입니다.','pending');
    let fresh=null,changed=false;
    try{
      try{fresh=await request('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email:employeeNo+'@hr.daesung.invalid',password:oldPassword})});}
      catch(error){if([400,401,403].includes(error.status))throw Error('현재 비밀번호가 올바르지 않습니다.');throw Error('인증 서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.');}
      if(fresh.user?.id!==owner||!fresh.access_token||version!==epoch)throw Error('계정 상태가 변경되었습니다. 다시 로그인하세요.');
      try{await request('/auth/v1/user',{method:'PUT',headers:{Authorization:'Bearer '+fresh.access_token},body:JSON.stringify({password:newPassword})});}
      catch(error){if([400,422].includes(error.status))throw Error('새 비밀번호가 인증 서버의 비밀번호 정책을 충족하지 않습니다.');throw Error('비밀번호 변경 결과를 확인하지 못했습니다. 다시 로그인하여 확인하세요.');}
      changed=true;
      show('비밀번호가 저장되었습니다. 변경된 비밀번호로 다시 로그인해 주세요.','success');
      let revoked=true;
      try{if(typeof pushLogout==='function')await pushLogout();}catch{}
      try{await request('/auth/v1/logout?scope=global',{method:'POST',headers:{Authorization:'Bearer '+fresh.access_token}});}
      catch{revoked=false;}
      reset();openLogin();
      get('message').textContent='비밀번호가 저장되었습니다. 변경된 비밀번호로 다시 로그인하세요.'+(revoked?'':' 서버 전체 세션 종료 결과는 확인되지 않았습니다.');
    }catch(error){
      if(fresh?.access_token&&!changed)try{await request('/auth/v1/logout?scope=local',{method:'POST',headers:{Authorization:'Bearer '+fresh.access_token}});}catch{}
      if(form.isConnected)show(error.message||'비밀번호 변경에 실패했습니다.');
    }finally{
      current.value=next.value=verify.value='';
      submit.disabled=false;[current,next,verify].forEach(x=>x.disabled=false);
    }
  };
  void mountCertificateProfile(p);
}

async function mountCertificateProfile(parent){
  const owner=portalSession?.id,version=epoch;
  const section=add(parent,'section');section.className='certificate-profile-section';
  add(section,'h2','제증명서 발급 정보');
  const form=add(section,'form');form.className='certificate-profile-form';form.noValidate=true;
  const birth=formField(form,'생년월일','input');
  birth.name='birth_date';birth.type='date';birth.autocomplete='bday';birth.min='1900-01-01';birth.max=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
  const address=formField(form,'내 주소','input');
  address.name='address';address.type='text';address.maxLength=300;address.autocomplete='street-address';address.placeholder='도로명 주소 및 상세주소';
  const actions=add(form,'div');actions.className='certificate-profile-actions';
  const status=add(actions,'p');status.className='certificate-profile-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const retry=add(actions,'button','다시 조회');retry.type='button';retry.className='alt';retry.hidden=true;
  const save=add(actions,'button','저장');save.type='submit';
  add(section,'p','등록한 정보는 제증명서 신청 시 자동 입력됩니다. 이후 수정하거나 비워 저장할 수 있습니다.').className='certificate-profile-help';
  const alive=()=>section.isConnected&&portalSession?.id===owner&&epoch===version;
  const setBusy=busy=>{birth.disabled=address.disabled=save.disabled=busy;};
  const message=(value,kind)=>{status.textContent=value;status.dataset.state=kind;};
  const render=profile=>{birth.value=profile?.birth_date||'';address.value=profile?.address||'';};
  let ready=false;
  async function load(){
    ready=false;setBusy(true);retry.hidden=true;message('등록 정보를 불러오는 중입니다.','pending');
    try{
      const rows=await request('/rest/v1/rpc/hr_my_certificate_profile',{method:'POST',body:'{}'});
      if(!alive())return;
      if(!Array.isArray(rows))throw Error('Invalid profile response');
      render(rows[0]);ready=true;message('','');setBusy(false);
    }catch(e){
      if(!alive())return;
      message('등록 정보를 불러오지 못했습니다. 다시 조회해 주세요.','error');retry.hidden=false;
    }
  }
  retry.onclick=load;
  form.addEventListener('input',()=>{if(ready&&!save.disabled)message('','');});
  form.onsubmit=async event=>{
    event.preventDefault();
    if(!ready||save.disabled||!alive())return;
    if(birth.validity.badInput||!birth.checkValidity()){
      message('올바른 생년월일을 입력하세요.','error');birth.focus();return;
    }
    if(address.value.length>300){message('주소는 300자 이내로 입력하세요.','error');address.focus();return;}
    const values={p_birth_date:birth.value||null,p_address:address.value.trim()||null};
    setBusy(true);message('저장 중입니다.','pending');
    try{
      const rows=await request('/rest/v1/rpc/hr_save_my_certificate_profile',{method:'POST',body:JSON.stringify(values)});
      if(!alive())return;
      if(!Array.isArray(rows)||rows.length!==1)throw Error('Invalid save response');
      render(rows[0]);message(rows[0].birth_date||rows[0].address?'저장되었습니다.':'등록 정보가 삭제되었습니다.','success');
    }catch(e){if(alive())message('저장하지 못했습니다. 다시 시도해 주세요.','error');}
    finally{if(alive())setBusy(false);}
  };
  await load();
}
