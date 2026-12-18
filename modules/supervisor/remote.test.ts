import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, mkdir, realpath, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createRemoteBridge, settledRequest } from './remote.mjs';

const event = (seq, type, data = {}) => ({ type: 'event', event: { seq, time: seq * 1000, type, data } });
const user = (seq, id) => event(seq, 'user/message', { source: { rpcId: id }, content: [{ type: 'text', text: id }] });
const end = (seq, reason = 'completed') => event(seq, 'turn/end', { reason: { kind: reason } });
const answer = (seq, text) => event(seq, 'assistant/message', { message: { role: 'assistant', content: [{ type: 'text', text }] } });
const machine = { id: 'mac', label: 'Mac', sshHost: 'mac', port: 3085, dshHome: '/lab', workspaceRoots: ['/lab/workspace'] };

function fakeRunner(handler) {
  const calls = [];
  const execute = async (binary, args, source) => {
    assert.equal(binary, 'ssh');
    assert.deepEqual(args, ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ConnectionAttempts=1', 'mac', 'python3 -']);
    const encoded = source.match(/REQUEST=json.loads\(base64.b64decode\('([^']+)'\)\)/)[1];
    const request = JSON.parse(Buffer.from(encoded, 'base64').toString());
    calls.push(request);
    return JSON.stringify({ ok: true, value: await handler(request) });
  };
  return { execute, calls };
}

async function tempState(t) {
  // Canonicalize: macOS tmpdir() returns /var/folders/... while the real
  // path is /private/var/folders/..., so an uncanonicalized root makes
  // every cwd comparison in this file platform-dependent.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-remote-test-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  return join(root, 'remote.json');
}

test('completion requires the exact user request and a later end event', () => {
  const records = [user(1, 'old'), answer(2, 'old answer'), end(3), user(4, 'new'), answer(5, 'new answer')];
  assert.deepEqual(settledRequest(records, 'missing'), { startedSeq: null });
  assert.deepEqual(settledRequest(records, 'new'), { startedSeq: 4 });
  assert.deepEqual(settledRequest([...records, end(6)], 'new'), { startedSeq: 4, endedSeq: 6, endedAt: 6000, result: 'succeeded', summary: 'new answer', reason: 'completed' });
  assert.equal(settledRequest([...records, end(6, 'cancelled')], 'new').result, 'cancelled');
  assert.equal(settledRequest([...records, end(6, 'aborted')], 'new').result, 'cancelled');
  assert.equal(settledRequest([...records, end(6, 'error')], 'new').result, 'failed');
  assert.equal(settledRequest([...records, end(6)], 'new', 4).startedSeq, null);
});

test('device configuration rejects shell arguments and unbounded workspace roots', () => {
  for (const override of [{ sshHost: 'mac;echo nope' }, { sshHost: '-oProxyCommand=bad' }, { workspaceRoots: ['/lab/..'] }, { workspaceRoots: [] }, { transport: 'shell' }, { transport: 'wsl', wslDistribution: 'Ubuntu & whoami' }, { transport: 'wsl', wslDistribution: '-d' }, { transport: 'wsl' }]) {
    assert.throws(() => createRemoteBridge({ remoteMachines: [{ ...machine, ...override }] }), { code: 'configuration' });
  }
});

test('Windows devices use only the configured WSL distribution and fixed helper command', async () => {
  const bridge = createRemoteBridge({ remoteMachines: [{ ...machine, transport: 'wsl', wslDistribution: 'Ubuntu-24.04' }] }, { execute: async (binary, args, source) => {
    assert.equal(binary, 'ssh');
    assert.equal(args.at(-1), 'wsl.exe -d Ubuntu-24.04 --exec python3 -');
    assert.equal(args.at(-2), 'mac');
    assert.ok(source.includes('REQUEST=json.loads'));
    return JSON.stringify({ ok: true, value: { sessions: [] } });
  } });
  const [device] = await bridge.list();
  assert.equal(device.online, true);
  assert.deepEqual(device.workspaceRoots, ['/lab/workspace']);
});

test('session creation persists its identity, rejects changed directories, and never duplicates after restart', async t => {
  const statePath = await tempState(t);
  await writeFile(statePath, JSON.stringify({ version: 1, tasks: [] })); // Previous plugin state has no creation ledger.
  const fake = fakeRunner(async request => ({ sessionId: request.sessionId, cwd: request.cwd }));
  const settings = { remoteMachines: [machine], remoteStatePath: statePath };
  const options = { requestId: 'create-once', supervisorSessionId: 'parent' };
  const bridge = createRemoteBridge(settings, fake);
  const results = await Promise.all([bridge.create('mac', '/lab/workspace', options), bridge.create('mac', '/lab/workspace', options)]);
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].action, 'create');
  assert.match(results[0].sessionId, /^session-[0-9a-f-]{36}$/);
  assert.equal(results[0].accepted, true);
  assert.equal(results[1].duplicate, true);
  const restarted = createRemoteBridge(settings, fake);
  const duplicate = await restarted.create('mac', '/lab/workspace', options);
  assert.equal(duplicate.sessionId, results[0].sessionId); assert.equal(duplicate.accepted, true); assert.equal(duplicate.duplicate, true);
  await assert.rejects(restarted.create('mac', '/lab/workspace/another', options), { code: 'request_conflict' });
  await assert.rejects(restarted.create('mac', '/lab/workspace', { ...options, supervisorSessionId: 'another' }), { code: 'request_conflict' });
  await assert.rejects(restarted.create('mac', '/lab/workspace/../../outside', { ...options, requestId: 'bad-path' }), { code: 'workspace_not_allowed' });
  await assert.rejects(restarted.create('mac', '/lab/workspace-suffix', { ...options, requestId: 'bad-prefix' }), { code: 'workspace_not_allowed' });
  assert.equal(fake.calls.length, 1);
  assert.equal(JSON.parse(await readFile(statePath)).creations.length, 1);
});

