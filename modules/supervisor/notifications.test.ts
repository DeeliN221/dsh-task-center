import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNotificationOutbox, notificationId, notificationMessage } from './notifications.mjs';

async function fixture(t, extra = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-notification-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let clock = 10_000;
  let tasks = [];
  const delivered = [];
  const options = {
    statePath: join(dir, 'notifications.json'), now: () => clock,
    listTasks: () => tasks,
    deliverChat: async row => { delivered.push(row); return { accepted: true, receipt: row.id }; },
    retryBaseMs: 10, retryMaxMs: 100,
    ...extra,
  };
  let outbox = await createNotificationOutbox(options);
  t.after(() => outbox.close());
  return {
    options, delivered,
    setTasks(value) { tasks = value; },
    advance(ms = 100) { clock += ms; },
    get outbox() { return outbox; },
    async restart(overrides = {}) { await outbox.close(); outbox = await createNotificationOutbox({ ...options, ...overrides }); return outbox; },
  };
}

const task = (id = 'task-1', execution = {}) => ({
  id, title: '实验任务', executions: [{ id: 'run-1', startedAt: 10_001, initiatedBy: 'supervisor', sessionId: 'worker', ...execution }],
});
const settled = (id, result = 'succeeded', extra = {}) => task(id, { endedAt: 10_100, result, summary: { text: '完成结果', seq: 10 }, ...extra });

test('auto reports ask the supervisor to continue recoverable work instead of stopping', () => {
  const message = notificationMessage({ id: 'notice-1', taskId: 'task-1', executionId: 'run-1', title: '实验任务', result: 'failed', error: 'aborted' });
  assert.match(message, /能在原执行会话继续/);
  assert.match(message, /不要停在半路等用户催/);
  assert.match(message, /用户主动取消的任务不要自动恢复/);
  assert.doesNotMatch(message, /请现在向用户主动报告任务结果和下一步/);
});

test('does not notify historical settled tasks; follows an execution already running at installation', async t => {
  const f = await fixture(t);
  f.setTasks([settled('old', 'succeeded', { endedAt: 9_000 }), task('running')]);
  await f.outbox.tick();
  assert.equal(f.delivered.length, 0);
  f.advance();
  f.setTasks([settled('old', 'succeeded', { endedAt: 9_000 }), settled('running')]);
  await f.outbox.tick();
  await f.outbox.tick();
  assert.deepEqual(f.delivered.map(x => x.taskId), ['running']);
  assert.equal(f.delivered[0].supervisorSessionId, 'supervisor');
});

test('scan after restart recovers a completion missed while plugin was stopped', async t => {
  const f = await fixture(t);
  await f.outbox.tick();
  await f.restart();
  f.advance();
  f.setTasks([settled('offline-completion')]);
  await f.outbox.tick();
  assert.equal(f.delivered.length, 1);
  assert.equal(f.delivered[0].taskId, 'offline-completion');
  await f.restart();
  await f.outbox.tick();
  assert.equal(f.delivered.length, 1);
});

test('concurrent event and poll reconciliation cannot double-deliver one execution', async t => {
  const f = await fixture(t);
  await f.outbox.tick();
  f.setTasks([settled('concurrent')]);
  await Promise.all([f.outbox.tick(), f.outbox.tick(), f.outbox.tick()]);
  assert.equal(f.delivered.length, 1);
  assert.equal(f.delivered[0].id, notificationId('concurrent', 'run-1'));
});

test('an explicit busy/rejected response is retried without discarding or interrupting the owner', async t => {
  let busy = true;
  const sends = [];
  const f = await fixture(t, { deliverChat: async row => {
    if (busy) throw Object.assign(new Error('session temporarily unavailable'), { retrySafe: true });
    sends.push(row.id);
    return { accepted: true };
  } });
  await f.outbox.tick();
  f.setTasks([settled('busy')]);
  await f.outbox.tick();
  assert.equal(f.outbox.snapshot().counts.retry, 1);
  busy = false;
  f.advance();
  await f.outbox.tick();
  assert.equal(sends.length, 1);
  assert.equal(f.outbox.snapshot().counts.sent, 1);
});

test('ambiguous chat send reconciles a durable receipt after restart rather than send twice', async t => {
  const receipts = new Set();
  let calls = 0;
  const f = await fixture(t, { deliverChat: async row => {
    calls++;
    receipts.add(row.id);
    throw new Error('transport disconnected after accept');
  }, verifyChat: async row => receipts.has(row.id) });
  await f.outbox.tick();
  f.setTasks([settled('ambiguous')]);
  await f.outbox.tick();
  assert.equal(f.outbox.snapshot().counts.uncertain, 1);
  f.advance();
  await f.restart();
  await f.outbox.tick();
  assert.equal(calls, 1);
  assert.equal(f.outbox.snapshot().counts.sent, 1);
});

test('failure to persist a successful acknowledgement recovers the receiver receipt after restart', async t => {
  const receipts = new Set();
  let failAcknowledgementSave = true;
  let calls = 0;
  const f = await fixture(t, {
    save: async (path, value) => {
      if (failAcknowledgementSave && Object.values(value.records).some(row => row.chat?.status === 'sent')) {
        throw new Error('disk unavailable after receiver accepted the message');
      }
      await writeFile(path, JSON.stringify(value));
    },
    deliverChat: async row => { calls++; receipts.add(row.id); return { accepted: true }; },
    verifyChat: async row => receipts.has(row.id),
  });
  await f.outbox.tick();
  f.setTasks([settled('ack-save-failure')]);
  await assert.rejects(() => f.outbox.tick(), /disk unavailable/);
  assert.equal(calls, 1);
  failAcknowledgementSave = false;
  await f.restart();
  await f.outbox.tick();
  assert.equal(calls, 1);
  assert.equal(f.outbox.snapshot().counts.sent, 1);
});

