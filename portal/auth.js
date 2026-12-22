function openLogin(){
  get('activate').hidden=true;
  get('login').hidden=false;
  get('accountButton').setAttribute('aria-expanded','true');
  get('credentials').elements.employee_no.focus();
}
get('accountButton').onclick=()=>{
  if(token){if(confirm('로그아웃하시겠습니까?'))logout();return;}
  if(!get('login').hidden||!get('activate').hidden){reset();return;}
  openLogin();
};
async function logout(){
  try{if(token)await request('/auth/v1/logout?scope=local',{method:'POST'});}
  finally{reset();}
}
get('cancelActivation').onclick=()=>{get('activationForm').reset();openLogin();};
if(location.hash==='#login')openLogin();
async function signIn(employee_no,password){
  const email=employee_no+'@hr.daesung.invalid';
  reset();get('message').textContent='';
  try{
    const session=await request('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email,password})});
    token=session.access_token;
    expiry=setTimeout(()=>{reset();get('message').textContent='세션이 만료되었습니다.';},session.expires_in*1000);
    const roles=await list('user_roles','select=role&enabled=eq.true&user_id=eq.'+session.user.id);
    const [self]=await list('employees','select=name,employee_no&auth_user_id=eq.'+session.user.id);
    if(roles.length!==1||!self)throw Error('인사 계정 연결이 필요합니다.');
    get('accountButton').setAttribute('aria-label','마이페이지 로그아웃');get('accountButton').title='마이페이지 로그아웃';
    const home=()=>add(panel('마이홈'),'p',self.name+' · '+self.employee_no);
    const menu=get('menu');button(menu,'마이홈',home);
    button(menu,'근태 · 제증명 결재',documents);
    button(menu,'급여명세서',payroll);
    if(['admin','super_admin'].includes(roles[0].role)){button(menu,'임직원마스터',master);button(menu,'연차관리대장',ledger);}
    button(menu,'로그아웃',logout);
    home();
  }catch(e){reset();openLogin();get('message').textContent='사번과 비밀번호 또는 계정 활성화 상태를 확인하세요.';}
}
get('credentials').onsubmit=async event=>{
  event.preventDefault();const form=event.target;
  const employee_no=form.elements.employee_no.value.trim(),password=form.elements.password.value;
  if(!/^\d{6}$/.test(employee_no))return;
  if(password==='1234'){
    form.reset();get('login').hidden=true;get('activationForm').reset();
    get('activationForm').elements.employee_no.value=employee_no;
    get('activate').hidden=false;get('activationForm').elements.activation_code.focus();
    get('message').textContent='';return;
  }
  await signIn(employee_no,password);
};
get('activationForm').onsubmit=async event=>{
  event.preventDefault();
  const form=event.target,pw=form.elements.new_password.value,employee_no=form.elements.employee_no.value;
  if(pw!==form.elements.confirm.value||pw.length<6||!/[A-Za-z]/.test(pw)||!/[0-9]/.test(pw)){
    get('message').textContent='영문과 숫자 6자 이상으로 설정하고 비밀번호 확인값을 일치시켜 주세요.';return;
  }
  const submit=form.querySelector('button');submit.disabled=true;
  try{
    await request('/functions/v1/hr-activate',{method:'POST',body:JSON.stringify({employee_no,initial_password:'1234',activation_code:form.elements.activation_code.value.trim(),new_password:pw})});
    form.reset();await signIn(employee_no,pw);
  }catch(e){get('message').textContent='개별 활성화 코드와 사번을 확인하세요. 이미 변경했다면 새 비밀번호를 사용하세요.';}
  finally{submit.disabled=false;}
};
