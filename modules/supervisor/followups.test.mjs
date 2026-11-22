import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createFollowUpQueue, followUpRequestId} from './followups.mjs';

async function fixture(t, overrides = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-followups-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const task = {id: 'task', executions: [{id: 'run-1', sessionId: 'worker', startedAt: 10}]};
  const calls = [];
  const options = {inspect: async () => ({status:'ready',sessionId:'worker',binding:'fixture-permission'}), observeExecution: async () => ({started:true}), statePath: join(directory, 'queue.json'), getTask: () => task, rework(taskId, instructions, initiatedBy) {
    calls.push({taskId, instructions, initiatedBy});
    task.executions.push({id: `run-${task.executions.length + 1}`, sessionId: 'worker', startedAt: Date.now(), rework: {instructions}, initiatedBy});
  }, ...overrides};
  let queue = await createFollowUpQueue(options);
  t.after(() => queue.close());
  return {task, calls, options, get queue() {return queue;},
    settle() {task.executions.at(-1).endedAt = Date.now(); task.executions.at(-1).result = 'succeeded';},
    async restart(extra = {}) {await queue.close(); queue = await createFollowUpQueue({...options, ...extra}); return queue;}};
}
const request = (id = 'request-1', text = '继续修改') => ({id, taskId: 'task', text, initiatedBy: 'supervisor'});

test('waits for the current execution, then opens a tracked rework in the original session', async t => {
  const f = await fixture(t);
  const row = await f.queue.enqueue(request());
  assert.equal(row.status, 'waiting');
  await f.queue.tick(); assert.equal(f.calls.length, 0);
  f.settle(); await Promise.all([f.queue.tick(), f.queue.tick()]);
  assert.equal(f.calls.length, 1);
  assert.equal(f.task.executions.at(-1).sessionId, 'worker');
  assert.equal(f.task.executions.at(-1).initiatedBy, 'supervisor');
  assert.equal(f.queue.snapshot().records[0].executionId, 'run-2');
});

test('multiple requests for one task remain serial across restarts', async t => {
  const f = await fixture(t);
  await f.queue.enqueue(request()); await f.queue.enqueue(request('request-2', '再检查一次'));
  await f.restart(); f.settle(); await f.queue.tick();
  assert.equal(f.calls.length, 1);
  await f.queue.tick(); assert.equal(f.calls.length, 1);
  f.settle(); await f.queue.tick(); assert.equal(f.calls.length, 2);
  await f.restart(); await f.queue.tick(); assert.equal(f.calls.length, 2);
});

test('same request ID is idempotent and conflicting input is refused', async t => {
  const f = await fixture(t);
  await Promise.all([f.queue.enqueue(request()), f.queue.enqueue(request())]);
  assert.equal(f.queue.snapshot().records.length, 1);
  await assert.rejects(f.queue.enqueue(request('request-1', '不同要求')), /different input/);
});

test('restart reconciles board acceptance when local acknowledgement could not be saved', async t => {
  const f = await fixture(t);
  await f.queue.enqueue(request()); f.settle();
  await f.restart({save: async (path, state) => {
    if (state.records[0].status === 'dispatched') throw new Error('disk full after board commit');
    await writeFile(path, JSON.stringify(state));
  }});
  await assert.rejects(f.queue.tick(), /disk full/);
  assert.equal(f.calls.length, 1);
  assert.equal(JSON.parse(await readFile(f.options.statePath)).records[0].status, 'dispatching');
  await f.restart(); await f.queue.tick();
  assert.equal(f.calls.length, 1); assert.equal(f.queue.snapshot().counts.dispatched, 1);
});

test('restart after write-ahead save but before board call safely dispatches once', async t => {
  const f = await fixture(t);
  await f.queue.enqueue(request()); f.settle(); await f.queue.close();
  const state = JSON.parse(await readFile(f.options.statePath)); state.records[0].status = 'dispatching';
  await writeFile(f.options.statePath, JSON.stringify(state));
  await f.restart(); await f.queue.tick(); await f.queue.tick();
  assert.equal(f.calls.length, 1);
});

