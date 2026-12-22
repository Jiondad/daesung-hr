// Scheduled server-only deletion; the shared token is checked against Supabase Vault by the service-only RPC.
// No user files or credentials are logged.
const url=Deno.env.get('SUPABASE_URL')||'', key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
const headers={'apikey':key,'Authorization':'Bearer '+key,'Content-Type':'application/json'};
const response=(status:number,data:Record<string,unknown>)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
async function cleanupRpc(token:string,ids:string[]|null){
 const res=await fetch(url+'/rest/v1/rpc/hr_notice_cleanup',{method:'POST',headers,body:JSON.stringify({p_token:token,p_done:ids})});
 if(!res.ok)throw new Error(res.status===401||res.status===403?'unauthorized':'rpc_failed');
 return await res.json();
}
Deno.serve(async(req:Request)=>{
 if(req.method!=='POST')return response(405,{ok:false});
 const token=req.headers.get('x-hr-cleanup-key')||'';
 if(!/^[a-f0-9]{64}$/.test(token))return response(403,{ok:false});
 if(!url||!key)return response(503,{ok:false});
 try{
   const batch=await cleanupRpc(token,null);
   if(!Array.isArray(batch))throw Error('invalid_batch');
   if(batch.length===0)return response(200,{ok:true,eligible:0,purged:0});
   const paths=batch.map(f=>f.object_path),ids=batch.map(f=>f.id);
   if(paths.some(p=>typeof p!=='string'||!/^[a-f0-9-]{36}$/.test(p)))throw Error('invalid_path');
   const remove=await fetch(url+'/storage/v1/object/hr-notice-files',{method:'DELETE',headers,body:JSON.stringify({prefixes:paths})});
   if(!remove.ok)return response(502,{ok:false,eligible:batch.length});
   const done=await cleanupRpc(token,ids);
   if(done?.purged!==batch.length)return response(502,{ok:false,eligible:batch.length,purged:done?.purged??0});
   return response(200,{ok:true,eligible:batch.length,purged:done.purged});
 }catch(e){return response(e instanceof Error&&e.message==='unauthorized'?403:502,{ok:false});}
});