test('ambiguous create is reconciled by reads only, including when no session exists', async t => {
  const statePath = await tempState(t);
  let found = false;
  const fake = fakeRunner(async request => {
    if (request.action === 'create') throw Object.assign(new Error('Reply lost'), { code: 'timeout' });
    assert.equal(request.action, 'status'); assert.equal(request.expectedCwd, '/lab/workspace');
    if (!found) throw Object.assign(new Error('Not found'), { code: 'session_not_allowed' });
    return { session: { sessionId: request.sessionId, cwd: request.expectedCwd } };
  });
  const settings = { remoteMachines: [machine], remoteStatePath: statePath };
  const options = { requestId: 'create-uncertain', supervisorSessionId: 'parent' };
  await assert.rejects(createRemoteBridge(settings, fake).create('mac', '/lab/workspace', options), { code: 'timeout' });
  const crashState = JSON.parse(await readFile(statePath)); crashState.creations[0].delivery = 'sending'; await writeFile(statePath, JSON.stringify(crashState));
  const restarted = createRemoteBridge(settings, fake);
  assert.equal((await restarted.create('mac', '/lab/workspace', options)).delivery, 'unknown');
  found = true;
  const recovered = await restarted.create('mac', '/lab/workspace', options);
  assert.equal(recovered.accepted, true); assert.equal(recovered.duplicate, true);
  assert.equal(fake.calls.filter(call => call.action === 'create').length, 1);
});

test('offline reads return no stale sessions and read-only machines cannot send', async () => {
  const bridge = createRemoteBridge({ remoteMachines: [{ ...machine, readOnly: true }] }, { execute: async () => { throw Object.assign(new Error('Unavailable'), { code: 'timeout' }); } });
  const [device] = await bridge.list();
  assert.equal(device.online, false); assert.equal(device.error.code, 'timeout'); assert.deepEqual(device.sessions, []);
  await assert.rejects(bridge.prompt('mac', 's1', 'run', { supervisorSessionId: 'parent' }), { code: 'read_only' });
  await assert.rejects(bridge.status('unknown', 's1'), { code: 'device_not_allowed' });
});

