import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, cp, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Task } from '@a2a-js/sdk';
import { openWorkLedger } from './ledger.mjs';
import type { DispatchRecord, ExecutionRecord, RecordOfWork, WorkLedger, WorkRequest, WorkerRoute } from './types.mjs';

const hash = (id: string): string => `${createHash('sha256').update(id).digest('hex')}.json`;
const route: WorkerRoute = { id: 'route-1', description: 'worker', provider: 'p', model: 'm' };
const work: WorkRequest = { prompt: 'do it', cwd: '/tmp', worker: 'route-1', artifacts: [] };
const execution = (id: string, extra: Partial<ExecutionRecord> = {}): ExecutionRecord => ({
  kind: 'execution', id, principal: 'owner', messageId: `msg-${id}`, contextId: 'ctx',
  work, sessionId: 'source-session', requestId: `req-${id}`, route, state: 'submitted',
  admitted: true, cancelRequested: false, artifacts: [], createdAt: 10, updatedAt: 10, revision: 1, ...extra,
});
const dispatch = (id: string, extra: Partial<DispatchRecord> = {}): DispatchRecord => ({
  kind: 'dispatch', id, ownerSessionId: 'owner-session', device: 'work', work,
  messageId: `msg-${id}`, state: 'submitted', cancelRequested: false, callback: 'pending',
  createdAt: 10, updatedAt: 10, revision: 1, ...extra,
});
const remoteTask = (id = 'remote-1', bytes = Buffer.from([0, 1, 2, 255])): Task => Task.fromJSON({
  id,
  contextId: 'ctx',
  status: { state: 'TASK_STATE_WORKING', timestamp: '2026-01-01T00:00:00.000Z' },
  artifacts: [{
    artifactId: 'artifact-1',
    name: 'blob',
    parts: [{ raw: bytes.toString('base64'), mediaType: 'application/octet-stream' }],
  }],
});
async function tempDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'work-ledger-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
function freezeNow(t: TestContext, initial = 1000): (value: number) => void {
  let now = initial;
  const real = Date.now;
  Date.now = () => now;
  t.after(() => { Date.now = real; });
  return value => { now = value; };
}
function mustGet(ledger: WorkLedger, id: string): RecordOfWork {
  const row = ledger.get(id);
  assert.ok(row, `missing record ${id}`);
  return row;
}
function mustDispatch(ledger: WorkLedger, id: string): DispatchRecord {
  const row = mustGet(ledger, id);
  assert.equal(row.kind, 'dispatch');
  return row as DispatchRecord;
}
function rawContent(task: Task): { $case: 'raw'; value: Buffer } {
  const content = task.artifacts[0]?.parts[0]?.content;
  if (content?.$case !== 'raw') assert.fail('expected raw artifact content');
  return content;
}

test('records persist independently, reopen from disk, and return copies', async t => {
  const dir = await tempDir(t);
  await chmod(dir, 0o755);
  const setNow = freezeNow(t, 5000);
  const ledger = openWorkLedger(dir);
  const early = openWorkLedger(dir);
  assert.notEqual(early, ledger, 'every open loads a fresh ledger instance');
  assert.equal(early.list().length, 0);
  const inserted = ledger.insert(execution('exec-1'));
  assert.deepEqual(inserted, execution('exec-1', { updatedAt: 5000 }));
  ledger.insert(dispatch('dispatch-1'));
  setNow(6000);
  const updated = ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, state: 'working', updatedAt: 20, revision: 99 }));
  assert.equal(updated.revision, 2, 'ledger owns the revision increment');
  assert.equal(updated.updatedAt, 6000, 'ledger owns updatedAt');
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  assert.equal((await stat(join(dir, hash('exec-1')))).mode & 0o777, 0o600);
  assert.equal((await stat(join(dir, hash('dispatch-1')))).mode & 0o777, 0o600);

  const reopened = openWorkLedger(dir);
  assert.notEqual(reopened, ledger, 'reopening the same directory creates a new instance');
  assert.deepEqual(mustGet(reopened, 'exec-1'), mustGet(ledger, 'exec-1'));
  assert.equal(reopened.list().length, 2);
  const copy = join(await tempDir(t), 'reopened');
  await cp(dir, copy, { recursive: true });
  assert.deepEqual(mustGet(openWorkLedger(copy), 'exec-1'), mustGet(ledger, 'exec-1'));

  const read = mustGet(ledger, 'exec-1');
  read.state = 'failed';
  read.work.artifacts.push('tampered');
  assert.equal(mustGet(ledger, 'exec-1').state, 'working');
  const listed = ledger.list();
  listed[0].state = 'failed';
  assert.notEqual(ledger.list()[0].state, 'failed');
  await rm(join(dir, hash('exec-1')));
  assert.equal(mustGet(ledger, 'exec-1').state, 'working');
  assert.equal(ledger.list().length, 2);
});

