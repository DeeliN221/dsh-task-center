// Test-only plugin for a real DSH Host; never included in its production patch.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {join,resolve} from 'node:path';
import {writeFile,readFile,mkdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
export const name='task-center-installed-host-fixture';
export const inject=['taskBoard','typertGateway','workspaceRegistry','llm','agents','sessions','sessionQuery','tools','webServer','connection'];
const root=resolve(process.env.TASK_RUNTIME_FIXTURE_ROOT??'');
assert(root.startsWith('/data/workspace/state/betterdsh-20261120/task-runtime/dependency-repair/'));
const req=createRequire('/app/runtime/node_modules/.pnpm/node_modules/fixture.cjs');
const {LlmAdapter}=await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-llm')));
export function apply(ctx){
 const controller=new AbortController();const peer={id:'dependency-fixture-'+randomUUID(),ctx,principal:{kind:'owner'},signal:controller.signal,interactions:'none',dispose:async()=>controller.abort()};
 const calls=[],checks=[],settlements=[];let ran=false;
 const save=(name,data)=>writeFile(join(root,'evidence',name),JSON.stringify(data,null,2)+'\n');
 const invoke=async(namespace,method,request)=>{calls.push({namespace,method,request,time:Date.now()});return ctx.typertGateway.invoke({namespace,method,args:method==='list'?{_request:request}:{request},peer});};
 class Local extends LlmAdapter{
  providerInfo(){return {id:'dependency-fixture',name:'Local dependency fixture'};}
  async listModels(){return [{provider:'dependency-fixture',id:'deterministic',name:'Local fixture',inputModalities:['text']}];}
  async resolveModel(provider,model){assert.equal(provider,'dependency-fixture');assert.equal(model,'deterministic');return {provider,id:model,name:'Local fixture',inputModalities:['text'],context:{contextWindow:1000000},defaultMaxTokens:1000};}
  async *stream(){calls.push({provider:'local',time:Date.now()});yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text:'SYNTHETIC_INSTALLED_HOST_COMPLETE'};yield {type:'block-end',index:0,block:{type:'text',text:'SYNTHETIC_INSTALLED_HOST_COMPLETE'}};yield {type:'finish',reason:{kind:'stop'}};}
 }
 ctx.effect(()=>ctx.llm.registerAdapter(['dependency-fixture'],new Local()));
 ctx.effect(()=>ctx.taskBoard.registerExtension({id:'dependency-fixture-observer',apiVersion:1,start(cap){return cap.events.onExecutionSettled(e=>settlements.push(e));}}));
 ctx.effect(()=>()=>controller.abort());
 const tool=async(name,args,ownerId,callId='fixture-'+randomUUID())=>{const definition=ctx.tools.get(name);assert(definition,`tool missing: ${name}`);return definition.execute(args,{agent:ctx.agents.get(ownerId),callId,directUserAction:true});};
 async function settle(taskId,n){const immediate=ctx.taskBoard.snapshot().tasks.find(t=>t.id===taskId);if(immediate?.executions.length===n&&immediate.executions.at(-1).endedAt)return immediate;
  return new Promise((yes,no)=>{const timer=setTimeout(()=>{off();no(Error('real board settlement timeout'));},15000);const off=ctx.taskBoard.subscribe(()=>{const task=ctx.taskBoard.snapshot().tasks.find(t=>t.id===taskId);if(task?.executions.length===n&&task.executions.at(-1).endedAt){clearTimeout(timer);off();yes(task);}});});
 }
 async function run(){
  assert(!ran,'single run only');ran=true;
  try{
   const cwd=join(root,'workspace');await mkdir(cwd,{recursive:true});const ws=await ctx.workspaceRegistry.create(cwd,'dependency fixture');
   const owner=await invoke('session','create',{workspaceId:ws.id});const ownerId=owner.sessionId;
   await invoke('session','selectModel',{sessionId:ownerId,provider:'dependency-fixture',model:'deterministic'});
   await invoke('session','prompt',{sessionId:ownerId,requestId:'materialize-fixture-owner',content:[{type:'text',text:'SYNTHETIC_OWNER'}],mode:'queue'});
   await ctx.agents.get(ownerId).whenIdle();await ctx.sessions.flush(ctx.agents.get(ownerId).session);
   await invoke('workspace','archiveSession',{sessionId:ownerId});
   const roster=await invoke('session','list',{});assert(Array.isArray(roster.items));assert(roster.items.some(r=>r.sessionId===ownerId));checks.push('real-gateway-list-descriptor');
   const taskId='dependency-card-'+randomUUID();
   ctx.taskBoard.apply('create-'+taskId,{kind:'create',id:taskId,input:{title:'Installed candidate synthetic task',description:'Isolated lifecycle only',prompt:'Complete synthetic fixture',workspaceId:ws.id,model:'dependency-fixture/deterministic'}},ownerId);
   ctx.taskBoard.apply('run-'+taskId,{kind:'run',taskId},ownerId);
   const baseline=await settle(taskId,1);assert.equal(baseline.executions[0].result,'succeeded');const sessionId=baseline.executions[0].sessionId;
   checks.push('installed-plugin-real-board-baseline');
   await invoke('workspace','archiveSession',{sessionId});
   const denied=await tool('supervisor_follow_up',{taskId,text:'Do not restore without authorization'},ownerId,'denied-request');
   await save('denied.json',denied);assert(JSON.stringify(denied).includes('archived'));assert(ctx.workspaceRegistry.archivedSessionIds.includes(sessionId));assert.equal(ctx.taskBoard.snapshot().tasks.find(t=>t.id===taskId).executions.length,1);checks.push('archived-preflight-no-auto-restore');
   const args={taskId,text:'Explicit synthetic original-session continuation',restoreSessionId:sessionId,explicitUserContinuation:true};
   const admitted=await tool('supervisor_follow_up',args,ownerId,'restored-request');await save('admitted.json',admitted);
   // The first distinct request is held (not discarded) while archived. After
   // the separately authorized restore, both accepted requests run once.
   const final=await settle(taskId,3);assert(final.executions.slice(1).every(e=>e.result==='succeeded'&&e.sessionId===sessionId));assert(!ctx.workspaceRegistry.archivedSessionIds.includes(sessionId));checks.push('official-exact-session-restore-and-real-step');
   const replay=await tool('supervisor_follow_up',args,ownerId,'restored-request');assert.equal(ctx.taskBoard.snapshot().tasks.find(t=>t.id===taskId).executions.length,3);checks.push('request-replay-no-extra-execution');
   const state=await tool('supervisor_status',{},ownerId);await save('supervisor-state.json',state);
   assert(ctx.workspaceRegistry.archivedSessionIds.includes(ownerId));checks.push('completion-does-not-unarchive-owner');
   const worker=ctx.agents.get(sessionId);await worker.whenIdle();await ctx.sessions.flush(worker.session);const persisted=await ctx.sessionQuery.readSession(sessionId);assert.equal(persisted.events.filter(e=>e.type==='step/start').length,3);
   await save('native-events.json',persisted.events);await save('board.json',ctx.taskBoard.snapshot());await save('settlements.json',settlements);await save('gateway-calls.json',calls);
   const report={passed:true,checks,sessionId,ownerId,taskId,admitted,replay,manualOutcomeWrites:false,transport:'real Typert gateway; registered tool execution outside a model step',fixedProvider:true};await save('host-result.json',report);return report;
  }catch(e){const report={passed:false,error:String(e),stack:e.stack,checks,board:ctx.taskBoard.snapshot(),calls};await save('host-result.json',report);throw e;}
 }
 ctx.effect(()=>ctx.webServer.register({kind:'exact',path:'/__dependency-fixture/run',async handler(request,response){
  const denial=ctx.connection.requestRejection(request);if(denial){response.writeHead(denial);response.end();return;}if(request.method!=='POST'){response.writeHead(405);response.end();return;}
  try{response.writeHead(200,{'content-type':'application/json'});response.end(JSON.stringify(await run()));}catch(e){response.end(JSON.stringify({passed:false,error:String(e)}));}
 }}));
}
