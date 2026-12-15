import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openReviews} from './reviews.mjs';

async function fixture(t) {
  const root=await mkdtemp(join(tmpdir(),'reviews-'));
  let now=+new Date(2026,3,2,8);
  const run={id:'e1',sessionId:'session-a',initiatedBy:'session-owner'};
  const tasks=[{id:'task',workspaceId:'workspace',executions:[run]}], requests=[], created=[];
  const board={tasks:{get:id=>tasks.find(t=>t.id===id)}, async apply(_,command){
    created.push(command); tasks.push({id:command.id,executions:[]});
  }};
  const queue={async enqueue(input){requests.push(input);return {status:'waiting'};}};
  const start=()=>openReviews(join(root,'reviews.json'),board,()=>queue,()=>now);
  let service=await start();
  t.after(async()=>{await service.close();await rm(root,{recursive:true,force:true});});
  const report=(input,session='session-a')=>service.report({taskId:'task',...input},session);
  const action=(op,args={})=>service.action({op,taskId:'task',...args});
  const check=(input={})=>report({kind:'check',project:'plugin',device:'test',actual:'v2',target:'v2',passed:false,error:'timeout',text:`observed ${now}`,...input});
  return {report,action,check,run,requests,created,async restart(){await service.close();service=await start();},
    async tick(){now+=86400000;await service.tick();return (await action('list')).watch;}};
}

