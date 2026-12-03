// Bounded vendored-board/native-loop integration. No production Host/API access.
import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile,open} from 'node:fs/promises';
import {appendFileSync,readFileSync} from 'node:fs';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {Context} from '@deepseek-ai/cordis';
import Sessions from '@deepseek-ai/dsh-session';
import Agents from '@deepseek-ai/dsh-agent';
import Projections from '@deepseek-ai/dsh-session-projection';
import Query from '@deepseek-ai/dsh-session-query';
import Loop from '@deepseek-ai/dsh-agent-loop';
import Llm,{LlmAdapter} from '@deepseek-ai/dsh-llm';
import Tools from '@deepseek-ai/dsh-tools';
import * as NativeExecutor from '@deepseek-ai/dsh-tool-executor-native';
import Prompt from '@deepseek-ai/dsh-system-prompt';
import Title from '@deepseek-ai/dsh-session-title';
import Storage from '@deepseek-ai/dsh-storage';
import * as Json from '@deepseek-ai/dsh-storage-json';
import * as Domain from '@deepseek-ai/dsh-storage-domain';
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl';
import Workspace from '@deepseek-ai/dsh-workspace';
import * as Board from '../vendor/task-board/lib/index.js';
import {createSessionAdmission} from '../modules/supervisor/session-admission.mjs';
import {createFollowUpQueue} from '../modules/supervisor/followups.mjs';