test('a board refusal remains failed and is never automatically re-dispatched', async t => {
  let calls = 0;
  const f = await fixture(t, {rework() {calls++; throw new Error('spend cap exceeded');}});
  await f.queue.enqueue(request()); f.settle();
  await f.queue.tick(); await f.queue.tick(); await f.restart(); await f.queue.tick();
  assert.equal(calls, 1); assert.equal(f.queue.snapshot().records[0].status, 'not_delivered');
  assert.match(f.queue.snapshot().records[0].lastError, /spend cap/);
});

test('commit followed by a synchronous error is reconciled instead of repeated', async t => {
  const f = await fixture(t);
  await f.queue.enqueue(request()); f.settle();
  await f.restart({rework(...args) {f.options.rework(...args); throw new Error('post-commit callback failed');}});
  await f.queue.tick(); await f.restart(); await f.queue.tick();
  assert.equal(f.calls.length, 1); assert.equal(f.queue.snapshot().counts.dispatched, 1);
});

test('last failed launch without session can still continue the earlier original session', async t => {
  const f = await fixture(t); f.settle();
  f.task.executions.push({id: 'failed-launch', startedAt: 11, endedAt: 12, result: 'failed'});
  await f.queue.enqueue(request()); await f.queue.tick();
  assert.equal(f.calls.length, 1);
});

test('archival refuses delivery; corrupt state refuses reset', async t => {
  const f = await fixture(t); await f.queue.enqueue(request()); f.settle();
  f.task.archivedAt = Date.now(); await f.queue.tick(); assert.equal(f.calls.length, 0);
  assert.equal(f.queue.snapshot().counts.not_delivered, 1);
  await f.queue.close(); await writeFile(f.options.statePath, '{broken');
  await assert.rejects(createFollowUpQueue(f.options));
});

test('lost history cannot cause an old write-ahead request to be replayed', async t => {
  const f = await fixture(t); await f.queue.enqueue(request()); f.settle();
  f.task.executions = [{id: 'different-run', sessionId: 'worker', endedAt: 20}];
  await f.queue.tick(); assert.equal(f.calls.length, 0);
  assert.match(f.queue.snapshot().records[0].lastError, /history changed/);
});

test('an async non-contract adapter stays uncertain without blind re-dispatch', async t => {
  let calls = 0;
  const f = await fixture(t, {rework() {calls++; return new Promise(() => {});}});
  await f.queue.enqueue(request()); f.settle();
  await f.queue.tick(); await f.restart(); await f.queue.tick();
  assert.equal(calls, 1); assert.equal(f.queue.snapshot().counts.uncertain, 1);
});

test('request identity survives retries and separates sessions sharing a provider call ID', () => {
  assert.equal(followUpRequestId('supervisor', 'call 1'), followUpRequestId('supervisor', 'call 1'));
  assert.notEqual(followUpRequestId('supervisor', 'call 1'), followUpRequestId('other', 'call 1'));
  assert.notEqual(followUpRequestId('supervisor'), followUpRequestId('supervisor'));
});


test('legacy unbound queued intent cannot adopt current permissions; committed marker only reconciles',async t=>{
  for(const committed of [false,true]) {
    const f=await fixture(t);await f.queue.enqueue(request());f.settle();await f.queue.close();
    const state=JSON.parse(await readFile(f.options.statePath));
    delete state.records[0].taskBinding;delete state.records[0].binding;delete state.records[0].sessionId;
    await writeFile(f.options.statePath,JSON.stringify(state));
    f.task.permission='danger-full-access';f.task.permissionConfirmedAt=100;
    if(committed)f.task.executions.push({id:'old-commit',sessionId:'worker',rework:{instructions:state.records[0].instructions},initiatedBy:'supervisor'});
    await f.restart();await f.queue.tick();assert.equal(f.calls.length,0);
    assert.equal(f.queue.snapshot().records[0].status,committed?'dispatched':'not_delivered');
  }
});
