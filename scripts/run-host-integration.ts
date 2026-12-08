import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,writeFile,readFile,open} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createConnection} from 'node:net';
const root=resolve(process.argv[2]);
assert(root.startsWith('/data/workspace/state/betterdsh-20261120/task-runtime/'));
await mkdir(root,{recursive:true});
// Fail closed rather than overwrite a previous run's evidence.
const marker=await open(join(root,'run.lock'),'wx');await marker.writeFile(String(process.pid));await marker.close();
const phases=[];
for(const phase of ['prepare','restart','verify']){
 const log=await open(join(root,phase+'.log'),'wx');
 const child=spawn(process.execPath,['--import','./modules/supervisor/test-support/register.mjs','scripts/host-integration.mjs',root,phase],{
  stdio:['ignore',log.fd,log.fd],env:{...process.env,DSH_TEST_MODULE_ROOT:'/app/runtime/node_modules/.pnpm/node_modules',DSH_HOME:join(root,'home'),TMPDIR:'/data/workspace/state/betterdsh-20261120/task-runtime/tmp'}});
 const timer=setTimeout(()=>child.kill('SIGKILL'),45000);
 const {code,signal}=await new Promise((yes,no)=>{child.once('error',no);child.once('exit',(code,signal)=>yes({code,signal}));});clearTimeout(timer);await log.close();
 phases.push({phase,pid:child.pid,code,signal,expectedExit:phase==='prepare'?73:0});
 await writeFile(join(root,'processes.json'),JSON.stringify(phases,null,2)+'\n');
 assert.equal(code,phase==='prepare'?73:0,`${phase} failed; inspect ${phase}.log`);
}
const results=[];for(const phase of ['prepare','restart','verify'])results.push(...JSON.parse(await readFile(join(root,phase+'-results.json'))).results);
const receipts=(await readFile(join(root,'receipts.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
const restores=receipts.filter(r=>r.event==='official-unarchive');assert.equal(restores.length,1);assert.equal(restores[0].sessionId,'session-integration-worker');
const prompts=receipts.filter(r=>r.event==='receiver'&&r.route==='/prompt');
const notificationPrompts=prompts.filter(r=>r.requestId.startsWith('dsh-supervisor-'));assert.equal(notificationPrompts.length,1);
assert.equal(notificationPrompts[0].phase,'prepare');
assert.equal(receipts.filter(r=>r.event==='board-standin-registration').length,1);
const checks=[];
for(const {pid} of phases){let absent=false;try{process.kill(pid,0);}catch(e){if(e.code==='ESRCH')absent=true;else throw e;}assert(absent,`child ${pid} still running`);checks.push({pid,absent});}
for(const r of receipts.filter(r=>r.event==='listen')){
 const u=new URL(r.origin);const refused=await new Promise(yes=>{const s=createConnection({host:u.hostname,port:Number(u.port)});s.once('connect',()=>{s.destroy();yes(false);});s.once('error',e=>yes(e.code==='ECONNREFUSED'));s.setTimeout(1000,()=>{s.destroy();yes(false);});});assert(refused,`listener remains ${r.origin}`);checks.push({origin:r.origin,connectionRefused:true});
}
await writeFile(join(root,'cleanup.json'),JSON.stringify(checks,null,2)+'\n');
results.push({name:'cross-process-receipt-and-cleanup-audit',status:'pass',evidence:{officialRestores:restores.length,notificationPromptRequests:notificationPrompts.length,boardRegistrations:1,allProcessesExited:true,allListenersClosed:true}});
await writeFile(join(root,'result.json'),JSON.stringify({status:'pass',level:'native-services-integration-not-full-host-e2e',phases,results},null,2)+'\n');
console.log(JSON.stringify({status:'pass',checks:results.length,root,phases}));
