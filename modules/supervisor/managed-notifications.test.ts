import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createNotificationWorker} from '../notifications/worker.mjs';
import {managedPushReceipt} from './managed-push.mjs';

test('managed worker retains singleflight, board stdin and snapshot receipts', async t => {
  const root = await mkdtemp(join(tmpdir(), 'unified-notify-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const statePath = join(root, 'state.json'), routesFile = join(root, 'routes.json');
  await writeFile(routesFile, JSON.stringify({routes: {routed: {topic: 'test'}}}));
  await writeFile(statePath, JSON.stringify({seen: ['one'], delivered: {one: {}}, pending: [{id: 'two', taskId: 'routed', inFlight: true}]}));
  assert.deepEqual(await managedPushReceipt({taskId: 'routed'}, routesFile), {accepted: true, skipped: true, reason: 'managed-card-notifier'});
  assert.equal(await managedPushReceipt({taskId: 'other'}, routesFile), null);
  let calls = 0, child, input, command;
  const worker = createNotificationWorker({config: {statePath, routesFile, sessionRoot: root, timeoutMs: 10000, dryRun: true},
    getBoard: () => ({tasks: [{id: 'routed'}]}), spawnProcess(binary, args, options) {
      calls++; command = {binary, args, options}; child = new EventEmitter(); child.stderr = new EventEmitter();
      child.stdin = new EventEmitter(); child.stdin.end = value => {input = value;}; child.kill = () => {};
      return child;
    }});
  t.after(() => worker.close());
  const first = worker.tick(); assert.equal(worker.tick(), first);
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(calls, 1); assert.equal(command.options.shell, false);
  assert.ok(command.args.includes('--board-stdin')); assert.ok(command.args.includes('--dry-run'));
  assert.deepEqual(JSON.parse(input), {tasks: [{id: 'routed'}]});
  assert.equal((await worker.snapshot()).running, true);
  child.emit('close', 0); assert.equal((await first).exit, 0);
  const snapshot = await worker.snapshot();
  assert.deepEqual(snapshot.counts, {seen: 1, pending: 1, delivered: 1, uncertain: 1});
  assert.equal(snapshot.pending[0].uncertain, true);
  await worker.close(); assert.deepEqual(await worker.tick(), {skipped: true});
});