test('concurrent duplicate send, durable restart, and callback match only the new request', async t => {
  const statePath = await tempState(t);
  let records = [user(1, 'old'), end(2)];
  const fake = fakeRunner(async request => {
    if (request.action === 'status') return { session: { projections: { asOfSeq: 2 } } };
    if (request.action === 'prompt') return { accepted: true, requestId: request.requestId };
    if (request.action === 'wait') return { reason: 'idle', running: false, cursor: 5 };
    if (request.action === 'history') return { records, hasMore: false };
    throw new Error('unexpected action');
  });
  const settings = { remoteMachines: [machine], remoteStatePath: statePath };
  const bridge = createRemoteBridge(settings, fake);
  const options = { requestId: 'new', supervisorSessionId: 'parent' };
  const replies = await Promise.all([bridge.prompt('mac', 's1', 'please work', options), bridge.prompt('mac', 's1', 'please work', options)]);
  assert.equal(fake.calls.filter(call => call.action === 'prompt').length, 1);
  assert.equal(replies.filter(reply => reply.duplicate).length, 1);
  assert.equal((await bridge.tasks())[0].status, 'queued');
  const restarted = createRemoteBridge(settings, fake);
  assert.equal((await restarted.prompt('mac', 's1', 'please work', options)).duplicate, true);
  await assert.rejects(restarted.prompt('mac', 's1', 'different', options), { code: 'request_conflict' });
  records = [...records, user(3, 'new'), answer(4, 'done exactly once'), end(5)];
  const task = (await restarted.tasks())[0];
  assert.equal(task.status, 'done'); assert.equal(task.executions[0].summary.text, 'done exactly once');
   assert.equal(task.efficiency.waits.modelWaitMs, 1000);
   assert.equal(task.executions[0].requestId, 'new');
  assert.equal(task.supervisorSessionId, 'parent'); assert.equal(task.executions[0].initiatedBy, 'parent');
  assert.equal(task.executions[0].result, 'succeeded');
  assert.equal(JSON.parse(await readFile(statePath)).tasks.length, 1);
});

test('uncertain transport never resends and later observed completion recovers it', async t => {
  const statePath = await tempState(t);
  let records = [];
  const fake = fakeRunner(async request => {
    if (request.action === 'status') return { session: { projections: { asOfSeq: 0 } } };
    if (request.action === 'prompt') throw Object.assign(new Error('Timed out'), { code: 'timeout' });
    if (request.action === 'wait') return { reason: 'idle', running: false, cursor: 3 };
    return { records, hasMore: false };
  });
  const settings = { remoteMachines: [machine], remoteStatePath: statePath };
  const bridge = createRemoteBridge(settings, fake);
  const options = { requestId: 'uncertain', supervisorSessionId: 'parent' };
  await assert.rejects(bridge.prompt('mac', 's1', 'please work', options), { code: 'timeout' });
  assert.equal((await bridge.tasks())[0].status, 'blocked');
  const restarted = createRemoteBridge(settings, fake);
  assert.equal((await restarted.prompt('mac', 's1', 'please work', options)).delivery, 'unknown');
  assert.equal(fake.calls.filter(call => call.action === 'prompt').length, 1);
  records = [user(1, 'uncertain'), answer(2, 'recovered'), end(3)];
  assert.equal((await restarted.tasks())[0].delivery, 'accepted');
  assert.equal((await restarted.tasks())[0].status, 'done');
});