test('insert is idempotent only for identical content and updates keep identities', async t => {
  const dir = await tempDir(t);
  freezeNow(t, 1000);
  const ledger = openWorkLedger(dir);
  ledger.insert(execution('exec-1'));
  assert.deepEqual(ledger.insert(execution('exec-1')), mustGet(ledger, 'exec-1'));
  assert.throws(() => ledger.insert(execution('exec-1', { state: 'working' })), /already exists with different content/);

  ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, executionSessionId: 'exec-session-1' }));
  assert.equal((mustGet(ledger, 'exec-1') as ExecutionRecord).executionSessionId, 'exec-session-1');
  assert.throws(() => ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, executionSessionId: 'exec-session-2' })), /executionSessionId is immutable/);
  assert.throws(() => ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, work: { ...previous.work, prompt: 'other' } })), /field work is immutable/);
  assert.throws(() => ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, route: { ...previous.route, model: 'other' } })), /field route is immutable/);
  assert.throws(() => ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, sessionId: 'other-session' })), /field sessionId is immutable/);
  assert.throws(() => ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, createdAt: 99 })), /field createdAt is immutable/);
  assert.equal(mustGet(ledger, 'exec-1').revision, 2, 'failed updates do not commit');
  assert.equal(mustGet(ledger, 'exec-1').updatedAt, 1001);
  assert.equal(JSON.parse(await readFile(join(dir, hash('exec-1')), 'utf8')).revision, 2);

  ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, state: 'completed', updatedAt: 30 }));
  assert.equal(mustGet(ledger, 'exec-1').updatedAt, 1002);
  assert.throws(
    () => ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, observationError: 'late', state: 'failed' })),
    /terminal/,
  );
  const observed = ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, observationError: 'late', updatedAt: 40 }));
  assert.equal(observed.state, 'completed');
  assert.equal(observed.observationError, 'late');
  assert.equal(observed.revision, 4);
  assert.equal(observed.updatedAt, 1003);
});

test('insert accepts revision 0 or 1 and rejects other revisions', async t => {
  const dir = await tempDir(t);
  const setNow = freezeNow(t, 2000);
  const ledger = openWorkLedger(dir);
  const zero = ledger.insert(execution('exec-1', { revision: 0 }));
  assert.equal(zero.revision, 1);
  assert.equal(zero.updatedAt, 2000);
  const one = ledger.insert(execution('exec-2', { revision: 1 }));
  assert.equal(one.revision, 1);
  assert.equal(one.updatedAt, 2000);
  assert.throws(() => ledger.insert(execution('exec-3', { revision: 2 })), /revision must be 0 or 1/);
  assert.throws(() => ledger.insert(execution('exec-4', { revision: -1 })), /revision must be 0 or 1/);
  assert.equal(ledger.list().length, 2);

  setNow(3000);
  const duplicate = ledger.insert(execution('exec-1', { revision: 0 }));
  assert.equal(duplicate.revision, 1);
  assert.equal(duplicate.updatedAt, 2000, 'identical inserts do not rewrite the record');
  assert.equal(JSON.parse(await readFile(join(dir, hash('exec-1')), 'utf8')).updatedAt, 2000);
});

test('update ignores caller metadata and treats metadata-only edits as no-ops', async t => {
  const dir = await tempDir(t);
  const setNow = freezeNow(t, 1000);
  const ledger = openWorkLedger(dir);
  const events: RecordOfWork[] = [];
  ledger.subscribe(row => events.push(row));
  ledger.insert(execution('exec-1'));
  setNow(4000);

  const noop = ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, revision: 99, updatedAt: 20 }));
  assert.equal(noop.revision, 1);
  assert.equal(noop.updatedAt, 1000);
  assert.deepEqual(mustGet(ledger, 'exec-1'), noop);
  assert.equal(events.length, 1, 'metadata-only update does not publish');
  const onDisk = JSON.parse(await readFile(join(dir, hash('exec-1')), 'utf8'));
  assert.equal(onDisk.revision, 1);
  assert.equal(onDisk.updatedAt, 1000);

  const working = ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, state: 'working', revision: 42, updatedAt: 1 }));
  assert.equal(working.revision, 2);
  assert.equal(working.updatedAt, 4000);
  const completed = ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, state: 'completed' }));
  assert.equal(completed.revision, 3);
  assert.equal(completed.updatedAt, 4001, 'updatedAt advances even when Date.now does not');
  assert.deepEqual(events.map(row => row.state), ['submitted', 'working', 'completed']);
});

