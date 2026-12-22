// Initial enrollment and administrator-issued one-time PINs. No service secret or PIN is stored in the browser.
const url = Deno.env.get("SUPABASE_URL")!;
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const origin = "https://jiondad.github.io";
const headers = {"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const answer=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers});
const encoder=new TextEncoder();
const hex=(buf:ArrayBuffer)=>Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,"0")).join("");
const hmacKey=crypto.subtle.importKey("raw",encoder.encode(service),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
const pinHash=async(no:string,pin:string)=>hex(await crypto.subtle.sign("HMAC",await hmacKey,encoder.encode("hr-activate-pin-v1:"+no+":"+pin)));
function randomPin(){
 const a=new Uint32Array(1),limit=Math.floor(2**32/1000000)*1000000;
 do {crypto.getRandomValues(a);} while(a[0]>=limit);
 return String(a[0]%1000000).padStart(6,"0");
}
async function call(path:string,body:unknown,method="POST",auth=service,allowMissing=false){
 const r=await fetch(url+path,{method,headers:{apikey:service,Authorization:"Bearer "+auth,"Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
 if(allowMissing&&r.status===404)return null;
 if(!r.ok)throw new Error("Operation failed");
 const result=await r.text();return result?JSON.parse(result):null;
}
const rpc=(name:string,body:unknown)=>call("/rest/v1/rpc/"+name,body);
const validNo=(v:unknown)=>typeof v==="string"&&/^\d{6}$/.test(v);
const validId=(v:unknown)=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return answer(405,{error:"Method"});
 let claim:string|undefined;
 try{
  if((Number(req.headers.get("content-length"))||0)>4096)return answer(400,{error:"Invalid input"});
  const body=await req.json();
  if(body.action==="admin_status"||body.action==="admin_issue"){
   const auth=req.headers.get("authorization")||"";
   if(!auth.startsWith("Bearer "))return answer(403,{error:"Admin required"});
   let user;
   try{user=await call("/auth/v1/user",undefined,"GET",auth.slice(7));}catch{return answer(403,{error:"Admin required"});}
   if(!validId(user?.id))return answer(403,{error:"Admin required"});
   if(body.action==="admin_status")return answer(200,await rpc("hr_admin_enrollment_status",{p_actor:user.id}));
   if(!validId(body.employee_id)||!validNo(body.employee_no)||typeof body.reset!=="boolean")return answer(400,{error:"Invalid input"});
   const pin=randomPin(),hash=await pinHash(body.employee_no,pin);
   const status=await rpc("hr_admin_issue_pin",{p_actor:user.id,p_employee_id:body.employee_id,p_employee_no:body.employee_no,p_hash:hash,p_reset:body.reset});
   return answer(200,status==="issued"?{status,pin,valid_hours:24}:{status});
  }
  const {employee_no,initial_password,activation_code,new_password}=body;
  const isPin=typeof activation_code==="string"&&/^\d{6}$/.test(activation_code);
  const legacy=typeof activation_code==="string"&&/^[A-Za-z0-9_-]{24}$/.test(activation_code);
  if(!validNo(employee_no)||initial_password!=="1234"||(!isPin&&!legacy)||typeof new_password!=="string"||new_password.length<6||encoder.encode(new_password).length>72||!/[A-Za-z]/.test(new_password)||!/[0-9]/.test(new_password))return answer(400,{error:"Invalid input"});
  const hash=isPin?await pinHash(employee_no,activation_code):hex(await crypto.subtle.digest("SHA-256",encoder.encode(activation_code)));
  const [row]=await rpc(isPin?"hr_claim_pin_enrollment":"hr_claim_enrollment",{p_employee_no:employee_no,p_hash:hash});
  if(!row)return answer(403,{error:"Activation unavailable"});
  claim=row.claim_id;
  // A reset detaches and disables the old identity in SQL before a new PIN is issued.
  // Delete that retired Auth identity only after this exact PIN is successfully claimed.
  if(row.retired_auth_id){await call("/auth/v1/admin/users/"+row.retired_auth_id,undefined,"DELETE",service,true);}
  const email=employee_no+"@hr.daesung.invalid";
  const user=row.auth_id
   ?await call("/auth/v1/admin/users/"+row.auth_id,{password:new_password},"PUT")
   :await call("/auth/v1/admin/users",{email,password:new_password,email_confirm:true,app_metadata:{hr_enrollment:row.enrollment_id}});
  if(await rpc("hr_complete_enrollment",{p_claim:claim,p_auth_user:user.id})!==true)throw new Error("Activation failed");
  return answer(200,{activated:true});
 }catch{
  if(claim)try{await rpc("hr_release_enrollment",{p_claim:claim});}catch{/* Claim expires automatically. */}
  return answer(400,{error:"Operation failed"});
 }
});
