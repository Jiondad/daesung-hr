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
  const importance=add(form,'label');importance.className='notice-important-option';
  const important=add(importance,'input');important.type='checkbox';important.checked=notice?.is_important===true;
  add(importance,'span',notice?'중요 공지 표시 (수정 시 알림 재발송 없음)':'중요 공지 · 전 임직원 스마트폰 알림');
  if(!notice)add(form,'small','알림을 허용한 기기에만 푸시가 전송됩니다.').className='notice-file-help';
  const picker=noticeFilePicker(form,notice?.files??[]);
  const actions=add(form,'div');actions.className='notice-actions';
  const cancel=button(actions,'취소',()=>host.replaceChildren());cancel.className='alt';
  const save=add(actions,'button',notice?'수정 저장':'등록');save.type='submit';
  form.onsubmit=async event=>{
    event.preventDefault();
    if(save.disabled)return;
    const subject=title.value.trim(),content=body.value.trim();
    if(!subject||!content){get('message').textContent='제목과 내용을 입력해 주세요.';return;}
    if(!notice&&important.checked&&!confirm('중요 공지로 등록하고 전 임직원의 알림 허용 기기에 푸시를 전송하시겠습니까?'))return;
    const values={p_title:subject,p_body:content,p_important:important.checked};
    if(notice)Object.assign(values,{p_id:notice.id,p_expected:notice.updated_at});
    save.disabled=cancel.disabled=title.disabled=body.disabled=important.disabled=true;picker.lock(true);
    const staged=[];
    get('message').textContent=picker.added.length?'첨부파일 업로드 중…':'저장 중…';
    try{
      if(!portalIsAdmin())throw Error('관리자 권한이 필요합니다.');
      for(const file of picker.added){
        const reservation=await rpc('hr_reserve_notice_file',{p_name:file.name,p_size:file.size});
        if(!reservation?.id||!reservation?.object_path)throw Error('첨부파일 예약 실패');
        staged.push(reservation.id);await noticeUpload(file,reservation);
      }
      const result=await rpc('hr_save_notice_with_alert',{p_action:notice?'update':'create',...values,p_add:staged,p_remove:picker.removed});
      if(result?.ok!==true)throw Error('공지 또는 첨부파일이 변경되었습니다. 새로고침해 주세요.');
      if(!p.isConnected)return;
      const message=notice?'공지를 수정했습니다.':result.important?'중요 공지를 등록했습니다. 전체 알림 요청 '+Number(result.queued_devices||0)+'개 기기.':'공지를 등록했습니다.';
      try{await portalNavigate('news',{noticeId:result.id});get('message').textContent=message;}
      catch{get('message').textContent=message+' 목록은 새로고침해 주세요.';}
    }catch(e){
      // Only unpublished reservations belonging to this administrator can be discarded.
      await Promise.allSettled(staged.map(id=>rpc('hr_discard_notice_file',{p_id:id})));
      if(p.isConnected)get('message').textContent=e.message;
    }
    finally{save.disabled=cancel.disabled=title.disabled=body.disabled=important.disabled=false;picker.lock(false);}
  };
  title.focus();
}
function noticeBadge(parent,n){
  if(n.is_important)add(parent,'span','중요').className='notice-important';
  if(!n.is_read)add(parent,'span','미확인').className='notice-unread';
}
async function renderNotices({noticeId=null}={}){
  const p=panel('인사공지');p.classList.add('notice-module');
  const admin=portalIsAdmin();
  const tools=add(p,'div');tools.className='notice-toolbar';
  const info=add(tools,'span','조회 중…');
  const editor=add(p,'div');editor.className='notice-editor-host';
  const host=add(p,'div');host.className='notice-list';
  if(noticeId){button(tools,'목록',()=>portalNavigate('news')).className='alt notice-back';}
  else if(admin)button(tools,'공지 등록',()=>noticeEditor(editor,p)).className='notice-create';
  button(tools,'새로고침',()=>portalNavigate('news',noticeId?{noticeId}:{})).className='alt';
  const [items,files]=await Promise.all([rpc('hr_notice_listing'),rpc('hr_notice_files')]);
  if(!p.isConnected)return;
  if(!Array.isArray(items)||!Array.isArray(files))throw Error('인사공지를 조회하지 못했습니다.');
  const byNotice=new Map();
  for(const f of files){if(!byNotice.has(f.notice_id))byNotice.set(f.notice_id,[]);byNotice.get(f.notice_id).push(f);}
  if(noticeId){
    info.textContent='공지 상세';
    const n=items.find(x=>x.id===noticeId);
    if(!n){add(host,'p','공지를 찾을 수 없거나 삭제되었습니다.').className='notice-empty';return;}
    n.files=byNotice.get(n.id)||[];
    const detail=add(host,'article');detail.className='notice-full';
    const header=add(detail,'header');header.className='notice-full-header';
    const badges=add(header,'div');badges.className='notice-badges';noticeBadge(badges,n);
    add(header,'h2',n.title);
    const meta=add(header,'div');meta.className='notice-full-meta';
    add(meta,'span','등록일 '+noticeDate(n.published_at));
    if(n.files.length)add(meta,'span','첨부 '+n.files.length+'개');
    if(admin){
      const actions=add(meta,'div');actions.className='notice-actions';
      button(actions,'수정',()=>noticeEditor(editor,p,n)).className='alt';
      button(actions,'삭제',async()=>{
        if(!confirm('이 공지를 삭제하시겠습니까? 임직원에게 더 이상 표시되지 않습니다.'))return;
        await noticeAdminRequest('remove',{p_id:n.id,p_expected:n.updated_at});
        if(!p.isConnected)return;
        try{await portalNavigate('news');get('message').textContent='공지를 삭제했습니다.';}
        catch{get('message').textContent='공지를 삭제했습니다. 목록은 새로고침해 주세요.';}
      }).className='alt notice-remove';
    }
    const content=add(detail,'p',n.body);content.className='notice-body';
    renderNoticeFiles(detail,n.files);
    if(!n.is_read){
      try{await rpc('hr_read_notice',{p_id:n.id});n.is_read=true;badges.querySelector('.notice-unread')?.remove();}
      catch(e){if(p.isConnected)get('message').textContent=e.message;}
    }
    return;
  }
  info.textContent='전체 '+items.length+'건';
  if(!items.length){add(host,'p','등록된 인사공지가 없습니다.').className='notice-empty';return;}
  const header=add(host,'div');header.className='notice-list-head';add(header,'span','제목');add(header,'span','등록일');
  for(const n of items){
    const row=add(host,'div');row.className='notice-list-row';
    const heading=button(row,'',()=>portalNavigate('news',{noticeId:n.id}));heading.className='notice-title-link';
    const badges=add(heading,'span');badges.className='notice-badges';noticeBadge(badges,n);
    add(heading,'span',n.title).className='notice-title-text';
    const number=byNotice.get(n.id)?.length||0;
    if(number)add(heading,'span','첨부 '+number).className='notice-attachment-count';
    const date=add(row,'time',noticeDate(n.published_at));date.className='notice-list-date';date.dateTime=n.published_at;
  }
}