test('execution state and terminal fields stay immutable', async t => {
  const dir = await tempDir(t);
  freezeNow(t, 1000);
  const ledger = openWorkLedger(dir);
  ledger.insert(execution('exec-1'));
  assert.throws(() => ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, admitted: false })), /admitted cannot revert/);
  ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, cancelRequested: true }));
  assert.throws(() => ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, cancelRequested: false })), /cancelRequested cannot revert/);
  ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, state: 'working' }));
  assert.throws(() => ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, state: 'submitted' })), /state cannot regress/);

  const terminal = ledger.update<ExecutionRecord>('exec-1', previous => ({
    ...previous,
    state: 'completed',
    summary: 'done',
    reason: 'ok',
    artifacts: [{ path: '/tmp/a', base64: 'YQ==' }],
  }));
  assert.equal(terminal.summary, 'done');
  assert.equal(terminal.reason, 'ok');
  assert.deepEqual(terminal.artifacts, [{ path: '/tmp/a', base64: 'YQ==' }]);
  assert.throws(() => ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, summary: 'other' })), /terminal/);
  assert.throws(() => ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, reason: 'other' })), /terminal/);
  assert.throws(() => ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, artifacts: [{ path: '/tmp/b' }] })), /terminal/);
  assert.throws(() => ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, state: 'failed' })), /terminal/);
  const observed = ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, observationError: 'late' }));
  assert.equal(observed.state, 'completed');
  assert.equal(observed.summary, 'done');
  assert.equal(observed.observationError, 'late');
});

test('dispatch state, callback, cancel, and remote identity cannot regress', async t => {
  const dir = await tempDir(t);
  freezeNow(t, 1000);
  const ledger = openWorkLedger(dir);
  ledger.insert(dispatch('dispatch-1'));
  ledger.update<DispatchRecord>('dispatch-1', previous => ({ ...previous, cancelRequested: true }));
  assert.throws(() => ledger.update<DispatchRecord>('dispatch-1', previous => ({ ...previous, cancelRequested: false })), /cancelRequested cannot revert/);
  ledger.update<DispatchRecord>('dispatch-1', previous => ({ ...previous, state: 'working' }));
  assert.throws(() => ledger.update<DispatchRecord>('dispatch-1', previous => ({ ...previous, state: 'submitted' })), /state cannot regress/);
  ledger.update<DispatchRecord>('dispatch-1', previous => ({ ...previous, remoteTaskId: 'remote-1' }));
  assert.throws(() => ledger.update<DispatchRecord>('dispatch-1', previous => ({ ...previous, remoteTaskId: 'remote-2' })), /remoteTaskId is immutable/);
  ledger.update<DispatchRecord>('dispatch-1', previous => ({ ...previous, state: 'completed' }));
  ledger.update<DispatchRecord>('dispatch-1', previous => ({ ...previous, callback: 'delivered', observationError: 'late recovery' }));
  assert.throws(() => ledger.update<DispatchRecord>('dispatch-1', previous => ({ ...previous, callback: 'pending' })), /callback cannot revert/);
  assert.equal(mustDispatch(ledger, 'dispatch-1').callback, 'delivered');
  assert.equal(mustDispatch(ledger, 'dispatch-1').observationError, 'late recovery');
});