test('read decisions stay first, two owners race once and restart retains the answer',async t=>{
  const f=await fixture(t);
  const question={kind:'decide',text:'Which?',options:'A\nB'};
  await assert.rejects(f.report(question,'session-b'));
  const {id}=await f.report(question);
  for(const kind of ['review','waiting']) await f.report({text:kind,kind});
  const {items}=await f.action('read',{id});
  assert.deepEqual(items.map(i=>i.kind),['decide','waiting','review']);
  assert.equal(items[0].read,true);
  await assert.rejects(f.action('answer',{id,choice:'C'}));
  const results=await Promise.allSettled(['A','B'].map(choice=>f.action('answer',{id,choice,note:'why'})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  await f.restart();
  await assert.rejects(f.action('answer',{id,choice:'B'}));
  assert.equal(f.requests.length,1);
  assert.equal(f.requests[0].expectedExecution,'e1');
  assert.equal(f.requests[0].expectedSession,'session-a');
  assert.match(f.requests[0].text,/why/);
  const next=await f.report({...question,text:'Next?'});
  f.run.id='e2';
  await assert.rejects(f.action('answer',{id:next.id,choice:'A'}));
});

test('each failed check blocks acceptance and isolated recheck retains the base evidence',async t=>{
  const f=await fixture(t);
  const good={passed:true,error:undefined};
  await f.check({...good,project:'base'});
  const delivery=async()=> (await f.action('list')).deliveries[0];
  const base=(await delivery()).rows[0];
  const revision=async()=> (await delivery()).rows.map(r=>r.id).join(',');
  await assert.rejects(f.action('recheck',{id:base.id}));
  for (const input of [{},{...good,actual:'v1'},{...good,actual:undefined},{...good,actual:'unknown'}]) {
    const {id}=await f.check(input);
    await assert.rejects(f.action('accept',{revision:await revision()}));
    if (!input.passed) {
      await f.action('recheck',{id});
      await assert.rejects(f.action('recheck',{id}));
    }
  }
  assert.equal(f.requests.length,1);
  const stale=await revision();
  await f.check(good);
  await assert.rejects(f.action('accept',{revision:stale}));
  await f.action('accept',{revision:await revision()});
  assert.equal((await delivery()).accepted,true);
  assert.deepEqual((await delivery()).rows[0],base);
});

test('inspection consumes distinct reports, merges repeats, ignores versions and respects pause after restart',async t=>{
  const f=await fixture(t);
  const {id}=await f.check();
  await f.action('enable',{id,time:'09:00'});
  await f.tick();
  await f.check(); await f.check();
  await f.check({project:'base'});
  assert.equal((await f.tick()).history.length,1);
  assert.equal((await f.tick()).suggestion,undefined);
  await f.check(); const w=await f.tick();
  assert.ok(w.suggestion);
  await f.check(); assert.equal((await f.tick()).suggestion,w.suggestion);
  await f.action('ignore',{id:w.suggestion});
  await f.check(); assert.equal((await f.tick()).suggestion,undefined);
  await f.restart();
  await f.check({error:'offline',text:'first'}); await f.check({error:'offline',text:'second'});
  assert.equal((await f.tick()).suggestion,undefined);
  const paused=await f.action('pause',{scope:w.scope});
  await f.restart(); await f.check(); assert.deepEqual(await f.tick(),paused.watch);
  assert.deepEqual(f.created,[]); assert.deepEqual(f.requests,[]);
});

test('only the owner action creates a single read-only follow-up without dispatch',async t=>{
  const f=await fixture(t);
  const {id}=await f.check();
  await f.action('enable',{id,time:'09:00'});
  for(let i=0;i<14;i++) await f.check({text:`sample ${i}`});
  const w=await f.tick(); assert.equal(w.history.length,12);
  await f.action('create',{id:w.suggestion});
  await assert.rejects(f.action('create',{id:w.suggestion}));
  assert.deepEqual(f.created.map(c=>[c.kind,c.input.permission]),[['create','read-only']]);
  assert.equal(f.requests.length,0);
});

for(const op of ['ignoreError','create']) test(`${op} keeps unrelated failures visible after restart and resume`,async t=>{
  const f=await fixture(t);
  const {id}=await f.check();
  await f.action('enable',{id,time:'09:00'});
  await f.check({text:'first'}); await f.check({text:'second'});
  const w=await f.tick(); assert.ok(w.suggestion);
  await f.action(op,{id:w.suggestion});
  await f.action('pause',{scope:w.scope});
  await f.restart();
  const latest=await f.check();
  await f.action('enable',{id:latest.id,time:'10:00'});
  await f.check({text:'third'});
  const after=await f.tick();
  assert.equal(after.suggestion,op==='create'?w.suggestion:undefined);
  assert.equal(after.followUpId,op==='create'?w.suggestion:undefined);
  await assert.rejects(f.action('create',{id:w.suggestion}));
  for(const change of [{error:'offline'},{target:'v3'},{actual:'v3'}]) {
    await f.check(change); assert.equal((await f.tick()).suggestion,undefined);
    await f.check(change); const changed=await f.tick(); assert.ok(changed.suggestion); assert.equal(changed.followUpId,undefined);
  }
  assert.equal(f.created.length,Number(op==='create'));
  assert.deepEqual(f.requests,[]);
});

for (const end of ['pass','ignoreError','ignore']) test(`a follow-up stays visible and unique until ${end}`,async t=>{
  const f=await fixture(t);
  const initial=await f.check();
  await f.action('enable',{id:initial.id,time:'09:00'});
  await f.check({text:'first'}); await f.check({text:'second'});
  const {suggestion:id}=await f.tick();
  const results=await Promise.allSettled([f.action('create',{id}),f.action('create',{id})]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.deepEqual(f.created.map(c=>c.id),[id]);
  const {watch,deliveries}=await f.action('list');
  assert.equal(watch.suggestion,id);
  assert.equal(watch.followUpId,id);
  assert.deepEqual(watch.ignoredErrors??[],[]);
  await assert.rejects(f.action('accept',{revision:deliveries[0].rows[0].id}));
  if(end==='pass') await f.check({passed:true,error:undefined});
  else await f.action(end,{id});
  const resolved=await f.tick();
  assert.equal(resolved.suggestion,undefined);
  assert.equal(resolved.followUpId,undefined);
  await f.check({text:'again'}); await f.check({text:'again twice'});
  const next=await f.tick();
  assert.notEqual(next.suggestion,id);
  assert.equal(!!next.suggestion,end==='pass');
});
