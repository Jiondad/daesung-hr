// Notice attachments: private Storage, no file content in GitHub or the HR database.
const noticeFileMax=10*1024*1024,noticeFileCount=5;
const noticeFileExt=/[.](pdf|doc|docx|xls|xlsx|ppt|pptx|hwp|hwpx|txt|csv|png|jpg|jpeg|webp|gif|zip|7z|odt|ods|odp)$/i;
const noticeFileSize=n=>n>=1024*1024?(n/1024/1024).toFixed(1)+' MB':Math.max(1,Math.ceil(n/1024))+' KB';
const noticeExpiryFmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
function noticeExpiry(value){return value?noticeExpiryFmt.format(new Date(value)):'등록 후 30일';}
async function noticeStorageFetch(path,options={}){
  const current=epoch;
  if(!token)throw Error('다시 로그인해 주세요.');
  const res=await fetch(endpoint+'/storage/v1/'+path,{...options,cache:'no-store',headers:{apikey,Authorization:'Bearer '+token,...options.headers}});
  if(current!==epoch)throw Error('세션이 변경되었습니다.');
  if(!res.ok)throw Error('첨부파일 처리에 실패했습니다. 권한·만료일·파일 크기를 확인해 주세요.');
  return res;
}
async function noticeUpload(file,reservation){
  await noticeStorageFetch('object/hr-notice-files/'+encodeURIComponent(reservation.object_path),{method:'POST',body:file,headers:{'Content-Type':'application/octet-stream','x-upsert':'false'}});
}
async function noticeDownload(file){
  if(new Date(file.expires_at)<=new Date())throw Error('삭제예정일이 지나 다운로드할 수 없습니다.');
  const response=await noticeStorageFetch('object/authenticated/hr-notice-files/'+encodeURIComponent(file.object_path));
  const data=await response.blob();
  const url=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}));
  const a=document.createElement('a');a.href=url;a.download=file.filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function renderNoticeFiles(host,files){
  if(!files?.length)return;
  const box=add(host,'div');box.className='notice-file-list';
  add(box,'strong','첨부파일 '+files.length+'개');
  for(const file of files){
    const line=add(box,'div');line.className='notice-file-row';
    button(line,file.filename,()=>noticeDownload(file)).className='alt notice-file-download';
    add(line,'small',noticeFileSize(file.size_bytes)+' · 삭제예정일 '+noticeExpiry(file.expires_at));
  }
}
function noticeFilePicker(form,existing=[]){
  const box=add(form,'section');box.className='notice-file-picker';
  add(box,'h3','첨부파일');
  const drop=add(box,'div');drop.className='notice-drop-zone';
  const choose=add(drop,'button','파일 선택');choose.type='button';choose.className='alt';
  add(drop,'span','또는 파일을 이곳에 끌어다 놓으세요.');
  const input=add(drop,'input');input.type='file';input.multiple=true;input.hidden=true;input.accept='.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.hwp,.hwpx,.txt,.csv,.png,.jpg,.jpeg,.webp,.gif,.zip,.7z,.odt,.ods,.odp';input.setAttribute('aria-label','첨부파일 선택');
  const help=add(box,'p','최대 5개 · 파일당 10MB · 등록 후 30일 자동 삭제');help.className='notice-file-help';
  const list=add(box,'div');list.className='notice-file-list';
  let pending=[],removed=new Set(),locked=false;
  function draw(){
    list.replaceChildren();
    const item=(name,meta,action)=>{
      const row=add(list,'div');row.className='notice-file-row';
      const text=add(row,'div');text.className='notice-file-info';add(text,'span',name);add(text,'small',meta);
      const del=add(row,'button','제외');del.type='button';del.className='alt';del.disabled=locked;del.setAttribute('aria-label',name+' 첨부 제외');del.onclick=()=>{if(!locked){action();draw();}};
    };
    for(const f of existing.filter(x=>!removed.has(x.id)))item(f.filename,noticeFileSize(f.size_bytes)+' · 삭제예정일 '+noticeExpiry(f.expires_at),()=>removed.add(f.id));
    pending.forEach((f,i)=>item(f.name,noticeFileSize(f.size)+' · 삭제예정일 '+noticeExpiry(null),()=>pending.splice(i,1)));
  }
  function accept(selected){
    if(locked)return;
    const warnings=[];
    for(const f of Array.from(selected||[])){
      if(!f.size||f.size>noticeFileMax||f.name.length>180||!noticeFileExt.test(f.name)){warnings.push(f.name+' (형식 또는 크기 확인)');continue;}
      if(existing.length-removed.size+pending.length>=noticeFileCount){warnings.push('최대 5개까지 첨부할 수 있습니다.');break;}
      if(pending.some(x=>x.name===f.name&&x.size===f.size&&x.lastModified===f.lastModified))continue;
      pending.push(f);
    }
    draw();get('message').textContent=warnings.join(' · ');
  }
  choose.onclick=()=>{if(!locked)input.click();};
  input.onchange=()=>{accept(input.files);input.value='';};
  drop.ondragover=e=>{e.preventDefault();if(!locked)drop.classList.add('dragging');};
  drop.ondragleave=()=>drop.classList.remove('dragging');
  drop.ondrop=e=>{e.preventDefault();drop.classList.remove('dragging');accept(e.dataTransfer?.files);};
  draw();
  return {get added(){return pending.slice();},get removed(){return [...removed];},lock(value){locked=value;choose.disabled=input.disabled=value;draw();}};
}