test('history walks bounded pages until the matching request is found', async t => {
  const statePath = await tempState(t);
  const fake = fakeRunner(async request => {
    if (request.action === 'status') return { session: { projections: { asOfSeq: 0 } } };
    if (request.action === 'prompt') return { accepted: true };
    if (request.action === 'wait') return { reason: 'idle', running: false, cursor: 3 };
    return request.beforeSeq ? { records: [user(1, 'page'), answer(2, 'result')], hasMore: false } : { records: [end(3)], hasMore: true };
  });
  const bridge = createRemoteBridge({ remoteMachines: [machine], remoteStatePath: statePath }, fake);
  await bridge.prompt('mac', 's1', 'run', { requestId: 'page', supervisorSessionId: 'parent' });
  assert.equal((await bridge.tasks())[0].status, 'done');
  assert.equal(fake.calls.filter(call => call.action === 'history').length, 2);
});

test('wait is exposed as a bounded remote operation', async t => {
  const statePath = await tempState(t);
  const calls = [];
  const bridge = createRemoteBridge(
    { remoteMachines: [machine], remoteStatePath: statePath, remoteWaitMs: 5000 },
    { execute: async (_binary, _args, source) => {
      const encoded = source.match(/REQUEST=json.loads\(base64.b64decode\('([^']+)'\)\)/)[1];
      calls.push(JSON.parse(Buffer.from(encoded, 'base64').toString()));
      return JSON.stringify({ ok: true, value: { reason: 'idle', running: false, cursor: 12 } });
    } },
  );
  const value = await bridge.wait('mac', 's1', { afterSeq: 4, maxMessages: 20, timeoutMs: 5000 });
  assert.equal(value.cursor, 12);
  assert.deepEqual(calls[0], {
    machine, action: 'wait', sessionId: 's1', afterSeq: 4,
    maxMessages: 20, timeoutMs: 5000,
  });
});

test('wait unavailable falls back to bounded history polling', async t => {
  const statePath = await tempState(t);
  let waits = 0;
  const fake = fakeRunner(async request => {
    if (request.action === 'status') return { session: { projections: { asOfSeq: 0 } } };
    if (request.action === 'prompt') return { accepted: true };
    if (request.action === 'wait') {
      waits++;
      throw Object.assign(new Error('HTTP 404'), { code: 'http_error' });
    }
    return { records: [user(1, 'fallback'), answer(2, 'polled'), end(3)], hasMore: false };
  });
  const bridge = createRemoteBridge({ remoteMachines: [machine], remoteStatePath: statePath }, fake);
  await bridge.prompt('mac', 's1', 'run', { requestId: 'fallback', supervisorSessionId: 'parent' });
  assert.equal((await bridge.tasks())[0].status, 'done');
  assert.equal(waits, 1);
  assert.equal(fake.calls.filter(call => call.action === 'history').length, 1);
});

async function pythonHelper(request) {
  const source = await readFile(new URL('./remote-helper.py', import.meta.url), 'utf8');
  return new Promise((resolve, reject) => {
    const child = spawn('python3', ['-'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', errors = '';
    child.stdout.on('data', data => output += data); child.stderr.on('data', data => errors += data);
    child.on('error', reject);
    child.on('close', code => { try { if (code) throw new Error(errors); resolve(JSON.parse(output)); } catch (error) { reject(error); } });
    child.stdin.end(`import base64,json\nREQUEST=json.loads(base64.b64decode('${Buffer.from(JSON.stringify(request)).toString('base64')}'))\n${source}`);
  });
}

test('remote helper enforces loopback auth origin, root allowlist, and read-only operations', async t => {
  const statePath = await tempState(t); const root = join(statePath, '..'); const workspace = join(root, 'workspace'); await mkdir(workspace);
  let mutationCount = 0;
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') { res.end('ok'); return; }
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    let value;
    if (body.method === 'session/list') value = { items: [
      { sessionId: 'inside', cwd: workspace, projections: { values: { title: 'Allowed session' } } },
      { sessionId: 'outside', cwd: '/another-workspace' },
    ] };
    else if (body.method === 'session/projections') value = { kind: 'sequenced', asOfSeq: 42, values: {} };
    else if (body.method === 'session/wait') {
      assert.equal(body.payload.args.request.afterSeq, 40);
      value = { reason: 'idle', running: false, cursor: 43 };
    }
    else if (body.method === 'session/page') { assert.equal(body.payload.args.request.throughSeq, 42); value = { records: [], hasMore: false }; }
    else { mutationCount++; value = { accepted: true }; }
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ result: { ok: true, value } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  const config = { ...machine, port, dshHome: root, workspaceRoots: [workspace] };
  await writeFile(join(root, 'bootstrap-url.txt'), `http://127.0.0.1:${port}/?token=local-test-only`);
  const listed = await pythonHelper({ machine: config, action: 'list' });
  assert.equal(listed.ok, true); assert.deepEqual(listed.value.sessions.map(session => session.sessionId), ['inside']);
  assert.equal(listed.value.sessions[0].title, 'Allowed session');
  const status = await pythonHelper({ machine: config, action: 'status', sessionId: 'inside' });
  assert.equal(status.value.session.projections.asOfSeq, 42);
  const history = await pythonHelper({ machine: config, action: 'history', sessionId: 'inside' });
  assert.equal(history.ok, true); assert.deepEqual(history.value.records, []);
  const waited = await pythonHelper({ machine: config, action: 'wait', sessionId: 'inside', afterSeq: 40, timeoutMs: 1000, maxMessages: 20 });
  assert.equal(waited.ok, true); assert.equal(waited.value.cursor, 43);
  const denied = await pythonHelper({ machine: config, action: 'cancel', sessionId: 'outside' });
  assert.equal(denied.error.code, 'session_not_allowed');
  const readonly = await pythonHelper({ machine: { ...config, readOnly: true }, action: 'cancel', sessionId: 'inside' });
  assert.equal(readonly.error.code, 'read_only'); assert.equal(mutationCount, 0);
  const readonlyCreate = await pythonHelper({ machine: { ...config, readOnly: true }, action: 'create', cwd: workspace, sessionId: 'session-00000000-0000-5000-8000-000000000001' });
  assert.equal(readonlyCreate.error.code, 'read_only'); assert.equal(mutationCount, 0);
  await writeFile(join(root, 'bootstrap-url.txt'), `http://example.invalid:${port}/?token=local-test-only`);
  const invalid = await pythonHelper({ machine: config, action: 'list' }); assert.equal(invalid.error.code, 'authentication');
});

test('remote create resolves existing directories, blocks symlink escapes, and reuses an existing identity without mutation', async t => {
  const statePath = await tempState(t); const root = join(statePath, '..'); const workspace = join(root, 'workspace'); const outside = join(root, 'outside');
  await mkdir(workspace); await mkdir(outside); await symlink(outside, join(workspace, 'escape')); await mkdir(join(workspace, 'nested'));
  let mutationCount = 0; const sessions = [];
  const sessionId = 'session-00000000-0000-5000-8000-000000000002';
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') { res.end('ok'); return; }
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks)); let value;
    if (body.method === 'session/list') value = { items: sessions };
    else if (body.method === 'session/projections') value = { asOfSeq: 0, values: {} };
    else if (body.method === 'session/create') { mutationCount++; const request = body.payload.args.request; sessions.push({ sessionId: request.sessionId, cwd: request.cwd }); value = { sessionId: request.sessionId }; }
    else throw new Error('unexpected mutation');
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ result: { ok: true, value } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port; const config = { ...machine, port, dshHome: root, workspaceRoots: [workspace] };
  await writeFile(join(root, 'bootstrap-url.txt'), `http://127.0.0.1:${port}/?token=local-test-only`);
  for (const cwd of [join(workspace, 'escape'), join(workspace, 'missing'), outside]) {
    const denied = await pythonHelper({ machine: config, action: 'create', cwd, sessionId });
    assert.equal(denied.error.code, 'workspace_not_allowed');
  }
  assert.equal(mutationCount, 0);
  const created = await pythonHelper({ machine: config, action: 'create', cwd: workspace, sessionId });
  assert.equal(created.ok, true); assert.equal(created.value.sessionId, sessionId); assert.equal(created.value.cwd, workspace);
  const reused = await pythonHelper({ machine: config, action: 'create', cwd: workspace, sessionId });
  assert.equal(reused.ok, true); assert.equal(reused.value.reused, true); assert.equal(mutationCount, 1);
  const conflict = await pythonHelper({ machine: config, action: 'create', cwd: join(workspace, 'nested'), sessionId });
  assert.equal(conflict.error.code, 'request_conflict');
  const wrongRecovery = await pythonHelper({ machine: config, action: 'status', expectedCwd: join(workspace, 'nested'), sessionId });
  assert.equal(wrongRecovery.error.code, 'request_conflict');
  assert.equal(mutationCount, 1);
});

test('a dispatch that never started stays open and reconciles its original history', async t => {
  const statePath = await tempState(t);
  let now = Date.now();
  const old = now - 30 * 24 * 60 * 60 * 1000;
  const task = { id: 'remote:mac:stale-1', title: 'stale', prompt: 'stale', status: 'queued', deviceId: 'mac', sessionId: 'session-1',
    supervisorSessionId: 'supervisor-1', requestId: 'stale-1', createdAt: old, updatedAt: old, baselineSeq: 3, delivery: 'accepted',
    executions: [{ id: 'stale-1', requestId: 'stale-1', sessionId: 'session-1', startedAt: old }] };
  await writeFile(statePath, JSON.stringify({ version: 1, tasks: [task], creations: [] }));
  let reachable = false;
  let completed = false;
  const runner = fakeRunner((request: { action: string; sessionId?: string }) => {
    assert.equal(request.action, 'history');
    assert.equal(request.sessionId, 'session-1');
    if (!reachable) throw new Error('device temporarily unreachable');
    return { hasMore: false, records: completed ? [user(4, 'stale-1'), end(5)] : [] };
  });
  const bridge = createRemoteBridge({ remoteMachines: [machine], remoteStatePath: statePath }, { execute: runner.execute, now: () => now });
  let rows = await bridge.tasks();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'queued');
  assert.equal(rows[0].observationError?.code, 'unavailable');
  assert.equal(rows[0].executions[0].result, undefined);
  assert.equal(rows[0].executions[0].endedAt, undefined);
  assert.equal(runner.calls.length, 1, 'the original history is reconciled once');
  assert.ok(runner.calls.every(call => call.action !== 'cancel'), 'stale work is never cancelled');
  const savedAfterFailure = JSON.parse(await readFile(statePath, 'utf8'));
  assert.equal(savedAfterFailure.tasks[0].executions[0].endedAt, undefined);
  assert.notEqual(savedAfterFailure.tasks[0].status, 'cancelled');

  rows = await bridge.tasks();
  assert.equal(runner.calls.length, 1, 'stale reconciliation is throttled for five minutes');
  assert.equal(rows[0].status, 'queued');
  assert.equal(rows[0].executions[0].endedAt, undefined);

  reachable = true;
  completed = true;
  now += 5 * 60 * 1000;
  rows = await bridge.tasks();
  assert.equal(runner.calls.length, 2);
  assert.equal(rows[0].status, 'done');
  assert.equal(rows[0].executions[0].result, 'succeeded');
  assert.ok(rows[0].executions[0].endedAt);
  assert.equal(rows[0].observationError, undefined);
  const saved = JSON.parse(await readFile(statePath, 'utf8'));
  assert.equal(saved.tasks[0].status, 'done', 'a late completion is persisted from the original history');
  assert.ok(runner.calls.every(call => call.action !== 'cancel'));
});
