const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {spawnSync} = require('node:child_process');
const {webcrypto} = require('node:crypto');
const path = require('node:path');
globalThis.crypto = webcrypto;
vm.runInThisContext(fs.readFileSync(path.join(__dirname,'../../portal/erp-read.js'),'utf8'));
(async()=>{
 const id='00000000-0000-4000-a000-000000000001',keys=await erpReadKey();
 const result=spawnSync('python3',['-c','import json,sys; from read_worker import seal; print(json.dumps(seal(sys.argv[1],sys.stdin.read(),[{"status":"synthetic","amount":123}])));',id],{cwd:path.join(__dirname,'..'),input:keys.publicKey,encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 const envelope=JSON.parse(result.stdout);
 assert.deepEqual(await erpReadOpen(id,envelope,keys.privateKey),[{status:'synthetic',amount:123}]);
 await assert.rejects(erpReadOpen('00000000-0000-4000-a000-000000000002',envelope,keys.privateKey));
 console.log('ERP_BROWSER_CRYPTO_PASS');
})().catch(e=>{console.error(e);process.exitCode=1;});
