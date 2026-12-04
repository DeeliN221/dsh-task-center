import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createFollowUpQueue} from './followups.mjs';

test('archived original session is not dispatched or given a new board execution', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'archive-regression-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const task = {id:'task', executions:[{id:'base', sessionId:'worker', endedAt:1}]};
  let calls = 0;
  const q = await createFollowUpQueue({statePath:join(dir,'queue.json'), getTask:()=>task,
    inspect:async()=>({status:'archived', sessionId:'worker', binding:'original-permission', archivedSessionIds:['worker'], reason:'original session is archived'}),
    rework(_id,instructions,initiatedBy) {calls++; task.executions.push({id:'next', sessionId:'worker', rework:{instructions}, initiatedBy});}});
  t.after(()=>q.close());
  await q.enqueue({id:'r',taskId:'task',text:'continue',initiatedBy:'owner'});
  await q.tick();
  assert.equal(calls,0);
  assert.equal(q.snapshot().records[0].status,'archived');
});
