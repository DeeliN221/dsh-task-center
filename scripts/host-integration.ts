// Native-services integration, NOT deployed Host/GUI E2E. Run via run-host-integration.mjs.
import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile,appendFile} from 'node:fs/promises';
import {writeFileSync,appendFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {Context} from '@deepseek-ai/cordis';
import Sessions from '@deepseek-ai/dsh-session';
import Agents from '@deepseek-ai/dsh-agent';
import Projections from '@deepseek-ai/dsh-session-projection';
import Query from '@deepseek-ai/dsh-session-query';
import Loop from '@deepseek-ai/dsh-agent-loop';
import Llm,{LlmAdapter,createUserMessage} from '@deepseek-ai/dsh-llm';
import Tools from '@deepseek-ai/dsh-tools';
import * as NativeExecutor from '@deepseek-ai/dsh-tool-executor-native';
import Prompt from '@deepseek-ai/dsh-system-prompt';
import Storage from '@deepseek-ai/dsh-storage';
import * as Json from '@deepseek-ai/dsh-storage-json';
import * as Domain from '@deepseek-ai/dsh-storage-domain';
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl';
import Workspace from '@deepseek-ai/dsh-workspace';
import {createSessionAdmission,restorationAuthorization} from '../modules/supervisor/session-admission.mjs';
import {createFollowUpQueue} from '../modules/supervisor/followups.mjs';
import {createNotificationOutbox} from '../modules/supervisor/notifications.mjs';

const base=resolve(process.argv[2]),phase=process.argv[3];
assert(base.startsWith('/data/workspace/state/betterdsh-20261120/task-runtime/'));
assert(['prepare','restart','verify'].includes(phase));
await mkdir(base,{recursive:true});
const cwd=join(base,'workspace');await mkdir(cwd,{recursive:true});
const nativeSession=import.meta.resolve('@deepseek-ai/dsh-api-session-controller');
const nativeWorkspace=import.meta.resolve('@deepseek-ai/dsh-api-workspace-controller');
const {WorkspaceCommands}=await import(new URL('./types/commands.js',nativeWorkspace));
const {SessionCommandController}=await import(new URL('./types/commands.js',nativeSession));
const {ApiSessionList}=await import(new URL('./types/list.js',nativeSession));
const {ArchivedSessionGate}=await import(new URL('./types/archived-session-gate.js',nativeSession));
const ctx=new Context(),fibers=[],handles=[],results=[],pending=[];
const save=(name,data)=>writeFile(join(base,name),JSON.stringify(data,null,2)+'\n');
const audit=(event,data={})=>appendFileSync(join(base,'receipts.jsonl'),JSON.stringify({phase,pid:process.pid,event,...data})+'\n');
const pass=(name,evidence)=>{results.push({name,status:'pass',evidence});console.log('PASS',name);};
const mount=async(plugin,config)=>{const f=ctx.plugin(plugin,config);fibers.push(f);await f.await();assert.equal(f.state,2,`pending ${plugin.name}`);return f;};
class DeterministicProvider extends LlmAdapter {
 async listModels(){return [{id:'deterministic',name:'Deterministic integration provider'}];}
 async *stream(){
  audit('provider-call');
  yield {type:'block-start',index:0,blockType:'text'};
  yield {type:'text-delta',index:0,text:'synthetic native execution complete'};
  yield {type:'block-end',index:0,block:{type:'text',text:'synthetic native execution complete'}};
  yield {type:'finish',reason:{kind:'stop'}};
 }
}
const ids={worker:'session-integration-worker',owner:'session-integration-owner',other:'session-integration-unrelated'};
let server,admission,queue,outbox,task;
let board=phase==='prepare'?{id:'synthetic-board-task',title:'Synthetic integration task',permission:'read-only',executions:[{id:'baseline',sessionId:ids.worker,startedAt:1,endedAt:2,result:'succeeded'}]}:JSON.parse(await readFile(join(base,'board-standin.json')));
const persistBoard=()=>writeFileSync(join(base,'board-standin.json'),JSON.stringify(board,null,2)+'\n');
const options={provider:'local-integration',model:'deterministic'};
const create=async id=>{const h=await ctx.agents.create({sessionId:id,meta:{cwd},agentOptions:options});handles.push(h);return h.agent;};
const resume=async id=>{const h=await ctx.agents.resume({resumeSessionId:id,agentOptions:options});handles.push(h);return h.agent;};
const drain=async agent=>{await agent.whenIdle();await ctx.sessions.flush(agent.session);};
const readEvents=async id=>(await ctx.sessionQuery.readSession(id)).events;
const userCount=(events,marker)=>events.filter(e=>e.type==='user/message' && e.data.content?.some(p=>p.type==='text'&&p.text.includes(marker))).length;
try {
 await mount(Storage);await mount(Json,{root:join(base,'storages')});await mount(Domain,{backend:'json'});
 await mount(Sessions);await mount(Jsonl,{root:join(base,'sessions'),compression:'none'});
 await mount(Projections);await mount(Query,{readWindowMax:50,persistedReadConcurrency:1,preparedSessionCacheSize:1});
 await mount(Agents);await mount(Llm);await mount(Prompt,{includeHarnessIdentity:false,includeRuntimeContext:false,personaPrefix:'',personaSuffix:''});await mount(Tools);await mount(NativeExecutor);
 await mount(Workspace);await mount(Loop,{agents:[],maxParallelToolCalls:1});await mount(ArchivedSessionGate);
 ctx.llm.registerAdapter(['local-integration'],new DeterministicProvider());
 // Explicit substitutes at non-target seams: text-only attachments, activation resolver,
 // synchronous board registration, and loopback JSON transport (not Typert authentication).
 ctx.provide('attachments',{imageLimits:{maxImageBytes:1,maxImagesPerMessage:1,maxMessageImageBytes:1,maxImagePixels:1,maxImageDimension:1,mediaTypes:[]},admitPromptContent:async content=>{assert(content.every(p=>p.type==='text'));return content;}});
 ctx.provide('fileUploads',{resolve(){throw Error('upload not supported');},bindPrompt:()=>({commit(){},[Symbol.dispose](){}})});
 ctx.provide('taskBoard',{snapshot:()=>({tasks:[board],sessionDefaultPermission:'read-only'})});
 const commands=new SessionCommandController(ctx,{resolveAgent:async id=>{const agent=ctx.agents.get(id);assert(agent,'no cold activation by test transport');return {agent};}},cwd);
 const workspaceCommands=new WorkspaceCommands(ctx);
 const list=new ApiSessionList(ctx,50);await list.initialize();
 let loseResponse=phase==='prepare';let failPush=phase==='prepare';
 server=createServer(async(req,res)=>{
  try{
   let data='';for await(const part of req)data+=part;
   const input=JSON.parse(data||'{}');audit('receiver', {route:req.url,requestId:input.requestId,sessionId:input.sessionId});
   if(req.url==='/push'){
    const status=failPush?503:200;failPush=false;
    audit('push-receipt',{id:input.id,status});res.writeHead(status);res.end(JSON.stringify({accepted:status===200}));return;
   }
   assert.equal(req.url,'/prompt');
   const result=await commands.prompt(input,{kind:'user',rpcId:input.requestId});
   const agent=ctx.agents.get(input.sessionId);await drain(agent);
   audit('native-prompt-flushed',{requestId:input.requestId,sessionId:input.sessionId});
   if(loseResponse && input.requestId.startsWith('dsh-supervisor-')){loseResponse=false;audit('response-dropped-after-durability',{requestId:input.requestId});res.destroy();return;}
   res.end(JSON.stringify(result));
  }catch(error){res.writeHead(500);res.end(JSON.stringify({error:String(error)}));}
 });
 await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});
 const origin=`http://127.0.0.1:${server.address().port}`;audit('listen',{origin});
 const post=async(route,body)=>{const r=await fetch(origin+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error(`receiver HTTP ${r.status}`);return r.json();};
 ctx.provide('typertGateway',{invoke:async call=>{assert.equal(call.namespace,'workspace');assert.equal(call.method,'unarchiveSession');audit('official-unarchive',{sessionId:call.args.request.sessionId});return workspaceCommands.unarchiveSession(call.args.request);}});
 const invoke=async(method,request)=>method==='list'?{items:await list.list()}:post('/prompt',request);
 admission=createSessionAdmission({ctx,invoke,peer:{principal:{kind:'owner'}},timeoutMs:5000});
 const notifyTasks=[{id:'synthetic-notification-task',title:'Synthetic notification',executions:[{id:'notification-execution',sessionId:ids.worker,initiatedBy:ids.owner,startedAt:Date.now()}]}];
 if(phase!=='prepare')notifyTasks.splice(0,1,...JSON.parse(await readFile(join(base,'notification-tasks.json'))));
 outbox=await createNotificationOutbox({statePath:join(base,'notifications.json'),listTasks:()=>notifyTasks,
  deliverChat:admission.deliverChat,verifyChat:admission.verifyChat,
  deliverPush:r=>post('/push',{id:r.id}),retryBaseMs:0,deliveryTimeoutMs:7000});
 queue=await createFollowUpQueue({statePath:join(base,'followups.json'),getTask:()=>board,inspect:admission.inspect,guard:admission.guard,restore:admission.restore,observeExecution:admission.observeExecution,
  rework(id,instructions,initiatedBy){assert.equal(id,board.id);const execution={id:`registered-${board.executions.length}`,sessionId:ids.worker,startedAt:Date.now(),initiatedBy,rework:{instructions}};board.executions.push(execution);persistBoard();audit('board-standin-registration',{executionId:execution.id});pending.push(post('/prompt',{sessionId:ids.worker,requestId:execution.id,mode:'queue',content:[{type:'text',text:instructions}]}));}});
 const request={id:'explicit-restore-request',taskId:board.id,text:'continue synthetic original',initiatedBy:ids.owner,restoreSessionId:ids.worker,source:'explicit-user-continuation'};
 if(phase==='prepare'){
  const worker=await create(ids.worker),owner=await create(ids.owner);await create(ids.other);
  await post('/prompt',{sessionId:ids.other,requestId:'materialize-unrelated',mode:'queue',content:[{type:'text',text:'materialize unrelated synthetic control'}]});
  const otherEventCount=(await readEvents(ids.other)).length;
  const ws=await ctx.workspaceRegistry.create(cwd,'isolated host integration');for(const id of Object.values(ids))await ws.attachSession(id);
  await workspaceCommands.archiveSession({sessionId:ids.worker});await workspaceCommands.archiveSession({sessionId:ids.other});
  // Prove the actual native gate blocks an admitted late message before model execution.
  await post('/prompt',{sessionId:ids.worker,requestId:'late-automatic-message',mode:'queue',content:[{type:'text',text:'synthetic late message'}]});
  let events=await readEvents(ids.worker);assert.equal(events.filter(e=>e.type==='step/start').length,0);assert.equal(events.findLast(e=>e.type==='turn/end').data.reason.kind,'blocked');
  pass('native-archive-gate-blocks-real-loop',{steps:0,turnEnd:'blocked'});
  const rpcId=randomUUID();await post('/prompt',{sessionId:ids.owner,requestId:rpcId,mode:'queue',content:[{type:'text',text:'Explicitly continue and restore the original synthetic task.'}]});
  const auth=restorationAuthorization({agent:owner},true);
  await queue.enqueue({...request,restoreSessionId:ids.worker,source:'explicit-user-continuation',authorization:auth});await queue.tick();await Promise.all(pending.splice(0));await queue.tick();
  assert(!ctx.workspaceRegistry.archivedSessionIds.includes(ids.worker));assert(ctx.workspaceRegistry.archivedSessionIds.includes(ids.other));
  const row=queue.snapshot().records.find(r=>r.id===request.id);assert.equal(row.execution.started,true);assert.equal(row.status,'dispatched');
  pass('explicit-original-restore-and-real-step',{row,authorization:auth,archives:ctx.workspaceRegistry.archivedSessionIds});
  board.executions.at(-1).endedAt=Date.now();board.executions.at(-1).result='succeeded';persistBoard();await queue.tick();
  const count=board.executions.length;await queue.enqueue(request);await queue.tick();assert.equal(board.executions.length,count);
  pass('same-process-request-idempotence',{registrations:count-1});
  for(const [rpc,text] of [['scheduled-test-source','[scheduled message] continue'],['task-board-auto-report','[任务自动回报] continue']]){
   await post('/prompt',{sessionId:ids.owner,requestId:rpc,mode:'queue',content:[{type:'text',text}]});assert.throws(()=>restorationAuthorization({agent:owner},true),/automatic or unknown/);
  }
  assert(ctx.workspaceRegistry.archivedSessionIds.includes(ids.other));pass('scheduled-and-notification-source-rejected',{nativeUserEvents:true});
  await assert.rejects(admission.deliverChat({id:'archived-report',supervisorSessionId:ids.other,message:'ordinary report'}),e=>e.deliveryStatus==='archived');
  assert.equal((await readEvents(ids.other)).length,otherEventCount);pass('ordinary-notification-does-not-restore',{sessionId:ids.other});
  await outbox.tick();notifyTasks[0].executions[0].endedAt=Date.now()+1;notifyTasks[0].executions[0].result='succeeded';await save('notification-tasks.json',notifyTasks);await outbox.tick();
  const notice=outbox.snapshot().records[0];assert.equal(notice.chat.status,'uncertain');assert.equal(notice.push.status,'retry');
  assert.equal(userCount(await readEvents(ids.owner),notice.id),1);pass('accepted-response-lost-durable-chat',{notice});
  // A pending native inbox item survives abrupt process exit, unlike orderly disposal.
  worker.inbox.append('next-turn',createUserMessage({content:[{type:'text',text:'native-pending-before-crash'}],source:{kind:'user',rpcId:'pending-before-crash'}}));
  await ctx.sessions.flush(worker.session);
  await save('prepare-results.json',{phase,pid:process.pid,results,queued:worker.inbox.nextTurn});
  await queue.close();await outbox.close();persistBoard();audit('intentional-process-exit',{exitCode:73});
  server.closeAllConnections();await new Promise(yes=>server.close(yes));
  process.exit(73); // intentionally skip AgentHandle disposal which would cancel pending inbox.
 } else {
  // Read official cold history BEFORE resuming any Agent. Reconciliation must not activate.
  assert.equal(ctx.agents.get(ids.owner),undefined);
  await outbox.tick();const notice=outbox.snapshot().records[0];assert.equal(notice.chat.status,'sent');assert.equal(notice.push.status,'sent');
  assert.equal(ctx.agents.get(ids.owner),undefined);assert.equal(userCount(await readEvents(ids.owner),notice.id),1);
  pass('cold-receipt-reconciles-without-prompt-or-activation',{notice,ownerAttached:false});
  const before=board.executions.length;await queue.enqueue(request);await queue.tick();assert.equal(board.executions.length,before);
  pass('process-restart-followup-idempotence',{registrations:before-1});
  assert(!ctx.workspaceRegistry.archivedSessionIds.includes(ids.worker));assert(ctx.workspaceRegistry.archivedSessionIds.includes(ids.other));
  pass('native-workspace-state-survives-restart',{archives:ctx.workspaceRegistry.archivedSessionIds});
  if(phase==='restart'){
   const cold=await ctx.sessionQuery.observeSession(ids.worker);
   try {await save('cold-before-resume.json',{source:cold.source,header:cold.header,events:cold.events});assert(cold.events.some(e=>e.type==='agent/inbox/spliced'&&e.data.inserted?.some(m=>m.source?.rpcId==='pending-before-crash')));}finally{cold[Symbol.dispose]();}
   const worker=await resume(ids.worker);
   assert.equal(worker.inbox.nextTurn.filter(m=>m.source?.rpcId==='pending-before-crash').length,1);
   await post('/prompt',{sessionId:ids.worker,requestId:'explicit-wake-after-restart',mode:'queue',content:[{type:'text',text:'explicitly wake restored synthetic driver'}]});await drain(worker);
   const events=await readEvents(ids.worker);assert.equal(userCount(events,'native-pending-before-crash'),1);
   pass('native-pending-reloaded-and-consumed-after-explicit-wake',{workerCumulativeSteps:events.filter(e=>e.type==='step/start').length});
   // Opposite partial outcome: archived chat is held while isolated push succeeds.
   const extra={id:'archived-channel-task',title:'Isolated partial outcome',executions:[{id:'archived-channel-execution',sessionId:ids.worker,initiatedBy:ids.other,startedAt:Date.now()}]};
   notifyTasks.push(extra);await outbox.tick();Object.assign(extra.executions[0],{endedAt:Date.now()+1,result:'succeeded'});await outbox.tick();
   const partial=outbox.snapshot().records.find(r=>r.taskId===extra.id);assert.equal(partial.chat.status,'archived');assert.equal(partial.push.status,'sent');pass('chat-and-push-independent-receipts',{partial});
   await save('notification-tasks.json',notifyTasks);
  }else{
   const events=await readEvents(ids.worker);assert.equal(userCount(events,'native-pending-before-crash'),1);assert.equal(userCount(events,'[dsh-supervisor-follow-up:explicit-restore-request]'),1);
   pass('second-restart-no-duplicate-marker-messages',{followupMessages:1,pendingMessages:1});
  }
  for(const id of Object.values(ids))await save(`${phase}-${id}-events.json`,await readEvents(id));
  await save(`${phase}-results.json`,{phase,pid:process.pid,results});
 }
} catch(error){console.error(error);await save(`${phase}-failure.json`,{error:String(error),stack:error.stack,results});process.exitCode=1;}
finally{
 await queue?.close();await outbox?.close();admission?.close();
 if(server?.listening){server.closeAllConnections();await new Promise(yes=>server.close(yes));}
 for(const h of handles.reverse())await h.dispose();
 for(const f of fibers.reverse())await f.dispose();await ctx.fiber.dispose();
 audit('clean-disposal');
}
