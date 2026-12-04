import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,open,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const root=resolve(process.argv[2]);
assert(root.startsWith('/data/workspace/state/betterdsh-20261120/task-runtime/board-integration/'));
await mkdir(root,{recursive:false});await mkdir(join(root,'tmp'));
const log=await open(join(root,'raw.log'),'wx');
const args=['--import','./modules/supervisor/test-support/register.mjs','scripts/board-integration.mjs',root];
const env={...process.env,DSH_TEST_MODULE_ROOT:'/app/runtime/node_modules/.pnpm/node_modules',DSH_HOME:join(root,'home'),TMPDIR:join(root,'tmp')};
const child=spawn(process.execPath,args,{stdio:['ignore',log.fd,log.fd],env});
const deadline=setTimeout(()=>child.kill('SIGKILL'),35000);
const outcome=await new Promise((yes,no)=>{child.once('error',no);child.once('exit',(code,signal)=>yes({code,signal}));});
clearTimeout(deadline);await log.close();
let absent=false;try{process.kill(child.pid,0);}catch(e){if(e.code==='ESRCH')absent=true;else throw e;}
await writeFile(join(root,'process.json'),JSON.stringify({executable:process.execPath,args,cwd:process.cwd(),env:{DSH_HOME:env.DSH_HOME,TMPDIR:env.TMPDIR,DSH_TEST_MODULE_ROOT:env.DSH_TEST_MODULE_ROOT},pid:child.pid,...outcome,processAbsent:absent},null,2)+'\n');
assert.equal(outcome.code,0,`bounded board integration failed; inspect ${root}/raw.log`);assert(absent);
const result=JSON.parse(await readFile(join(root,'result.json')));assert.equal(result.status,'pass');
console.log(JSON.stringify({status:'pass',checks:result.checks.length,root,...outcome,processAbsent:absent}));