const base=resolve(process.argv[2]);
assert(base.startsWith('/data/workspace/state/betterdsh-20261120/task-runtime/board-integration/'));
assert.equal(process.env.DSH_HOME,join(base,'home'));
assert.equal(process.env.TMPDIR,join(base,'tmp'));
await mkdir(base,{recursive:true});
const lock=await open(join(base,'exclusive.lock'),'wx');await lock.writeFile(String(process.pid));await lock.close();
const cwd=join(base,'workspace');await mkdir(cwd,{recursive:true});
const ledgerPath=join(base,'home/task-board/ledger-v2.json');
const entry=import.meta.resolve('@deepseek-ai/dsh-api-session-controller');
const load=file=>import(new URL('./types/'+file,entry));
const {SessionCommandController}=await load('commands.js');
const {ApiSessionList}=await load('list.js');
const {ArchivedSessionGate}=await load('archived-session-gate.js');
const {HistoryController}=await load('history/controller.js');
const {WebController}=await load('web/controller.js');
const ctx=new Context(),fibers=[],handles=[],timers=new Set(),routes=new Set(),receipts=[],checks=[];
const save=(file,value)=>writeFile(join(base,file),JSON.stringify(value,null,2)+'\n');
function audit(event,data={}){const r={time:Date.now(),pid:process.pid,event,...data};receipts.push(r);appendFileSync(join(base,'receipts.jsonl'),JSON.stringify(r)+'\n');}
const pass=(name,evidence)=>{checks.push({name,status:'pass',evidence});console.log('PASS',name);};
const mount=async(plugin,config)=>{const f=ctx.plugin(plugin,config);fibers.push(f);await f.await();assert.equal(f.state,2,`inactive ${plugin.name}`);return f;};
class Deterministic extends LlmAdapter {
 async *stream(){audit('native-provider-call');yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text:'Synthetic board execution completed.'};yield {type:'block-end',index:0,block:{type:'text',text:'Synthetic board execution completed.'}};yield {type:'finish',reason:{kind:'stop'}};}
}
const model={provider:'local-board-integration',model:'deterministic'};
const createAgent=async id=>{const h=await ctx.agents.create({sessionId:id,meta:{cwd},agentOptions:model});handles.push(h);audit('native-agent-created',{sessionId:h.agent.id});return h;};
let queue,admission,boardFiber,capabilities,unsubscribe,releaseExtension;
const settled=[];
function settledOnce(taskId,afterCount){
 let off,timer;
 const promise=new Promise((yes,no)=>{
  const check=()=>{const task=ctx.taskBoard.snapshot().tasks.find(t=>t.id===taskId);if(task?.executions.length>afterCount && task.executions.at(-1).endedAt!==undefined){clearTimeout(timer);off?.();yes(task);}};
  off=ctx.taskBoard.subscribe(check);timer=setTimeout(()=>{off?.();no(Error('bounded settlement wait expired'));},12000);check();
 });
 return {promise,cancel(){clearTimeout(timer);off?.();}};
}
let wait;
try {
 await mount(Storage);await mount(Json,{root:join(base,'storages')});await mount(Domain,{backend:'json'});
 await mount(Sessions);await mount(Jsonl,{root:join(base,'sessions'),compression:'none'});
 await mount(Projections);await mount(Query,{readWindowMax:50,persistedReadConcurrency:1,preparedSessionCacheSize:1});
 await mount(Agents);await mount(Llm);await mount(Prompt,{includeHarnessIdentity:false,includeRuntimeContext:false,personaPrefix:'',personaSuffix:''});
 await mount(Tools);await mount(NativeExecutor);await mount(Workspace);await mount(Loop,{agents:[],maxParallelToolCalls:1});await mount(ArchivedSessionGate);
 await mount(Title,{fallbackMaxWords:10,fallbackMaxBytes:100,maxTitleBytes:200});
 ctx.llm.registerAdapter([model.provider],new Deterministic());
 // Non-target seams only: text attachments and deterministic activation selection.
 ctx.provide('attachments',{imageLimits:{maxImageBytes:1,maxImagesPerMessage:1,maxMessageImageBytes:1,maxImagePixels:1,maxImageDimension:1,mediaTypes:[]},admitPromptContent:async c=>{assert(c.every(x=>x.type==='text'));return c;}});
 ctx.provide('fileUploads',{resolve(){throw Error('no uploads');},bindPrompt:()=>({commit(){},[Symbol.dispose](){}})});
 const commands=new SessionCommandController(ctx,{
  createSession:async input=>{assert.equal(input.cwd,cwd);assert.equal(input.agentPreset,undefined);return createAgent('session-board-'+randomUUID());},
  resolveAgent:async id=>{const agent=ctx.agents.get(id);assert(agent,'activation outside isolated roster refused');return {agent};}
 },cwd);
 const list=new ApiSessionList(ctx,50);await list.initialize();
 const history=new HistoryController(ctx),web=new WebController(ctx,history,()=>{throw Error('no promotion');});
 const signal=AbortSignal.timeout(30000);
 // A local allowlisted gateway, not running-Host/Typert transport or authentication.
 const gateway={
  async invoke(call){
   const {namespace,method,args={}}=call;assert.equal(namespace,'session');const request=args.request??{};
   audit('gateway-invoke',{namespace,method,request});
   switch(method){
    case 'list':return {items:await list.list()};
    case 'modelCatalog':return {default:model,providers:[]};
    case 'create':return commands.create(request);
    case 'rename':return commands.rename(request);
    case 'prompt':return commands.prompt(request,{kind:'user',rpcId:request.requestId});
    case 'page':{const result=await history.events(request,signal);audit('native-history-page',{sessionId:request.address.sessionId,records:result.records});return result;}
    case 'projections':return history.projections(request,signal);
    default:throw Error(`unimplemented isolated gateway method ${method}`);
   }
  },
  async *stream(call){
   assert.equal(call.namespace,'session');assert.equal(call.method,'follow');assert.notEqual(call.args.request.activate,true);
   audit('gateway-stream',{method:call.method,request:call.args.request});
   for await(const frame of web.follow(call.args.request,signal)){audit('native-follow-frame',{frame});yield frame;}
  }
 };
 ctx.provide('typertGateway',gateway);
 ctx.provide('commands',{execute:async()=>{throw Error('test card must not request permission/goal commands');}});
 ctx.provide('webServer',{register(route){assert(!routes.has(route.path));routes.add(route.path);return ()=>routes.delete(route.path);}});
 ctx.provide('timer',{
  interval(fn,ms){const t=setInterval(fn,ms);timers.add(t);return ()=>{clearInterval(t);timers.delete(t);};},
  timeout(fn,ms){const t=setTimeout(()=>{timers.delete(t);fn();},ms);timers.add(t);return ()=>{clearTimeout(t);timers.delete(t);};}
 });
 const ws=await ctx.workspaceRegistry.create(cwd,'exclusive synthetic board integration');
 const ownerId='session-board-synthetic-initiator';
 boardFiber=await mount(Board,{enabled:true,announceToAgent:false,preventIdleSleep:false,sessionPollSeconds:1,goalVerification:false,goalRunEnabled:false,sessionDefaultPermission:'read-only'});
 releaseExtension=ctx.taskBoard.registerExtension({apiVersion:1,id:'board-integration-probe',start(cap){capabilities=cap;unsubscribe=cap.events.onExecutionSettled(e=>{settled.push(e);audit('real-board-settled',e);});},stop(){unsubscribe?.();}});
 assert(capabilities);assert.equal(ctx.taskBoard.snapshot().tasks.length,0);
 const created=ctx.taskBoard.apply('synthetic-create',{kind:'create',id:'synthetic-board-card',input:{title:'Synthetic board lifecycle integration',description:'Isolated real board runner integration.',prompt:'Complete this deterministic synthetic baseline.',workspaceId:ws.id}},ownerId);
 const taskId=created.tasks[0].id;
 assert.equal(created.tasks[0].executions.length,0);
 wait=settledOnce(taskId,0);ctx.taskBoard.apply('synthetic-baseline-run',{kind:'run',taskId},ownerId);
 const baseline=await wait.promise;wait.cancel();
 assert.equal(baseline.executions.length,1);assert.equal(baseline.executions[0].result,'succeeded');
 const sessionId=baseline.executions[0].sessionId;assert(sessionId?.startsWith('session-board-'));
 const agent=ctx.agents.get(sessionId);await agent.whenIdle();await ctx.sessions.flush(agent.session);
 await save('baseline-board.json',ctx.taskBoard.snapshot());
 pass('baseline-settled-by-real-board-runner',{taskId,sessionId,execution:baseline.executions[0]});
 admission=createSessionAdmission({ctx,invoke:(method,request)=>gateway.invoke({namespace:'session',method,args:{request}}),timeoutMs:5000});
 queue=await createFollowUpQueue({statePath:join(base,'followups.json'),getTask:id=>capabilities.tasks.get(id),inspect:admission.inspect,guard:admission.guard,restore:admission.restore,observeExecution:admission.observeExecution,
  rework(id,instructions,initiatedBy){
   capabilities.tasks.rework(id,instructions,initiatedBy);
   const live=capabilities.tasks.get(id),disk=JSON.parse(readFileSync(ledgerPath,'utf8'));
   audit('real-rework-returned',{execution:live.executions.at(-1)});
   assert.equal(live.executions.length,2);assert.equal(live.executions.at(-1).endedAt,undefined);
   assert(JSON.stringify(disk).includes(live.executions.at(-1).id));
  }});
 const request={id:'board-integration-followup',taskId,text:'Continue this exact synthetic original session.',initiatedBy:ownerId};
 const enqueue=await queue.enqueue(request);assert.equal(enqueue.sessionId,sessionId);
 wait=settledOnce(taskId,1);await queue.tick();
 const registered=ctx.taskBoard.snapshot();await save('registered-board.json',registered);
 assert.equal(registered.tasks[0].executions.length,2);
 const completed=await wait.promise;wait.cancel();await agent.whenIdle();await ctx.sessions.flush(agent.session);await queue.tick();
 assert.equal(completed.executions.length,2);assert.equal(completed.executions[1].sessionId,sessionId);
 assert.equal(completed.executions[1].result,'succeeded');assert.equal(settled.length,2);
 assert.equal(completed.executions[1].initiatedBy,ownerId);
 const events=(await ctx.sessionQuery.readSession(sessionId)).events;
 const marker='[dsh-supervisor-follow-up:board-integration-followup]';
 const messages=events.filter(e=>e.type==='user/message'&&e.data.content.some(p=>p.type==='text'&&p.text.includes(marker)));
 assert.equal(messages.length,1);const message=messages[0];
 const inserted=events.find(e=>e.type==='agent/inbox/spliced'&&e.data.inserted?.some(m=>m.id===message.data.id));assert(inserted);
 const turn=events.find(e=>e.type==='turn/start'&&e.seq>inserted.seq);assert(turn);
 const nextStep=events.find(e=>e.type==='step/start'&&e.data.turn===turn.data.turn);assert(nextStep);
 assert(nextStep.seq>inserted.seq&&nextStep.seq<message.seq);
 const nextEnd=events.find(e=>e.type==='turn/end'&&e.data.turn===turn.data.turn);assert.equal(nextEnd.data.reason.kind,'completed');
 assert.equal(events.filter(e=>e.type==='step/start').length,2);
 assert(queue.snapshot().records[0].execution.started);
 pass('followup-real-registration-to-original-native-step-and-settlement',{sessionId,execution:completed.executions[1],messageSeq:message.seq,stepSeq:nextStep.seq,endSeq:nextEnd.seq});
 const before={executions:completed.executions.length,events:events.length,prompts:receipts.filter(r=>r.event==='gateway-invoke'&&r.method==='prompt').length,providers:receipts.filter(r=>r.event==='native-provider-call').length};
 await queue.enqueue(request);await queue.tick();
 // Reopen the candidate queue from disk; do not restart/rerun the accepted native suite.
 await queue.close();queue=await createFollowUpQueue({statePath:join(base,'followups.json'),getTask:id=>capabilities.tasks.get(id),inspect:admission.inspect,guard:admission.guard,observeExecution:admission.observeExecution,rework:capabilities.tasks.rework});
 await queue.enqueue(request);await queue.tick();
 const after={executions:capabilities.tasks.get(taskId).executions.length,events:(await ctx.sessionQuery.readSession(sessionId)).events.length,prompts:receipts.filter(r=>r.event==='gateway-invoke'&&r.method==='prompt').length,providers:receipts.filter(r=>r.event==='native-provider-call').length};
 assert.deepEqual(after,before);assert.equal(receipts.filter(r=>r.event==='gateway-invoke'&&r.method==='create').length,1);
 pass('same-request-replay-and-queue-reopen-no-extra-execution',{before,after,sessionCreates:1});
 await save('final-board.json',ctx.taskBoard.snapshot());await save('native-events.json',events);await save('settled-events.json',settled);
 await save('result.json',{status:'pass',level:'actual-vendored-board-ledger-runner-plus-native-services',pid:process.pid,checks,manualOutcomeWrites:false,fullHostE2E:false});
 const sources=[];
 for(const name of ['cordis','dsh-session','dsh-agent','dsh-session-projection','dsh-session-query','dsh-agent-loop','dsh-llm','dsh-tools','dsh-tool-executor-native','dsh-system-prompt','dsh-session-title','dsh-storage','dsh-storage-json','dsh-storage-domain','dsh-session-persistence-jsonl','dsh-workspace','dsh-api-session-controller']){
  const path=fileURLToPath(import.meta.resolve('@deepseek-ai/'+name)),pkg=JSON.parse(await readFile(join(dirname(path),'../package.json'),'utf8'));sources.push({path,version:pkg.version,sha256:createHash('sha256').update(await readFile(path)).digest('hex')});
 }
 for(const file of ['commands.js','list.js','archived-session-gate.js','history/controller.js','web/controller.js']){const path=fileURLToPath(new URL('./types/'+file,entry));sources.push({path,sha256:createHash('sha256').update(await readFile(path)).digest('hex')});}
 for(const file of ['vendor/task-board/lib/index.js','vendor/task-board/package.json','modules/supervisor/followups.mjs','modules/supervisor/session-admission.mjs','scripts/board-integration.mjs']){const path=resolve(file);sources.push({path,sha256:createHash('sha256').update(await readFile(path)).digest('hex')});}
 await save('sources.json',{node:process.version,sources});
}catch(error){await save('failure.json',{error:String(error),stack:error.stack,checks,board:ctx.get('taskBoard')?.snapshot()});console.error(error);process.exitCode=1;}
finally{
 wait?.cancel();await queue?.close();admission?.close();releaseExtension?.();
 if(boardFiber)await boardFiber.dispose();
 for(const h of handles.reverse())await h.dispose();
 for(const f of fibers.reverse())if(f!==boardFiber)await f.dispose();await ctx.fiber.dispose();
 await save('cleanup.json',{activeTimers:timers.size,registeredRoutes:routes.size,createdAgents:handles.length,disposedAgents:handles.length,networkListenersStarted:0});
 assert.equal(timers.size,0);assert.equal(routes.size,0);audit('clean-disposal');
}