test('dispatch remote tasks retain raw bytes across persistence and copies', async t => {
  const dir = await tempDir(t);
  const ledger = openWorkLedger(dir);
  const expected = Buffer.from([0, 1, 2, 255]);
  ledger.insert(dispatch('dispatch-1', { remoteTask: remoteTask('remote-1', expected) }));

  const stored = mustDispatch(ledger, 'dispatch-1');
  assert.ok(stored.remoteTask);
  const raw = rawContent(stored.remoteTask).value;
  assert.ok(Buffer.isBuffer(raw));
  assert.deepEqual(raw, expected);
  assert.equal(
    createHash('sha256').update(raw).digest('hex'),
    createHash('sha256').update(expected).digest('hex'),
  );
  const onDisk = JSON.parse(await readFile(join(dir, hash('dispatch-1')), 'utf8'));
  assert.equal(typeof onDisk.remoteTask.artifacts[0].parts[0].raw, 'string');
  assert.equal(onDisk.remoteTask.artifacts[0].parts[0].raw, expected.toString('base64'));
  assert.notEqual(onDisk.remoteTask.artifacts[0].parts[0].raw?.type, 'Buffer');

  const reopened = openWorkLedger(dir);
  const reopenedStored = mustDispatch(reopened, 'dispatch-1');
  assert.ok(reopenedStored.remoteTask);
  const reopenedRaw = rawContent(reopenedStored.remoteTask).value;
  assert.ok(Buffer.isBuffer(reopenedRaw));
  assert.deepEqual(reopenedRaw, expected);

  const copy = mustDispatch(ledger, 'dispatch-1');
  assert.ok(copy.remoteTask);
  copy.remoteTask.id = 'changed';
  rawContent(copy.remoteTask).value[0] = 9;
  const afterRead = mustDispatch(ledger, 'dispatch-1');
  assert.ok(afterRead.remoteTask);
  assert.equal(afterRead.remoteTask.id, 'remote-1');
  assert.deepEqual(rawContent(afterRead.remoteTask).value, expected);

  assert.throws(() => ledger.update<DispatchRecord>('dispatch-1', previous => {
    assert.ok(previous.remoteTask);
    previous.remoteTask.id = 'mutated';
    rawContent(previous.remoteTask).value[0] = 9;
    throw new Error('abort update');
  }), /abort update/);
  const afterRejected = mustDispatch(ledger, 'dispatch-1');
  assert.ok(afterRejected.remoteTask);
  assert.equal(afterRejected.remoteTask.id, 'remote-1');
  assert.deepEqual(rawContent(afterRejected.remoteTask).value, expected);
});

test('listeners run only after persistence and their failures are isolated', async t => {
  const dir = await tempDir(t);
  freezeNow(t, 1000);
  const ledger = openWorkLedger(dir);
  const events: string[] = [];
  ledger.subscribe(() => {
    throw new Error('broken listener');
  });
  ledger.subscribe(row => events.push(row.state));
  ledger.insert(execution('exec-1'));
  ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, revision: 99, updatedAt: 20 }));
  assert.deepEqual(events, ['submitted']);
  ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, state: 'working' }));
  assert.deepEqual(events, ['submitted', 'working']);
  assert.equal(JSON.parse(await readFile(join(dir, hash('exec-1')), 'utf8')).state, 'working');
  const unsubscribe = ledger.subscribe(() => events.push('unsubscribed'));
  unsubscribe();
  ledger.update<ExecutionRecord>('exec-1', previous => ({ ...previous, state: 'completed' }));
  assert.deepEqual(events, ['submitted', 'working', 'completed']);
});

test('corrupt records, invalid schema, and symlinks fail loudly on open', async t => {
  const badJson = await tempDir(t);
  await writeFile(join(badJson, hash('exec-1')), '{not json');
  assert.throws(() => openWorkLedger(badJson), /not valid JSON/);

  const invalid = await tempDir(t);
  await writeFile(join(invalid, hash('exec-1')), JSON.stringify({ ...execution('exec-1'), state: 'unexpected' }));
  assert.throws(() => openWorkLedger(invalid), /state is not a known work state/);

  const wrongName = await tempDir(t);
  await writeFile(join(wrongName, hash('exec-1')), JSON.stringify(execution('exec-2')));
  assert.throws(() => openWorkLedger(wrongName), /does not match record id/);

  const badRemote = await tempDir(t);
  await writeFile(
    join(badRemote, hash('dispatch-1')),
    JSON.stringify({ ...dispatch('dispatch-1'), remoteTask: { id: 'remote-1', status: { state: 'TASK_STATE_NOPE' } } }),
  );
  assert.throws(() => openWorkLedger(badRemote), /remoteTask\.status\.state is not a known task state/);

  const linked = await tempDir(t);
  const target = join(await tempDir(t), 'outside.json');
  await writeFile(target, JSON.stringify(execution('exec-1')));
  await symlink(target, join(linked, hash('exec-1')));
  assert.throws(() => openWorkLedger(linked), /symbolic link/);

  const linkedDir = join(await tempDir(t), 'link');
  await symlink(await tempDir(t), linkedDir);
  assert.throws(() => openWorkLedger(linkedDir), /symbolic link/);
});
