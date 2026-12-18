import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openWorkLedger } from './ledger.mjs';
import { ExecutionController, receiptOf, type NativeExecutor, type NativeEvent } from './execution.mjs';
import { DispatchCoordinator, artifactChecks, dispatchSummary } from './coordinator.mjs';
import { taskOf } from './protocol.mjs';
import type { ExecutionRecord, PeerClient } from './types.mjs';

const route = { id: 'flash', description: 'test route', provider: 'p', model: 'm' };
async function until<T>(read: () => T | undefined, timeout = 3000): Promise<T> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = read();
    if (value !== undefined) return value;
    await delay(5);
  }
  throw new Error('Expected persisted state was not reached');
}
async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dispatch-controller-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

class FakeNative implements NativeExecutor {
  readonly histories = new Map<string, NativeEvent[]>();
  readonly running = new Set<string>();
  prompts = 0;
  changed = (_id: string) => {};
  readonly cwd: string;
  constructor(cwd: string) { this.cwd = cwd; }
  async observe(id: string) { const events = this.histories.get(id); return events ? { cwd: this.cwd, events: structuredClone(events), running: this.running.has(id) } : null; }
  async prepare(row: ExecutionRecord) { this.histories.set(row.sessionId, []); return row.sessionId; }
  append(id: string, type: string, data: NativeEvent['data']) {
    const log = this.histories.get(id)!;
    log.push({ type, seq: log.length, data });
    this.changed(id);
  }
  async prompt(row: ExecutionRecord) {
    const id = row.executionSessionId!;
    this.prompts++;
    this.running.add(id);
    const message = { id: row.requestId, source: { kind: 'user', rpcId: row.requestId } };
    this.append(id, 'agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [message] });
    this.append(id, 'turn/start', { turn: 1 });
    this.append(id, 'agent/inbox/spliced', { target: 'next-turn', start: 0, removedCount: 1, inserted: [] });
    this.append(id, 'user/message', message);
  }
  finish(id: string, outcome = 'completed') {
    this.append(id, 'assistant/message', { turn: 1, message: { content: [{ type: 'text', text: 'worker result' }] } });
    this.append(id, 'turn/end', { turn: 1, reason: { kind: outcome } });
    this.running.delete(id);
    this.changed(id);
  }
  async cancel(id: string) { this.finish(id, 'aborted'); }
  async resumePending() {}
}

function peer(service: ExecutionController): PeerClient {
  return {
    async send(messageId, work) { return taskOf(await service.submit('home', messageId, undefined, work)); },
    async get(id) { const row = service.get('home', id); assert.ok(row); return taskOf(row); },
    async cancel(id) { return taskOf(await service.cancel('home', id)); },
    async *subscribe(id, signal) { for await (const row of service.subscribe('home', id, signal)) yield taskOf(row); },
  };
}

test('a lost SendMessage response and both host restarts preserve one execution and a callback receipt', async t => {
  const root = await fixture(t);
  const senderDir = join(root, 'sender'), receiverDir = join(root, 'receiver');
  const native = new FakeNative(root);
  const work = { cwd: root, worker: 'flash', prompt: 'test', artifacts: ['result.txt'] };
  await writeFile(join(root, 'result.txt'), 'dispatch evidence');
  let receiverLife = new AbortController();
  let receiver = new ExecutionController({ ledger: openWorkLedger(receiverDir), native, roots: [root], workers: [route], signal: receiverLife.signal, log: () => {}, retryMs: 10 });
  native.changed = id => receiver.sessionChanged(id);
  let senderLife = new AbortController();
  let senderLedger = openWorkLedger(senderDir);
  let sends = 0, callbacks = 0;
  const faulty: PeerClient = { ...peer(receiver), async send(messageId, request, signal) { sends++; await peer(receiver).send(messageId, request, signal); throw new Error('lost response'); } };
  let sender = new DispatchCoordinator({ ledger: senderLedger, peer: () => faulty, signal: senderLife.signal, deliver: async () => { callbacks++; }, log: () => {}, retryMs: 100 });
  t.after(async () => { senderLife.abort(); receiverLife.abort(); await Promise.all([sender.close(), receiver.close()]); });
  const submitted = sender.submit('owner', 'tool-call-1', 'work', work);
  const execution = await until(() => receiver.list('home').find(row => row.state === 'working'));
  await until(() => sender.get('owner', submitted.id)?.observationError);
  assert.equal(native.prompts, 1);
  assert.equal(sends, 1);
  assert.equal(sender.get('owner', submitted.id)?.state, 'submitted');
  assert.equal(receiver.get('another-peer', execution.id), undefined);
  receiverLife.abort(); senderLife.abort(); await Promise.all([receiver.close(), sender.close()]);
  receiverLife = new AbortController(); senderLife = new AbortController();
  receiver = new ExecutionController({ ledger: openWorkLedger(receiverDir), native, roots: [root], workers: [route], signal: receiverLife.signal, log: () => {}, retryMs: 10 });
  native.changed = id => receiver.sessionChanged(id);
  receiver.recover();
  senderLedger = openWorkLedger(senderDir);
  let ownerAvailable = false;
  sender = new DispatchCoordinator({ ledger: senderLedger, peer: () => peer(receiver), signal: senderLife.signal, deliver: async () => { if (!ownerAvailable) throw new Error('owner unavailable'); callbacks++; }, log: () => {}, retryMs: 10 });
  sender.recover();
  await until(() => sender.get('owner', submitted.id)?.state === 'working' ? true : undefined);
  assert.equal(native.prompts, 1, 'recovery never prompts a second worker');
  const reorderedWork = { artifacts: work.artifacts, prompt: work.prompt, worker: work.worker, cwd: work.cwd };
  assert.equal(sender.submit('owner', 'tool-call-1', 'work', reorderedWork).id, submitted.id);
  assert.equal((await receiver.submit('home', execution.messageId, execution.contextId, reorderedWork)).id, execution.id);
  assert.throws(() => sender.submit('owner', 'tool-call-1', 'work', { ...work, prompt: 'different work' }), /different work/);
  await assert.rejects(receiver.submit('home', execution.messageId, execution.contextId, { ...work, prompt: 'different work' }), /another request/);
  assert.equal(native.prompts, 1, 'identical retries keep the original execution');
  native.finish(execution.executionSessionId!);
  const settled = await until(() => { const row = sender.get('owner', submitted.id); return row?.callback === 'deferred' ? row : undefined; });
  assert.equal(settled.state, 'completed');
  assert.equal(settled.remoteTaskId, execution.id);
  assert.equal(artifactChecks(settled.remoteTask)[0].result, 'sha256-verified');
  assert.equal(dispatchSummary(settled).acceptance, 'awaiting_acceptance');
  ownerAvailable = true;
  sender.ownerAvailable('owner');
  await until(() => sender.get('owner', submitted.id)?.callback === 'delivered' ? true : undefined);
  assert.equal(callbacks, 1);
  const reopened = openWorkLedger(senderDir).get(submitted.id);
  assert.equal(reopened?.kind === 'dispatch' && reopened.callback, 'delivered');
  assert.equal(reopened?.kind === 'dispatch' && artifactChecks(reopened.remoteTask)[0].result, 'sha256-verified');
});

test('outbound dispatch applies the existing credential guard before persistence and delivery', async t => {
  const root = await fixture(t);
  const life = new AbortController();
  const native = new FakeNative(root);
  const receiver = new ExecutionController({ ledger: openWorkLedger(join(root, 'receiver')), native, roots: [root], workers: [route], signal: life.signal, log: () => {} });
  native.changed = id => receiver.sessionChanged(id);
  const senderLedger = openWorkLedger(join(root, 'sender'));
  const sender = new DispatchCoordinator({ ledger: senderLedger, peer: () => peer(receiver), signal: life.signal, deliver: async () => {}, log: () => {} });
  t.after(async () => { life.abort(); await Promise.all([sender.close(), receiver.close()]); });
  const work = { cwd: root, worker: 'flash', artifacts: [] };
  assert.throws(() => sender.submit('owner', 'placeholder', 'work', { ...work, prompt: 'Run {{MISSING_VALUE}}' }), /unresolved template placeholder/);
  assert.equal(senderLedger.list().length, 0);
  const row = sender.submit('owner', 'request', 'work', { ...work, prompt: 'Inspect Bearer synthetic-example-token123' });
  assert.equal(row.work.prompt, 'Inspect Bearer [redacted:bearer-token]');
  const remote = await until(() => receiver.list('home')[0]);
  assert.equal(remote.work.prompt, row.work.prompt);
});

test('settlement follows the requested turn, not an old turn or cancelled inbox claim', () => {
  const events: NativeEvent[] = [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'user/message', data: { source: { kind: 'user', rpcId: 'other' } } },
    { seq: 2, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    { seq: 3, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, inserted: [{ source: { kind: 'user', rpcId: 'request' } }] } },
  ];
  const queued = receiptOf(events, 'request');
  assert.equal(queued.queued, true);
  assert.equal(queued.ending, undefined);
  const canceled = receiptOf([...events, { seq: 4, type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, inserted: [], removedCount: 1, outcome: 'canceled' } }], 'request');
  assert.equal(canceled.canceled, true);
  assert.equal(canceled.consumed, false);
});

test('a boot-recovery turn is attributed to the original native request', () => {
  const receipt = receiptOf([
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'user/message', data: { source: { kind: 'user', rpcId: 'request' } } },
    { seq: 2, type: 'turn/end', data: { turn: 1, reason: { kind: 'interrupted' } } },
    { seq: 3, type: 'turn/start', data: { turn: 2 } },
    { seq: 4, type: 'user/message', data: { source: { kind: 'boot-recovery', humanSeq: 1 } } },
    { seq: 5, type: 'assistant/message', data: { turn: 2, message: { content: [{ type: 'text', text: 'resumed' }] } } },
    { seq: 6, type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } },
  ], 'request');
  assert.equal(receipt.ending, 'completed');
  assert.equal(receipt.summary, 'resumed');
});
