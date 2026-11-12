import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createCoordination} from './coordination.mjs';
import {createCoordinationHost, projectDevices, summarizeCoordination} from './coordination-host.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');
const execution = {device: 'nas', sessionId: 'session-a', requestId: 'exec-1', executionId: 'exec-1'};

async function fixture(t, overrides = {}) {
  const root = await mkdtemp(join(tmpdir(), 'coordination-port-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const session = {sessionId: 'session-a', cwd: root, origin: 'session', running: false};
  const live = {running: false, active: false, cursor: 12, queue: null, pendingInput: []};
  const projections = {kind: 'sequenced', asOfSeq: 12, values: {modelSelection: {next: {provider: 'authorized', model: 'model'}}}};
  const board = {tasks: [{id: 'board-1', title: 'Board task', status: 'done',
    executions: [{id: 'exec-1', sessionId: 'session-a', initiatedBy: 'session-owner', startedAt: 1, endedAt: 2, result: 'succeeded'}]}]};
  const calls = [];
  let listDown = false;
  const invoke = async (method, request) => {
    calls.push(method);
    if (method === 'list') {
      if (listDown) throw new Error('native list unavailable');
      return {items: [session]};
    }
    if (method === 'projections') return projections;
    if (method === 'state') return {...live};
    throw new Error(`unexpected native method ${method}`);
  };
  const host = createCoordinationHost({ctx: {taskBoard: {snapshot: () => board}}, invoke, deviceName: 'nas'});
  const options = {statePath: join(root, 'state.json'), artifactRoots: [root], remote: host.adapter,
    artifactVerifier: args => host.artifactVerifier(args), fenceExecution: args => host.fenceExecution(args), ...overrides};
  const api = await createCoordination(options);
  const spec = (id, extra = {}) => ({id, title: id, dependencies: [], priority: 1, capabilities: [], allowedDevices: ['nas'],
    authorizedModels: ['authorized/model'], writeScopes: [{resource: 'shared-repo', path: join(root, id)}],
    artifacts: [{path: join(root, `${id}-artifact`), sha256: hash('artifact')}], ...extra});
  const bindReady = async id => {
    await writeFile(join(root, `${id}-artifact`), 'artifact');
    await api.bind(id, execution);
    await api.reconcile(id);
  };
  t.after(() => api.close());
  return {api, root, host, board, spec, calls, bindReady, execution, statePath: options.statePath,
    reset: () => {calls.length = 0;},
    set: values => {if ('listDown' in values) listDown = values.listDown; if (values.live) Object.assign(live, values.live);
      if (values.board) board.tasks = values.board;}};
}

test('dependency cycles, self references and unknown edges are refused', async t => {
  const f = await fixture(t);
  await assert.rejects(f.api.register(f.spec('a', {dependencies: ['a']})), /Dependencies must already exist/);
  await assert.rejects(f.api.register(f.spec('a', {dependencies: ['ghost']})), /Dependencies must already exist/);
  await f.api.register(f.spec('b'));
  // b exists, so a may depend on b; a cycle needs an unregistered edge first, which stays refused.
  await assert.rejects(f.api.register(f.spec('c', {dependencies: ['ghost']})), /Dependencies must already exist/);
  await f.api.register(f.spec('a', {dependencies: ['b']}));
  assert.deepEqual((await f.api.snapshot()).tasks.map(task => task.id), ['b', 'a']);
  assert.equal((await f.api.snapshot()).ready.length, 1, 'a dependency edge without acceptance is not ready');
});

test('ready ordering follows priority and downstream weight before registration order', async t => {
  const f = await fixture(t);
  await f.api.register(f.spec('low', {priority: 1}));
  await f.api.register(f.spec('high', {priority: 9}));
  await f.api.register(f.spec('blocked', {priority: 10, dependencies: ['low']}));
  const snapshot = await f.api.snapshot();
  assert.deepEqual(snapshot.ready.map(row => row.id), ['high', 'low']);
  assert.equal(snapshot.ready.find(row => row.id === 'low').downstream, 1);
  assert.ok(!snapshot.ready.some(row => row.id === 'blocked'), 'a task with an unaccepted dependency is never ready');
});

test('overlapping write scopes refuse reservation and binding of a second task', async t => {
  const f = await fixture(t);
  await f.api.register(f.spec('first', {writeScopes: [{resource: 'repo', path: join(f.root, 'src')}]}));
  await f.api.register(f.spec('second', {writeScopes: [{resource: 'other-label', path: join(f.root, 'src', 'nested')}]}));
  await f.api.reserveWrites('first');
  await assert.rejects(f.api.reserveWrites('second'), /occupied/);
  await assert.rejects(f.api.bind('second', {...f.execution, requestId: 'exec-2', executionId: 'exec-2'}), /occupied/);
  const claims = (await f.api.snapshot()).writeClaims;
  assert.equal(claims.length, 1);
  assert.equal(claims[0].taskId, 'first');
});

test('tampered artifact bytes are refused and the untampered file is accepted', async t => {
  const f = await fixture(t);
  await f.api.register(f.spec('build'));
  await f.bindReady('build');
  assert.equal((await f.api.snapshot()).tasks[0].state, 'awaiting_acceptance');
  const path = join(f.root, 'build-artifact');
  await writeFile(path, 'tampered');
  await assert.rejects(f.api.accept('build'), /changed or failed declared SHA-256/);
  await writeFile(path, 'artifact');
  const accepted = await f.api.accept('build');
  assert.equal(accepted.state, 'accepted');
  assert.equal(accepted.acceptance.method, 'actual-file-sha256');
  assert.equal(accepted.acceptance.checks[0].sha256, hash('artifact'));
});

test('unknown observation keeps the write claim and recovery reads the original execution', async t => {
  const f = await fixture(t);
  await f.api.register(f.spec('build'));
  await f.api.bind('build', f.execution);
  // bind itself reads the original session for model authorization; sample only recovery calls.
  f.reset();
  f.set({listDown: true});
  let state = (await f.api.reconcile('build')).state;
  assert.equal(state, 'unknown');
  const held = await f.api.snapshot();
  assert.equal(held.writeClaims.length, 1, 'an unknown execution never releases its scope');
  assert.equal(JSON.stringify((await f.api.snapshot()).tasks[0].execution), JSON.stringify(f.execution), 'the binding is unchanged');
  assert.deepEqual([...new Set(f.calls)].sort(), ['list'], 'observation never prompts, cancels or creates a session');
  f.set({listDown: false});
  const recovered = await f.api.reconcile('build');
  assert.equal(recovered.state, 'awaiting_acceptance');
  assert.equal(recovered.execution.requestId, f.execution.requestId);
  assert.deepEqual([...new Set(f.calls)].sort(), ['list', 'projections', 'state'], 'recovery is read-only observation');
});

test('a batch with one invalid operation publishes nothing', async t => {
  const f = await fixture(t);
  await assert.rejects(f.api.batch([{action: 'register', spec: f.spec('kept')},
    {action: 'bind', id: 'missing', execution: f.execution}]), /Unknown coordination task/);
  assert.deepEqual((await f.api.snapshot()).tasks, [], 'a failed batch leaves no partial task behind');
  assert.equal(await readFile(f.statePath, 'utf8').catch(() => null), null, 'no state file is published');
  // The same operations succeed once the referenced task exists.
  const written = await f.api.batch([{action: 'register', spec: f.spec('kept')}, {action: 'reserveWrites', id: 'kept'}]);
  assert.equal(written.length, 2);
  assert.equal((await f.api.snapshot()).tasks.length, 1);
});

test('bindings must name an existing execution and never a native child', async t => {
  const f = await fixture(t);
  await f.api.register(f.spec('build'));
  await assert.rejects(f.host.verifyBinding({...f.execution, requestId: 'invented'}), /exact execution id/);
  await assert.rejects(f.host.verifyBinding({...f.execution, executionId: 'invented'}), /exact execution id/);
  await assert.rejects(f.host.verifyBinding({...f.execution, source: {kind: 'native-subagent', parentSessionId: 'session-owner', mode: 'continuable'}}),
    /Native subagent executions are not observable/);
  await f.host.verifyBinding(f.execution);
});

test('write release and remote acceptance fail closed without trusted adapters', async t => {
  const f = await fixture(t);
  await f.api.register(f.spec('build'));
  await f.bindReady('build');
  await f.api.accept('build');
  await assert.rejects(f.api.releaseWrites('build'), /Trusted execution fence is unavailable/);
  const remote = {...f.execution, device: 'work'};
  await assert.rejects(f.host.artifactVerifier({execution: remote}), /Trusted remote artifact verifier/);
  assert.equal(await f.host.artifactVerifier({execution: f.execution}), null, 'local acceptance hashes actual files itself');
});

test('state summary and device advice stay bounded and advisory', async () => {
  const snapshot = {version: 1, tasks: Array.from({length: 120}, (_, i) => ({id: `t-${i}`, state: i === 0 ? 'accepted' : 'pending',
    writeScopes: [{resource: 'repo', path: `/data/workspace/${'x'.repeat(400)}`}], writeReservation: i === 0 ? undefined : {id: `r-${i}`},
    execution: i === 0 ? {sessionId: 's'} : undefined})), ready: []};
  const summary = summarizeCoordination(snapshot, {statePath: '/data/dsh/supervisor/coordination.json'});
  assert.equal(summary.counts.total, 120);
  assert.equal(summary.counts.accepted, 1);
  assert.equal(summary.counts.pending, 119);
  assert.equal(summary.writeClaims.length, 50, 'claims are capped');
  assert.equal(summary.writeClaims[0].scopes[0].path.length, 300, 'paths are bounded');
  assert.equal(summary.autoExecution, false);
  assert.equal(summarizeCoordination(null, {error: 'boom'}).status, 'unknown');
  assert.equal(summarizeCoordination(null, {enabled: false}).status, 'disabled');
  const devices = projectDevices({localDevice: 'nas', localOnline: true, localObservedAt: Date.now(),
    localSessions: [{running: true}, {running: false}], remoteState: [{deviceId: 'work', online: false, observedAt: null, sessions: []}],
    capabilities: {nas: ['node']}});
  assert.deepEqual(devices[0].capabilities, ['node']);
  assert.equal(devices[0].load.active, 1);
  assert.equal(devices[0].load.limit, null, 'a missing slot limit is never invented');
  assert.equal(devices[0].account, null);
  assert.equal(devices[0].route, null);
  assert.equal(devices[1].online, false);
  assert.equal(devices[1].observedAt, null);
});
