import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile, mkdir, realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {createRemoteBridge, resolveRemoteBudgets, REMOTE_BUDGETS} from './remote.mjs';
import {panelSummary} from './panel-state.mjs';

const machine = {id: 'mac', label: 'Mac', sshHost: 'mac', port: 3085, dshHome: '/lab', workspaceRoots: ['/lab/workspace']};

function decodeRequest(source) {
  const encoded = source.match(/REQUEST=json.loads\(base64.b64decode\('([^']+)'\)\)/)[1];
  return JSON.parse(Buffer.from(encoded, 'base64').toString());
}

/** Runner double: records the resolved outer budget each action receives. */
function probeRunner(handler) {
  const calls = [];
  const execute = async (binary, args, source, timeoutMs) => {
    const request = decodeRequest(source);
    calls.push({...request, timeoutMs});
    const value = await handler(request, timeoutMs);
    return JSON.stringify({ok: true, value});
  };
  return {execute, calls};
}

async function tempState(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-probe-test-')));
  t.after(() => rm(root, {recursive: true, force: true}));
  return join(root, 'remote.json');
}

test('a list timeout keeps the device online and preserves the last enumeration', async t => {
  let listing = 'ok';
  const fake = probeRunner(async request => {
    if (request.action === 'ping') return {pong: true, protocol: 2, latencyMs: 11};
    if (listing === 'timeout') throw Object.assign(new Error('Remote device request timed out'), {code: 'timeout'});
    return {sessions: [{sessionId: 's1'}, {sessionId: 's2'}], observedAt: '2026-11-22T00:00:00.000Z'};
  });
  const bridge = createRemoteBridge({remoteMachines: [machine]}, fake);

  const [first] = await bridge.list();
  assert.equal(first.online, true);
  assert.equal(first.status, 'online');
  assert.equal(first.sessionsAvailable, true);
  assert.equal(first.sessionCount, 2);
  assert.equal(first.lastSuccessfulListAt, '2026-11-22T00:00:00.000Z');
  assert.equal(first.listError, null);
  assert.deepEqual(first.ping, {ok: true, durationMs: first.ping.durationMs, at: first.ping.at, protocol: 2, helperLatencyMs: 11});

  listing = 'timeout';
  const [second] = await bridge.list();
  // The defect: a slow session store flipped a live device to offline.
  assert.equal(second.online, true);
  assert.equal(second.status, 'online');
  assert.equal(second.sessionsAvailable, false);
  assert.equal(second.listError.code, 'timeout');
  assert.equal(typeof second.listError.message, 'string');
  assert.ok(Number.isFinite(Date.parse(second.listError.at)));
  // Last good snapshot survives as explicitly stale data.
  assert.equal(second.sessionCount, 2);
  assert.equal(second.lastSuccessfulListAt, '2026-11-22T00:00:00.000Z');
  assert.equal(second.sessionsStale, true);
  assert.equal(second.sessions.length, 2);
  assert.equal(second.error, undefined);
  assert.equal(second.ping.ok, true);
});

test('only ping decides online; list never runs without a live probe', async t => {
  const fake = probeRunner(async request => {
    assert.equal(request.action, 'ping');
    throw Object.assign(new Error('SSH connection failed'), {code: 'unavailable', exitCode: 255});
  });
  const bridge = createRemoteBridge({remoteMachines: [machine]}, fake);
  const [device] = await bridge.list();
  assert.equal(device.online, false);
  assert.equal(device.status, 'offline');
  assert.equal(device.authFailed, false);
  assert.equal(device.sessionsAvailable, false);
  assert.deepEqual(device.sessions, []);
  assert.equal(device.sessionCount, 0);
  assert.equal(device.lastSuccessfulListAt, null);
  assert.deepEqual(device.error, {code: 'unavailable', message: 'SSH connection failed'});
  assert.equal(device.ping.ok, false);
  assert.deepEqual(fake.calls.map(call => call.action), ['ping']);
});

test('an authentication failure is reported as auth-failed, not a generic offline', async t => {
  for (const code of ['ssh_auth', 'authentication']) {
    const bridge = createRemoteBridge({remoteMachines: [machine]}, probeRunner(async () => {
      throw Object.assign(new Error('SSH authentication failed'), {code});
    }));
    const [device] = await bridge.list();
    assert.equal(device.online, false);
    assert.equal(device.status, 'auth-failed');
    assert.equal(device.authFailed, true);
    assert.equal(device.error.code, code);
  }
});

test('list and ping budgets are layered outside the interactive remoteTimeoutMs cap', async t => {
  assert.deepEqual(resolveRemoteBudgets({}), {actionMs: 25000, pingMs: 7000, listMs: 60000});
  assert.equal(REMOTE_BUDGETS.list.min, 50000, 'the helper gives session/list 45s internally');
  const budgets = resolveRemoteBudgets({remoteTimeoutMs: 25000, remotePingTimeoutMs: 2000, remoteListTimeoutMs: 30000});
  assert.equal(budgets.actionMs, 25000);
  assert.equal(budgets.pingMs, 6000, 'ping is clamped into 6-8s even when configured lower');
  assert.equal(budgets.listMs, 50000, 'list can never undercut the helper contract');
  const high = resolveRemoteBudgets({remotePingTimeoutMs: 999999, remoteListTimeoutMs: 999999});
  assert.equal(high.pingMs, 8000);
  assert.equal(high.listMs, 180000);

  // A fake that models the old outer cap: list is killed below 45s, while the
  // helper would have answered. With the old single 25s budget this device
  // always looked offline; layered budgets must keep it online.
  const fake = probeRunner(async (request, timeoutMs) => {
    if (request.action === 'ping') return {pong: true};
    if (request.action === 'status') return {session: {projections: {asOfSeq: 1}}};
    if (request.action === 'list') {
      if (timeoutMs < 45000) throw Object.assign(new Error('Remote device request timed out'), {code: 'timeout'});
      return {sessions: []};
    }
    throw new Error('unexpected action');
  });
  const bridge = createRemoteBridge({remoteMachines: [machine], remoteTimeoutMs: 25000, remoteStatePath: await tempState(t)}, fake);
  const [device] = await bridge.list();
  assert.equal(device.online, true);
  assert.equal(device.sessionsAvailable, true);
  assert.deepEqual(fake.calls.map(call => `${call.action}:${call.timeoutMs}`), ['ping:7000', 'list:60000']);
  // Interactive actions still honour remoteTimeoutMs.
  await bridge.status('mac', 's1');
  assert.equal(fake.calls.at(-1).timeoutMs, 25000);
});

test('panel aggregation keeps the probe verdict and the list degradation separate', async () => {
  let listing = 'ok';
  const fake = probeRunner(async request => {
    if (request.action === 'ping') return {pong: true, protocol: 2};
    if (listing === 'ok') return {sessions: [{sessionId: 's1'}, {sessionId: 's2'}], observedAt: '2026-11-22T01:00:00.000Z'};
    throw Object.assign(new Error('Remote device request timed out'), {code: 'timeout'});
  });
  const bridge = createRemoteBridge({remoteMachines: [machine]}, fake);
  await bridge.list();
  listing = 'timeout';
  const devices = await bridge.list();
  const summary = panelSummary({devices});
  const row = summary.sections.devices[0];
  assert.equal(row.online, true);
  assert.equal(row.status, 'online');
  assert.equal(row.sessionsAvailable, false);
  assert.equal(row.listError.code, 'timeout');
  assert.ok(Number.isFinite(Date.parse(row.listError.at)));
  assert.equal(row.lastSuccessfulListAt, '2026-11-22T01:00:00.000Z');
  assert.equal(row.sessionCount, 2);
  assert.equal(summary.sections.remoteSessions.length, 2, 'the last enumeration stays available as stale context');
});

async function pythonHelper(request) {
  const source = await readFile(new URL('./remote-helper.py', import.meta.url), 'utf8');
  return new Promise((resolve, reject) => {
    const child = spawn('python3', ['-'], {stdio: ['pipe', 'pipe', 'pipe']});
    let output = '', errors = '';
    child.stdout.on('data', data => output += data); child.stderr.on('data', data => errors += data);
    child.on('error', reject);
    child.on('close', code => { try { if (code) throw new Error(errors); resolve(JSON.parse(output)); } catch (error) { reject(error); } });
    child.stdin.end(`import base64,json\nREQUEST=json.loads(base64.b64decode('${Buffer.from(JSON.stringify(request)).toString('base64')}'))\n${source}`);
  });
}

test('helper ping proves loopback auth without enumerating sessions', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-ping-helper-')));
  t.after(() => rm(root, {recursive: true, force: true}));
  const workspace = join(root, 'workspace'); await mkdir(workspace);
  const methods = [];
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') { res.end('ok'); return; }
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    methods.push(body.method);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({result: {ok: true, value: {items: [{sessionId: 'inside', cwd: workspace}]}}}));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = server.address().port;
  const config = {...machine, port, dshHome: root, workspaceRoots: [workspace]};
  await writeFile(join(root, 'bootstrap-url.txt'), `http://127.0.0.1:${port}/?token=local-test-only`);

  const pinged = await pythonHelper({machine: config, action: 'ping'});
  assert.equal(pinged.ok, true);
  assert.equal(pinged.value.pong, true);
  assert.equal(pinged.value.protocol, 2);
  assert.equal(pinged.value.port, port);
  assert.equal(typeof pinged.value.latencyMs, 'number');
  assert.deepEqual(methods, [], 'ping must not call session/list or any RPC');

  const listed = await pythonHelper({machine: config, action: 'list'});
  assert.equal(listed.ok, true);
  assert.deepEqual(methods, ['session/list']);
  assert.equal(listed.value.sessionCount, 1);

  // A stale bootstrap credential is an authentication failure for ping too.
  await writeFile(join(root, 'bootstrap-url.txt'), `http://example.invalid:${port}/?token=local-test-only`);
  const unauthenticated = await pythonHelper({machine: config, action: 'ping'});
  assert.equal(unauthenticated.ok, false);
  assert.equal(unauthenticated.error.code, 'authentication');

  // Own the stalled endpoint. An arbitrary system port may reject immediately or host a real service.
  const stalled = createServer(() => {});
  await new Promise(resolve => stalled.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { stalled.close(resolve); stalled.closeAllConnections(); }));
  const stalledPort = stalled.address().port;
  await writeFile(join(root, 'bootstrap-url.txt'), `http://127.0.0.1:${stalledPort}/?token=local-test-only`);
  const startedAt = Date.now();
  const unreachable = await pythonHelper({machine: {...config, port: stalledPort}, action: 'ping'});
  assert.equal(unreachable.ok, false);
  assert.ok(Date.now() - startedAt < 6000, 'a dead loopback is reported without waiting out the budget');
});
