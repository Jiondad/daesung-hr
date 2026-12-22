async function api(action,data={}){
 if(preview)return demo(action,data);
 let r;try{r=await fetch('/api/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})}catch{throw Error('로컬 서버의 응답을 받지 못했습니다. 실행 창이 열려 있는지 확인하고 서버 상태를 확인하세요.')}
 const j=await r.json();if(!r.ok)throw Object.assign(Error(j.error),{status:r.status});return j
}
function show(...ids){for(const id of ['login','change','home','apply','inbox'])el(id).hidden=!ids.includes(id)}
function error(e){el('msg').textContent=e.message}
async function act(action,data={}){
 try{await api(action,data);if(action==='logout'){show('login');el('msg').textContent='';return}await refresh();el('msg').textContent='처리되었습니다.'}catch(e){error(e)}
}
el('loginForm').onsubmit=async e=>{e.preventDefault();try{const r=await api('login',{id:el('emp').value,pw:el('pw').value});el('pw').value='';el('msg').textContent='';if(r.first)show('change');else await refresh()}catch(e){error(e)}};
el('changeForm').onsubmit=async e=>{e.preventDefault();try{await api('change',{proof:el('proof').value,pw:el('newpw').value});e.target.reset();show('login');el('msg').textContent='새 비밀번호로 로그인하세요.'}catch(e){error(e)}};