test('persisted in-flight chat receipt is confirmed on recovery; unreadable receipt remains visible and unsent', async t => {
  const f = await fixture(t);
  await f.outbox.tick();
  f.setTasks([settled('inflight')]);
  await f.outbox.tick();
  const state = JSON.parse(await readFile(f.options.statePath, 'utf8'));
  state.records[notificationId('inflight', 'run-1')].chat.status = 'sending';
  await writeFile(f.options.statePath, JSON.stringify(state));
  await f.restart({ verifyChat: async () => null });
  await f.outbox.tick();
  assert.equal(f.delivered.length, 1);
  assert.equal(f.outbox.snapshot().counts.uncertain, 1);
  await f.outbox.retry(notificationId('inflight', 'run-1'));
  await f.outbox.tick();
  assert.equal(f.delivered.length, 1);
  f.advance();
  await f.restart({ verifyChat: async () => true });
  await f.outbox.tick();
  assert.equal(f.delivered.length, 1);
  assert.equal(f.outbox.snapshot().counts.sent, 1);
});

test('an authoritative absence receipt permits retry with the same message id', async t => {
  let calls = 0;
  const ids = [];
  const f = await fixture(t, { deliverChat: async row => {
    ids.push(row.id);
    if (++calls === 1) throw new Error('connection lost before enqueue');
    return { accepted: true };
  }, verifyChat: async () => false });
  await f.outbox.tick();
  f.setTasks([settled('absent')]);
  await f.outbox.tick();
  f.advance();
  await f.outbox.tick();
  assert.equal(calls, 2);
  assert.equal(new Set(ids).size, 1);
  assert.equal(f.outbox.snapshot().counts.sent, 1);
});

test('a stalled receipt query times out and does not block notifications for other tasks', async t => {
  const sent = [];
  let querySignal;
  const f = await fixture(t, {
    deliveryTimeoutMs: 20,
    deliverChat: async row => {
      if (row.taskId === 'unknown') throw new Error('connection lost after admission');
      sent.push(row.taskId);
      return { accepted: true };
    },
    verifyChat: async (_row, { signal }) => {
      querySignal = signal;
      return new Promise(() => {}); // Simulate an unresponsive SDK call.
    },
  });
  await f.outbox.tick();
  f.setTasks([settled('unknown')]);
  await f.outbox.tick();
  f.advance();
  f.setTasks([settled('unknown'), settled('other-task')]);
  const keepAlive = setInterval(() => {}, 100);
  try { await f.outbox.tick(); } finally { clearInterval(keepAlive); }
  assert.equal(querySignal.aborted, true);
  assert.deepEqual(sent, ['other-task']);
  assert.equal(f.outbox.snapshot().counts.uncertain, 1);
  assert.match(f.outbox.snapshot().records.find(row => row.taskId === 'unknown').chat.lastError, /timed out/);
});

test('push failures have an independent retry queue, limit and recovery; accepted chat is not resent', async t => {
  let pushFails = true;
  let pushCalls = 0;
  const f = await fixture(t, { maxAttempts: 2, deliverPush: async () => {
    pushCalls++;
    if (pushFails) throw new Error('notification endpoint unavailable');
    return { confirmed: true };
  } });
  await f.outbox.tick();
  f.setTasks([settled('push')]);
  await f.outbox.tick();
  f.advance(); await f.outbox.tick();
  f.advance(); await f.outbox.tick();
  assert.equal(f.outbox.snapshot().counts.failed, 1);
  assert.equal(f.delivered.length, 1);
  assert.equal(pushCalls, 2);
  pushFails = false;
  await f.outbox.retry(notificationId('push', 'run-1'), 'push');
  await f.outbox.tick();
  assert.equal(pushCalls, 3);
  assert.equal(f.delivered.length, 1);
  assert.equal(f.outbox.snapshot().counts.sent, 2);
});

test('failure/cancellation route to their recorded owner, never an unrelated UI session', async t => {
  const pushes = [];
  const f = await fixture(t, { deliverPush: async row => { pushes.push(row); return { accepted: true }; } });
  await f.outbox.tick();
  f.setTasks([task('bound')]);
  await f.outbox.tick();
  f.setTasks([
    settled('bound', 'failed', { initiatedBy: 'changed-supervisor', error: 'test failure' }),
    settled('cancelled', 'cancelled'),
    settled('ui', 'succeeded', { initiatedBy: undefined }),
    settled('self', 'succeeded', { initiatedBy: 'worker' }),
    settled('external', 'succeeded', { external: true }),
  ]);
  await f.outbox.tick();
  assert.deepEqual(f.delivered.map(x => [x.taskId, x.supervisorSessionId, x.result]), [
    ['bound', 'supervisor', 'failed'], ['cancelled', 'supervisor', 'cancelled'],
  ]);
  assert.equal(pushes.length, 4);
  assert.equal(f.outbox.snapshot().records.find(x => x.taskId === 'ui').chat.reason, 'no-supervisor-binding');
});

test('corrupt state fails visibly instead of deleting receipts and replaying notifications', async t => {
  const f = await fixture(t);
  await f.outbox.tick();
  await writeFile(f.options.statePath, '{incomplete');
  await assert.rejects(() => f.restart(), SyntaxError);
  assert.equal(await readFile(f.options.statePath, 'utf8'), '{incomplete');
});
