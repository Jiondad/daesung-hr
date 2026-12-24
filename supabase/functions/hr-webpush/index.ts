// Server-only dispatch. The database authenticates the wake token and leases every delivery.
// VAPID private key is created once inside the Edge runtime and retained in Vault.
import webpush from "npm:web-push@3.6.7";
const url=Deno.env.get("SUPABASE_URL")||"", key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const json=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const allowed=/^https:\/\/(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com|[a-z0-9-]+\.wns\.windows\.com)\/[^\s#]+$/;
type Job={id:string;lease:string;event_type:string;endpoint:string;p256dh:string;auth:string};
const bodies:Record<string,string>={
 approval:"결재할 근태 문서가 있습니다.",
 reference_submit:"참조 근태 문서가 상신되었습니다.",reference_progress:"참조 근태 문서의 결재가 진행되었습니다.",
 reference_approved:"참조 근태 문서가 최종 승인되었습니다.",reference_rejected:"참조 근태 문서가 반려되었습니다.",reference_cancelled:"참조 근태 문서가 취소되었습니다.",
 owner_approved:"내 근태 문서가 최종 승인되었습니다.",owner_rejected:"내 근태 문서가 반려되었습니다.",owner_cancelled:"내 근태 문서가 취소되었습니다.",
 important_notice:"새로운 중요 인사공지가 등록되었습니다.",
 test:"스마트폰 알림이 정상적으로 도착했습니다."
};
async function rpc(name:string,body:Record<string,unknown>){
 const result=await fetch(url+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 if(!result.ok)throw Error(result.status===401||result.status===403?"unauthorized":"rpc_failed");
 return result.json();
}
async function send(job:Job,config:{public_key:string;private_key:string}){
 if(!allowed.test(job.endpoint)||!bodies[job.event_type])return "failed";
 try{
  const payload=JSON.stringify({id:job.id,body:bodies[job.event_type],target:job.event_type==="important_notice"?"news":job.event_type==="approval"?"pending":job.event_type.startsWith("reference_")?"reference-unread":job.event_type.startsWith("owner_")?"mine":"settings"});
  const details=webpush.generateRequestDetails({endpoint:job.endpoint,keys:{p256dh:job.p256dh,auth:job.auth}},payload,{
   TTL:3600,urgency:"high",vapidDetails:{subject:"https://jiondad.github.io/daesung-hr/",publicKey:config.public_key,privateKey:config.private_key}
  });
  const resp=await fetch(details.endpoint,{method:"POST",headers:details.headers,body:details.body,redirect:"error",signal:AbortSignal.timeout(10000)});
  if(resp.ok)return "sent";
  if(resp.status===404||resp.status===410)return "expired";
  if(resp.status===429||resp.status>=500)return "retry";
  return "failed";
 }catch{return "retry";}
}
Deno.serve(async(req:Request)=>{
 if(req.method!=="POST")return json(405,{ok:false});
 const token=req.headers.get("x-hr-push-key")||"";
 if(!/^[a-f0-9]{64}$/.test(token)||!url||!key)return json(403,{ok:false});
 try{
  let config=await rpc("hr_push_dispatch_config",{p_token:token});
  if(!config.public_key){
   const pair=webpush.generateVAPIDKeys();
   config=await rpc("hr_push_dispatch_config",{p_token:token,p_public:pair.publicKey,p_private:pair.privateKey});
  }
  if(!config.public_key||!config.private_key)return json(503,{ok:false});
  const jobs:Job[]=await rpc("hr_push_dispatch_claim",{p_token:token});
  if(!Array.isArray(jobs)||jobs.length>20)return json(502,{ok:false});
  let accepted=0,finished=0;
  await Promise.all(jobs.map(async job=>{
   const outcome=await send(job,config);
   const ok=await rpc("hr_push_dispatch_finish",{p_token:token,p_id:job.id,p_lease:job.lease,p_outcome:outcome});
   if(ok){finished++;if(outcome==="sent")accepted++;}
  }));
  return json(200,{ok:true,leased:jobs.length,finished,accepted});
 }catch(e){return json(e instanceof Error&&e.message==="unauthorized"?403:502,{ok:false});}
});
