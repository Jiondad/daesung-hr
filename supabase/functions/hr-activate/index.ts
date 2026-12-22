// Initial account activation. The service key is available only inside the Edge Function.
const url = Deno.env.get("SUPABASE_URL")!;
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const origin = "https://jiondad.github.io";
const headers = {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json", "Cache-Control": "no-store"};
const answer = (status:number,body:unknown) => new Response(JSON.stringify(body),{status,headers});
async function call(path:string,body:unknown,method="POST"){
 const r=await fetch(url+path,{method,headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify(body)});
 if(!r.ok) throw new Error("Activation operation failed");
 return await r.json();
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS") return new Response(null,{status:204,headers});
 if(req.method!=="POST") return answer(405,{error:"Method"});
 let claim:string|undefined;
 try{
  if((Number(req.headers.get("content-length"))||0)>4096) return answer(400,{error:"Invalid input"});
  const {employee_no,initial_password,activation_code,new_password}=await req.json();
  if(typeof employee_no!=="string"||!/^\d{6}$/.test(employee_no)||initial_password!=="1234"||typeof activation_code!=="string"||!(/^[A-Za-z0-9_-]{24}$/.test(activation_code))||typeof new_password!=="string"||new_password.length<6||new_password.length>72||!/[A-Za-z]/.test(new_password)||!/[0-9]/.test(new_password)) return answer(400,{error:"Invalid input"});
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(activation_code));
  const hash=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
  const [row]=await call("/rest/v1/rpc/hr_claim_enrollment",{p_employee_no:employee_no,p_hash:hash});
  if(!row) return answer(403,{error:"Activation unavailable"});
  claim=row.claim_id;
  const email=employee_no+"@hr.daesung.invalid";
  const user=row.auth_id
   ? await call("/auth/v1/admin/users/"+row.auth_id,{password:new_password},"PUT")
   : await call("/auth/v1/admin/users",{email,password:new_password,email_confirm:true,app_metadata:{hr_enrollment:row.enrollment_id}});
  await call("/rest/v1/rpc/hr_complete_enrollment",{p_claim:claim,p_auth_user:user.id});
  return answer(200,{activated:true});
 }catch{
  if(claim) try{await call("/rest/v1/rpc/hr_release_enrollment",{p_claim:claim});}catch{/* claim expires automatically */}
  return answer(400,{error:"Activation failed"});
 }
});