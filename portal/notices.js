// HR notices: employees can read; administrators can publish and manage.
const noticeDateFmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'});
function noticeDate(value){return value?noticeDateFmt.format(new Date(value)):'—';}
async function noticeAdminRequest(action,values={}){
  if(!portalIsAdmin())throw Error('관리자 권한이 필요합니다.');
  const response=await rpc('hr_manage_notices',{p_action:action,...values});
  if(action!=='list'&&response?.ok!==true)throw Error('공지가 이미 변경되었거나 삭제되었습니다. 목록을 새로고침해 주세요.');
  return response;
}
function noticeEditor(host,p,notice=null){
  if(!portalIsAdmin())throw Error('관리자 권한이 필요합니다.');
  host.replaceChildren();
  const form=add(host,'form');form.className='notice-editor';
  add(form,'h2',notice?'공지 수정':'공지 등록');
  const title=add(add(form,'label','제목'),'input');title.type='text';title.maxLength=160;title.required=true;title.value=notice?.title??'';
  const body=add(add(form,'label','내용'),'textarea');body.rows=7;body.required=true;body.maxLength=10000;body.value=notice?.body??'';
  const picker=noticeFilePicker(form,notice?.files??[]);
  const actions=add(form,'div');actions.className='notice-actions';
  const cancel=button(actions,'취소',()=>host.replaceChildren());cancel.className='alt';
  const save=add(actions,'button',notice?'수정 저장':'등록');save.type='submit';
  form.onsubmit=async event=>{
    event.preventDefault();
    if(save.disabled)return;
    const subject=title.value.trim(),content=body.value.trim();
    if(!subject||!content){get('message').textContent='제목과 내용을 입력해 주세요.';return;}
    const values={p_title:subject,p_body:content};
    if(notice)Object.assign(values,{p_id:notice.id,p_expected:notice.updated_at});
    save.disabled=cancel.disabled=title.disabled=body.disabled=true;picker.lock(true);
    const staged=[];
    get('message').textContent=picker.added.length?'첨부파일 업로드 중…':'저장 중…';
    try{
      if(!portalIsAdmin())throw Error('관리자 권한이 필요합니다.');
      for(const file of picker.added){
        const reservation=await rpc('hr_reserve_notice_file',{p_name:file.name,p_size:file.size});
        if(!reservation?.id||!reservation?.object_path)throw Error('첨부파일 예약 실패');
        staged.push(reservation.id);await noticeUpload(file,reservation);
      }
      const result=await rpc('hr_save_notice_files',{p_action:notice?'update':'create',...values,p_add:staged,p_remove:picker.removed});
      if(result?.ok!==true)throw Error('공지 또는 첨부파일이 변경되었습니다. 새로고침해 주세요.');
      if(!p.isConnected)return;
      const message=notice?'공지를 수정했습니다.':'공지를 등록했습니다.';
      try{await renderNotices({noticeId:result.id});get('message').textContent=message;}
      catch{get('message').textContent=message+' 목록은 새로고침해 주세요.';}
    }catch(e){
      // Only unpublished reservations belonging to this administrator can be discarded.
      await Promise.allSettled(staged.map(id=>rpc('hr_discard_notice_file',{p_id:id})));
      if(p.isConnected)get('message').textContent=e.message;
    }
    finally{save.disabled=cancel.disabled=title.disabled=body.disabled=false;picker.lock(false);}
  };
  title.focus();
}
async function renderNotices({noticeId=null}={}){
  const p=panel('인사공지');p.classList.add('notice-module');
  const admin=portalIsAdmin();
  const tools=add(p,'div');tools.className='notice-toolbar';
  const count=add(tools,'span','조회 중…');
  const editor=add(p,'div');editor.className='notice-editor-host';
  const listHost=add(p,'div');listHost.className='notice-list';
  if(admin)button(tools,'공지 등록',()=>noticeEditor(editor,p)).className='notice-create';
  button(tools,'새로고침',()=>renderNotices()).className='alt';
  const [items,files]=await Promise.all([admin?noticeAdminRequest('list'):rpc('hr_notices'),rpc('hr_notice_files')]);
  if(!p.isConnected)return;
  if(!Array.isArray(files))throw Error('첨부파일 조회 실패');
  const byNotice=new Map();
  for(const f of files){if(!byNotice.has(f.notice_id))byNotice.set(f.notice_id,[]);byNotice.get(f.notice_id).push(f);}
  if(!Array.isArray(items))throw Error('인사공지를 조회하지 못했습니다.');
  count.textContent='전체 '+items.length+'건';
  if(!items.length){add(listHost,'p','등록된 인사공지가 없습니다.').className='notice-empty';return;}
  for(const n of items){
    n.files=byNotice.get(n.id)||[];
    const label=()=>n.title+(n.files.length?' · 첨부 '+n.files.length+'개':'')+(n.is_read?'':' · 새 공지');
    const row=add(listHost,'section');row.className='notice-row';
    const top=add(row,'div');top.className='notice-row-header';
    const detail=add(top,'details');detail.className='notice-detail';
    const heading=add(detail,'summary',label());
    add(detail,'small','등록일 '+noticeDate(n.published_at));
    const content=add(detail,'p',n.body);content.className='notice-body';
    renderNoticeFiles(detail,n.files);
    let reading=false;
    detail.ontoggle=async()=>{
      if(!detail.open||n.is_read||reading)return;
      reading=true;
      try{await rpc('hr_read_notice',{p_id:n.id});n.is_read=true;heading.textContent=label();}
      catch(e){if(p.isConnected)get('message').textContent=e.message;}
      finally{reading=false;}
    };
    if(admin){
      const actions=add(top,'div');actions.className='notice-actions notice-row-actions';
      button(actions,'수정',()=>noticeEditor(editor,p,n)).className='alt';
      button(actions,'삭제',async()=>{
        if(!confirm('이 공지를 삭제하시겠습니까? 임직원에게 더 이상 표시되지 않습니다.'))return;
        await noticeAdminRequest('remove',{p_id:n.id,p_expected:n.updated_at});
        if(!p.isConnected)return;
        try{await renderNotices();get('message').textContent='공지를 삭제했습니다.';}
        catch{get('message').textContent='공지를 삭제했습니다. 목록은 새로고침해 주세요.';}
      }).className='alt notice-remove';
    }
    if(noticeId===n.id)detail.open=true;
  }
}
