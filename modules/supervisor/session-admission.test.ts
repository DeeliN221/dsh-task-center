import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createSessionAdmission,restorationAuthorization} from './session-admission.mjs';
import {createFollowUpQueue, followUpResult} from './followups.mjs';
import {createNotificationOutbox} from './notifications.mjs';

// Load actual installed SDK implementation, not a duplicated gate or RPC schema.
const nativeSession = import.meta.resolve('@deepseek-ai/dsh-api-session-controller');
const nativeWorkspace = import.meta.resolve('@deepseek-ai/dsh-api-workspace-controller');
const {WorkspaceCommands} = await import(new URL('./types/commands.js',nativeWorkspace));
const {ApiSessionList} = await import(new URL('./types/list.js',nativeSession));
const {underArchivedSession} = await import(new URL('./types/archived-session-gate.js',nativeSession));

async function fixture(t, options={}) {
  const dir=await mkdtemp(join(tmpdir(),'native-admission-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  let clock=100;
  const sessions=new Map(), agents=new Map(), calls=[];
  const add=(id,extra={})=>{
    const session={id,header:{id,cwd:dir,createdAt:1,updatedAt:1,origin:'user',...extra},events:[],snapshotEvents(){return this.events;}};
    sessions.set(id,session);agents.set(id,{session,status:'idle',inbox:{nextTurn:[],nextStep:[]}});return session;
  };
  add('worker');add('owner');
  const task={id:'task',permission:'workspace-write',permissionConfirmedAt:1,executions:[{id:'base',sessionId:'worker',startedAt:1,endedAt:2,result:'succeeded'}]};
  const tasks=[task];
  const statePath=join(dir,'queue.json'), archivePath=join(dir,'workspace.json');
  await writeFile(archivePath,JSON.stringify({archivedSessionIds:options.archived || []}));
  const registry={archivedSessionIds:options.archived || [], async unarchiveSession(id){
    calls.push(['unarchive',id]);
    if(options.restoreStall) return new Promise(()=>{});
    this.archivedSessionIds=this.archivedSessionIds.filter(value=>value!==id);
    await writeFile(archivePath,JSON.stringify({archivedSessionIds:this.archivedSessionIds}));
    if(options.restoreTimeoutAfterCommit) throw new Error('transport timeout after workspace commit');
  }};
  const ctx={sessions:{get:id=>sessions.get(id)},agents:{get:id=>agents.get(id)},workspaceRegistry:registry,
    taskBoard:{snapshot:()=>({tasks,sessionDefaultPermission:'read-only'})},
    sessionQuery:{listSessions:async()=>[...sessions.values()].map(session=>({header:session.header}))},
    sessionProjections:{snapshot:()=>({values:{}})},typertGateway:{}};
  const list=new ApiSessionList(ctx,20);
  ctx.sessionQuery.getListMetadata=()=>({blank:false,lastPromptAt:1});
  // SDK list projection uses this method for registered plugin projections.
  list.projectionsFor=()=>({values:{}});
  const workspace=new WorkspaceCommands(ctx);
  const invoke=async(method,request)=>{
    calls.push([method,request]);
    if(method==='list') return {items:await list.list()};
    if(method==='prompt') {
      if(options.sendStall) return new Promise(()=>{});
      const agent=agents.get(request.sessionId);
      agent.inbox.nextTurn.push({source:{kind:'user',rpcId:request.requestId},content:request.content});
      if(options.sendTimeoutAfterCommit) throw new Error('transport timeout after inbox commit');
      return {accepted:true};
    }
    throw new Error('unexpected method');
  };
  ctx.typertGateway.invoke=async({namespace,method,args})=>{
    assert.equal(namespace,'workspace');assert.equal(method,'unarchiveSession');
    return workspace.unarchiveSession(args.request);
  };
  const admission=createSessionAdmission({ctx,invoke,peer:{principal:{kind:'owner'}},timeoutMs:20});
  const queueOptions={statePath,getTask:()=>task,inspect:admission.inspect,guard:admission.guard,restore:admission.restore,observeExecution:admission.observeExecution,
    now:()=>++clock,rework(_id,instructions,initiatedBy){
      calls.push(['rework',instructions]);
      task.executions.push({id:`run-${task.executions.length}`,sessionId:'worker',startedAt:++clock,rework:{instructions},initiatedBy});
    }};
  let q=await createFollowUpQueue(queueOptions);
  t.after(()=>q.close());
  const request=(extra={})=>({id:'request',taskId:'task',text:'continue original task',initiatedBy:'owner',...extra});
  return {dir,ctx,task,tasks,registry,archivePath,sessions,agents,calls,admission,add,request,
    get q(){return q;},row:()=>q.snapshot().records[0],
    async restart(extra={}){await q.close();q=await createFollowUpQueue({...queueOptions,...extra});},
    nativeBlocked:id=>underArchivedSession(ctx,agents.get(id)),
    nativeTurn({started=false,blocked=false}={}) {
      const e=task.executions.at(-1),row=q.snapshot().records.find(r=>r.executionId===e.id);
      const events=sessions.get('worker').events;
      events.push({type:'agent/inbox/spliced',time:e.startedAt+1,data:{target:'next-turn',start:0,inserted:[{id:'message-1',content:[{type:'text',text:row.instructions}]}]}},
        {type:'turn/start',time:e.startedAt+2,data:{turn:2}},
        {type:'agent/inbox/spliced',time:e.startedAt+2,data:{target:'next-turn',start:0,removedCount:1,inserted:[]}});
      if(started)events.push({type:'step/start',time:e.startedAt+3,data:{turn:2,step:1}});
      events.push({type:'turn/end',time:e.startedAt+4,data:{turn:2,reason:{kind:blocked?'blocked':'completed'}}});
    }};
}

const restores=f=>f.calls.filter(c=>c[0]==='unarchive');
const reworks=f=>f.calls.filter(c=>c[0]==='rework');

test('real SDK roster and gate: archived original remains blocked without explicit restoration',async t=>{
  const f=await fixture(t,{archived:['worker']});assert.equal(f.nativeBlocked('worker'),true);
  await f.q.enqueue(f.request());await f.q.tick();await f.restart();await f.q.tick();
  assert.equal(f.row().status,'archived');assert.equal(reworks(f).length,0);assert.equal(restores(f).length,0);
  assert.equal(followUpResult(f.row()).mode,'archived_awaiting_restore');
});

test('real SDK unarchive restores exactly the original session; replay and restart do not repeat',async t=>{
  const f=await fixture(t,{archived:['worker','unrelated']});
  const req=f.request({restoreSessionId:'worker',source:'explicit-user-continuation'});
  await Promise.all([f.q.enqueue(req),f.q.enqueue(req)]);await f.q.tick();await f.restart();await f.q.tick();
  assert.deepEqual(restores(f),[['unarchive','worker']]);assert.equal(reworks(f).length,1);
  assert.deepEqual(JSON.parse(await readFile(f.archivePath)).archivedSessionIds,['unrelated']);
  assert.equal(f.nativeBlocked('worker'),false);assert.equal(f.row().status,'admitted');
  assert.equal(followUpResult(f.row()).acceptance,'not-assessed');
});

test('archived ancestor stays protected: target or ancestor cannot auto-unseal lineage',async t=>{
  const f=await fixture(t,{archived:['parent']});f.add('parent');
  Object.assign(f.sessions.get('worker').header,{origin:'subagent',parentSession:'parent'});
  assert.equal(f.nativeBlocked('worker'),true);
  await f.q.enqueue(f.request({restoreSessionId:'worker',source:'explicit-user-continuation'}));await f.q.tick();
  assert.equal(f.row().status,'archived');assert.deepEqual(f.row().archivedSessionIds,['parent']);
  assert.equal(restores(f).length,0);assert.equal(f.nativeBlocked('worker'),true);
  await f.q.enqueue(f.request({id:'wrong-target',restoreSessionId:'parent',source:'explicit-user-continuation'}));
  assert.equal(f.q.snapshot().records[1].status,'not_delivered');assert.equal(restores(f).length,0);
});

test('restoring a parent with descendants requires manual scope review; forks are independent',async t=>{
  const f=await fixture(t,{archived:['worker']});f.add('child',{origin:'subagent',parentSession:'worker'});
  f.add('fork',{origin:'fork',parentSession:'worker'});
  await f.q.enqueue(f.request({restoreSessionId:'worker',source:'explicit-user-continuation'}));
  assert.equal(restores(f).length,0);assert.equal(f.row().status,'archived');
  assert.equal(f.nativeBlocked('child'),true);assert.equal(f.nativeBlocked('fork'),false);
  assert.equal((await f.admission.inspectSession('fork')).status,'ready');
});

test('untrusted scheduled/completion restoration source and missing authorization are refused',async t=>{
  const f=await fixture(t,{archived:['worker']});
  for(const source of ['follow-up','scheduled','completion','late-notification'])
    await assert.rejects(f.q.enqueue(f.request({restoreSessionId:'worker',source})),/明确用户/);
  assert.equal(restores(f).length,0);
});

test('missing original session is undelivered, never a new fallback session',async t=>{
  const f=await fixture(t);f.sessions.delete('worker');f.agents.delete('worker');
  await f.q.enqueue(f.request());await f.q.tick();assert.equal(f.row().status,'not_delivered');assert.equal(reworks(f).length,0);
});

test('busy original queues and concurrent distinct requests remain serial across restart',async t=>{
  const f=await fixture(t);f.agents.get('worker').status='running';
  await Promise.all([f.q.enqueue(f.request()),f.q.enqueue(f.request({id:'request-2',text:'second'}))]);await f.q.tick();
  assert.equal(reworks(f).length,0);assert.equal(f.row().status,'waiting');
  f.agents.get('worker').status='idle';await f.restart();await f.q.tick();assert.equal(reworks(f).length,1);
  Object.assign(f.task.executions.at(-1),{endedAt:500,result:'succeeded'});await f.q.tick();assert.equal(reworks(f).length,2);
});

test('permission confirmation and changed targets cannot silently retarget queued requests',async t=>{
  const f=await fixture(t);f.agents.get('worker').status='running';
  await f.q.enqueue(f.request());f.task.permission='danger-full-access';f.agents.get('worker').status='idle';
  await f.q.tick();assert.equal(f.row().status,'not_delivered');assert.match(f.row().reason,/binding changed/);
  f.task.permissionConfirmedAt=undefined;
  await f.q.enqueue(f.request({id:'second'}));assert.match(f.q.snapshot().records[1].reason,/confirmation required/);
  assert.equal(reworks(f).length,0);
});

test('foreign execution while queued is refused even when it happens in same session',async t=>{
  const f=await fixture(t);f.agents.get('worker').status='running';await f.q.enqueue(f.request());
  f.task.executions.push({id:'foreign',sessionId:'worker',endedAt:5});f.agents.get('worker').status='idle';
  await f.q.tick();assert.equal(f.row().status,'not_delivered');assert.match(f.row().reason,/outside/);
});

test('restore timeout after commit reconciles; unresolved restore survives restart without retry',async t=>{
  const f=await fixture(t,{archived:['worker'],restoreTimeoutAfterCommit:true});
  await f.q.enqueue(f.request({restoreSessionId:'worker',source:'explicit-user-continuation'}));await f.q.tick();
  assert.equal(reworks(f).length,1);assert.equal(restores(f).length,1);
  const stalled=await fixture(t,{archived:['worker'],restoreStall:true});
  await stalled.q.enqueue(stalled.request({restoreSessionId:'worker',source:'explicit-user-continuation'}));
  assert.equal(stalled.row().status,'restore_uncertain');await stalled.restart();await stalled.q.tick();
  assert.equal(restores(stalled).length,1);assert.equal(reworks(stalled).length,0);
});

test('registration is not delivery; late blocked turn is undelivered, actual step failure is execution_failed',async t=>{
  const f=await fixture(t);await f.q.enqueue(f.request());await f.q.tick();assert.equal(f.row().status,'admitted');
  f.nativeTurn({blocked:true});Object.assign(f.task.executions.at(-1),{endedAt:1000,result:'failed'});await f.q.tick();
  assert.equal(f.row().status,'not_delivered');assert.equal(f.row().execution.started,false);
  const actual=await fixture(t);await actual.q.enqueue(actual.request());await actual.q.tick();actual.nativeTurn({started:true});
  Object.assign(actual.task.executions.at(-1),{endedAt:1000,result:'failed'});await actual.q.tick();
  assert.equal(actual.row().status,'execution_failed');assert.equal(actual.row().execution.started,true);
});

test('cancellation records never assert process termination without native evidence',async t=>{
  const f=await fixture(t);await f.q.enqueue(f.request());await f.q.tick();
  Object.assign(f.task.executions.at(-1),{endedAt:1000,result:'cancelled'});await f.q.tick();
  assert.equal(f.row().status,'cancelled');assert.equal(f.row().execution.terminationConfirmed,false);
});

test('ordinary final notification cannot wake archived supervisor; push succeeds independently',async t=>{
  const f=await fixture(t,{archived:['owner']});let pushes=0;
  const statePath=join(f.dir,'notices.json');
  const opts={statePath,listTasks:()=>[f.task],deliverChat:f.admission.deliverChat,verifyChat:f.admission.verifyChat,
    deliverPush:async()=>{pushes++;return {accepted:true};},now:()=>10000};
  let outbox=await createNotificationOutbox(opts);t.after(()=>outbox.close());await outbox.tick();
  f.task.executions.push({id:'notice',sessionId:'worker',startedAt:10001,endedAt:10002,result:'succeeded',initiatedBy:'owner'});
  await outbox.tick();assert.equal(outbox.snapshot().records.at(-1).chat.status,'archived');assert.equal(pushes,1);
  await outbox.close();outbox=await createNotificationOutbox(opts);await outbox.tick();
  assert.equal(f.calls.filter(c=>c[0]==='prompt').length,0);assert.equal(restores(f).length,0);assert.equal(pushes,1);
  assert.match(outbox.snapshot().records.at(-1).message,/产物待验收/);
});

test('ambiguous native inbox send reconciles read-only after restart even if subsequently archived',async t=>{
  const f=await fixture(t,{sendTimeoutAfterCommit:true});
  const opts={statePath:join(f.dir,'notices.json'),listTasks:()=>[f.task],deliverChat:f.admission.deliverChat,
    verifyChat:f.admission.verifyChat,now:()=>10000,retryBaseMs:0};
  let outbox=await createNotificationOutbox(opts);t.after(()=>outbox.close());await outbox.tick();
  f.task.executions.push({id:'notice',sessionId:'worker',startedAt:10001,endedAt:10002,result:'failed',initiatedBy:'owner'});
  await outbox.tick();assert.equal(outbox.snapshot().records.at(-1).chat.status,'uncertain');
  f.registry.archivedSessionIds.push('owner');await outbox.close();outbox=await createNotificationOutbox(opts);
  await outbox.tick();assert.equal(outbox.snapshot().records.at(-1).chat.status,'sent');
  assert.equal(f.calls.filter(c=>c[0]==='prompt').length,1);assert.equal(restores(f).length,0);
});

test('unknown send has no authoritative negative receipt: explicit retry does not resubmit',async t=>{
  const f=await fixture(t,{sendStall:true});
  const opts={statePath:join(f.dir,'notices.json'),listTasks:()=>[f.task],deliverChat:f.admission.deliverChat,
    verifyChat:f.admission.verifyChat,now:()=>10000,deliveryTimeoutMs:20,retryBaseMs:0};
  let outbox=await createNotificationOutbox(opts);t.after(()=>outbox.close());await outbox.tick();
  f.task.executions.push({id:'notice',sessionId:'worker',startedAt:10001,endedAt:10002,result:'cancelled',initiatedBy:'owner'});
  const keepAlive=setInterval(()=>{},100);
  try {await outbox.tick();} finally {clearInterval(keepAlive);}
  const id=outbox.snapshot().records.at(-1).id;await outbox.close();outbox=await createNotificationOutbox(opts);
  await outbox.retry(id);await outbox.tick();assert.equal(outbox.snapshot().records.at(-1).chat.status,'uncertain');
  assert.equal(f.calls.filter(c=>c[0]==='prompt').length,1);
});


test('restoration checks the current native user source, not a model boolean',()=>{
  const exec=(rpcId,content='继续原任务并恢复该会话')=>({agent:{session:{snapshotEvents:()=>[
    {type:'turn/start',data:{turn:1}}, {type:'user/message',seq:2,data:{source:{kind:'user',rpcId},content:[{type:'text',text:content}]}}]}}});
  for(const id of ['task-board-follow-up-automatic','task-board-automatic','dsh-supervisor-result','schedule-1',undefined])
    assert.throws(()=>restorationAuthorization(exec(id),true),/automatic or unknown/);
  const id='58e248dd-f8d6-42cc-95d2-034a4c6b3456';
  assert.equal(restorationAuthorization(exec(id),true).seq,2);
  assert.throws(()=>restorationAuthorization(exec(id),false),/explicit/);
  assert.throws(()=>restorationAuthorization(exec(id,'[任务自动回报] 完成'),true),/automatic/);
  assert.throws(()=>restorationAuthorization({agent:{session:{snapshotEvents:()=>[
    ...exec(id).agent.session.snapshotEvents(),{type:'turn/start',data:{turn:2}}]}}},true),/automatic/);
});

test('write-ahead race changing parent/default/acceptance binding refuses admission',async t=>{
  for(const change of ['parent','default','goalRun','skipVerification']) {
    const f=await fixture(t);const parent={id:'parent-card',permission:'workspace-write',permissionConfirmedAt:1};
    f.task.parentId=parent.id;f.tasks.push(parent);
    await f.q.enqueue(f.request());
    await f.restart({save:async(path,state)=>{
      await writeFile(path,JSON.stringify(state));
      if(state.records[0].status==='dispatching') {
        if(change==='parent')parent.model='changed-model';
        else if(change==='default')f.ctx.taskBoard.snapshot=()=>({tasks:f.tasks,sessionDefaultPermission:'workspace-write'});
        else f.task[change]=true;
      }
    }});
    await f.q.tick();assert.equal(reworks(f).length,0,change);assert.equal(f.row().status,'not_delivered',change);
  }
});

test('restore write-ahead race cannot unarchive after task target changes',async t=>{
  const f=await fixture(t,{archived:['worker']});
  await f.restart({save:async(path,state)=>{
    await writeFile(path,JSON.stringify(state));
    if(state.records[0].status==='restore_uncertain')f.task.permission='danger-full-access';
  }});
  await f.q.enqueue(f.request({restoreSessionId:'worker',source:'explicit-user-continuation'}));
  assert.equal(restores(f).length,0);assert.equal(f.row().status,'not_delivered');
});

test('a newly archived cold ancestor fails the final fence',async t=>{
  const f=await fixture(t);f.add('parent');
  Object.assign(f.sessions.get('worker').header,{origin:'subagent',parentSession:'parent'});
  await f.q.enqueue(f.request());
  f.sessions.delete('parent');f.agents.delete('parent');f.registry.archivedSessionIds.push('parent');
  assert.match(f.admission.guard(f.task,f.row()),/ancestor archived/);
});

test('cancelled or edited inbox marker never borrows an unrelated later turn',async t=>{
  for(const edit of [false,true]) {
    const f=await fixture(t);await f.q.enqueue(f.request());await f.q.tick();
    const e=f.task.executions.at(-1),events=f.sessions.get('worker').events;
    events.push({type:'agent/inbox/spliced',time:e.startedAt+1,data:{target:'next-turn',start:0,inserted:[{id:'original',content:[{type:'text',text:f.row().instructions}]}]}},
      {type:'agent/inbox/spliced',time:e.startedAt+2,data:{target:'next-turn',start:0,removedCount:1,outcome:'canceled',inserted:edit?[{id:'edited',content:[{type:'text',text:'unrelated'}]}]:[]}},
      {type:'turn/start',time:e.startedAt+3,data:{turn:2}},
      {type:'step/start',time:e.startedAt+4,data:{turn:2,step:1}},
      {type:'turn/end',time:e.startedAt+5,data:{turn:2,reason:{kind:'completed'}}});
    Object.assign(e,{endedAt:1000,result:'failed'});await f.q.tick();
    assert.equal(f.row().status,'not_delivered');assert.equal(f.row().execution.started,false);
  }
});

test('cold read reconciles durable receipts without activating a session',async t=>{
  const f=await fixture(t);const events=[{type:'agent/inbox/spliced',data:{inserted:[{source:{kind:'user',rpcId:'notice'}}]}}];
  f.sessions.delete('owner');f.agents.delete('owner');let reads=0;
  f.ctx.sessionQuery.readSession=async id=>{reads++;assert.equal(id,'owner');return {events};};
  assert.equal(await f.admission.verifyChat({id:'notice',supervisorSessionId:'owner'}),true);
  assert.equal(reads,1);assert.equal(f.calls.filter(c=>c[0]==='prompt').length,0);
});

test('observed execution evidence survives observation loss and cold restart',async t=>{
  const f=await fixture(t);await f.q.enqueue(f.request());await f.q.tick();f.nativeTurn({started:true});await f.q.tick();
  assert.equal(f.row().execution.started,true);
  const events=structuredClone(f.sessions.get('worker').events);
  f.sessions.delete('worker');f.agents.delete('worker');await f.restart();await f.q.tick();
  assert.equal(f.row().status,'dispatched');assert.equal(f.row().execution.started,true);
  f.ctx.sessionQuery.readSession=async()=>({events});
  Object.assign(f.task.executions.at(-1),{endedAt:1000,result:'failed'});await f.q.tick();
  assert.equal(f.row().status,'execution_failed');assert.equal(f.row().execution.turnEnded,true);
  assert.equal(f.row().execution.terminationConfirmed,false);
});
