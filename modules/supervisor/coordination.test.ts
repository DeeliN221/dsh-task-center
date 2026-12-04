import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, readFile, rm, symlink, stat, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createCoordination, recommendDevices } from './coordination.mjs';
const hash = text => createHash('sha256').update(text).digest('hex');
const exec = promisify(execFile);
const binding = {device: 'work', sessionId: 's1', requestId: 'r1', executionId: 'r1'};
async function fixture(t, overrides = {}) {
  const root = await mkdtemp(join(tmpdir(), 'coordination-test-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  let running = true, result, unavailable = false;
  const remote = {
    async status() { if (unavailable) throw new Error('offline'); return {session: {sessionId: 's1', running, projections: {kind: 'sequenced', asOfSeq: 42, values: {modelSelection: {next: {provider: 'authorized', model: 'model'}}}}}}; },
    async tasks() { return [{deviceId: 'work', sessionId: 's1', requestId: 'r1', delivery: 'accepted', waitCursor: 12,
      executions: [{id: 'r1', ...(result ? {endedAt: 123, result} : {})}]}]; },
  };
  const options = {statePath: join(root, 'state.json'), artifactRoots: [root], remote, ...overrides};
  const api = await createCoordination(options);
  const spec = (id, extra = {}) => ({id, title: id, dependencies: [], priority: 1, capabilities: [], allowedDevices: ['work'], authorizedModels: ['authorized/model'],
    writeScopes: [{resource: 'shared-repo', path: join(root, id)}], artifacts: [{path: join(root, 'output'), sha256: hash('expected artifact')}], ...extra});
  t.after(() => api.close());
  return {api, root, options, spec, remote, set: values => { ({running = running, result = result, unavailable = unavailable} = values); }};
}
test('dependencies become ready only after actual artifact acceptance, with priority and downstream ordering', async t => {
  const f = await fixture(t);
  await f.api.register(f.spec('base'));
  await f.api.register(f.spec('child', {dependencies: ['base'], priority: 99}));
  await f.api.register(f.spec('peer'));
  assert.deepEqual((await f.api.snapshot()).ready.map(row => row.id), ['base', 'peer']);
  await f.api.bind('base', binding);
  f.set({running: false, result: 'succeeded'});
  assert.equal((await f.api.reconcile('base')).state, 'awaiting_acceptance');
  assert.deepEqual((await f.api.snapshot()).ready.map(row => row.id), ['peer']);
  await assert.rejects(f.api.accept('base'), /ENOENT/);
  await writeFile(join(f.root, 'output'), 'wrong artifact');
  await assert.rejects(f.api.accept('base'), /SHA-256/);
  await writeFile(join(f.root, 'output'), 'expected artifact');
  const accepted = await f.api.accept('base');
  assert.equal(accepted.acceptance.checks[0].sha256, hash('expected artifact'));
  assert.deepEqual((await f.api.snapshot()).ready.map(row => row.id), ['child', 'peer']);
});
test('unknown execution retains scope across independent coordinator instances and process restarts', async t => {
  const f = await fixture(t);
  await f.api.register(f.spec('writer'));
  await f.api.bind('writer', binding);
  await f.api.checkpoint('writer', {cursor: 8, summary: 'commit abc', artifacts: ['commit:abc']});
  f.set({unavailable: true});
  assert.equal((await f.api.reconcile('writer')).state, 'unknown');
  const second = await createCoordination(f.options); t.after(() => second.close());
  assert.equal((await second.snapshot()).tasks[0].cursor, 8);
  await second.register(f.spec('nested', {writeScopes: [{resource: 'shared-repo', path: join(f.root, 'writer', 'src')}]}));
  await assert.rejects(second.bind('nested', {...binding, requestId: 'r2', executionId: 'r2'}), /occupied/);
  await assert.rejects(second.bind('writer', {...binding, sessionId: 's2'}), /takeover/);
  assert.equal((await second.bind('writer', binding)).state, 'unknown');
  await second.register(f.spec('isolated'));
  await assert.rejects(second.bind('isolated', {...binding, requestId: 'r3', executionId: 'r3'}), /unknown/);
  f.set({unavailable: false});
  assert.equal((await second.bind('isolated', {...binding, requestId: 'r3', executionId: 'r3'})).state, 'unknown');
});
test('running resets to unknown on coordinator restart and failed is distinct from unknown', async t => {
  const f = await fixture(t); await f.api.register(f.spec('a')); await f.api.bind('a', binding);
  assert.equal((await f.api.reconcile('a')).state, 'running');
  const restarted = await createCoordination(f.options); t.after(() => restarted.close());
  assert.equal((await restarted.snapshot()).tasks[0].state, 'unknown');
  f.set({running: false, result: 'failed'});
  assert.equal((await restarted.reconcile('a')).state, 'failed');
  await assert.rejects(restarted.accept('a'), /settle/);
});
test('long remote reads do not hold exclusive store lock; CAS rejects stale observations', async t => {
  const f = await fixture(t); await f.api.register(f.spec('a')); await f.api.bind('a', binding);
  let release, entered;
  const waiting = new Promise(resolve => { entered = resolve; });
  f.remote.status = () => { entered(); return new Promise(resolve => { release = resolve; }); };
  const reconcile = f.api.reconcile('a'); await waiting;
  const second = await createCoordination(f.options); t.after(() => second.close());
  await second.checkpoint('a', {cursor: 42, summary: 'newer checkpoint', artifacts: []});
  release({session: {sessionId: 's1', running: true}});
  await assert.rejects(reconcile, /changed during observation/);
  assert.equal((await second.snapshot()).tasks[0].cursor, 42);
});
test('cross-process state lock refuses admission and cannot be cleared by a caller boolean', async t => {
  const f = await fixture(t); await f.api.register(f.spec('a'));
  await mkdir(`${f.options.statePath}.lock`);
  const moduleUrl = new URL('./coordination.mjs', import.meta.url).href;
  const script = `import {createCoordination} from ${JSON.stringify(moduleUrl)}; await createCoordination({statePath:process.argv[1]});`;
  await assert.rejects(exec(process.execPath, ['--input-type=module', '-e', script, f.options.statePath]), /exclusively locked/);
  await assert.rejects(f.api.bind('a', {...binding, writerStopped: true}), /exclusively locked/);
  assert.equal(JSON.parse(await readFile(f.options.statePath, 'utf8')).tasks[0].execution, undefined);
});
test('known unauthorized and unknown explicitly constrained models fail closed', async t => {
  const f = await fixture(t); await f.api.register(f.spec('a'));
  f.remote.status = async () => ({session: {sessionId: 's1', projections: {values: {model: 'paid/unapproved'}}}});
  await assert.rejects(f.api.bind('a', binding), /authorizedModels/);
  f.remote.status = async () => ({session: {sessionId: 's1'}});
  await assert.rejects(f.api.bind('a', binding), /unknown/);
  await f.api.register(f.spec('unconstrained', {authorizedModels: []}));
  assert.equal((await f.api.bind('unconstrained', binding)).authorization.status, 'unknown');
});
test('artifact verification refuses files without trusted verification roots', async t => {
  const f = await fixture(t, {artifactRoots: []});
  await f.api.register(f.spec('a')); await f.api.bind('a', binding);
  f.set({result: 'succeeded', running: false}); await f.api.reconcile('a');
  await writeFile(join(f.root, 'output'), 'expected artifact');
  await assert.rejects(f.api.accept('a'), /outside trusted/);
});
test('invalid dependencies, mutable request identity, and regressive cursors are refused', async t => {
  const f = await fixture(t);
  await assert.rejects(f.api.register(f.spec('a', {dependencies: ['missing']})), /Dependencies/);
  const a = await f.api.register(f.spec('a'));
  assert.deepEqual(await f.api.register(f.spec('a')), a);
  await assert.rejects(f.api.register(f.spec('a', {priority: 2})), /immutable/);
  await f.api.bind('a', binding);
  await f.api.checkpoint('a', {cursor: 10, summary: 'saved', artifacts: []});
  await assert.rejects(f.api.checkpoint('a', {cursor: 9, summary: 'old', artifacts: []}), /monotonic/);
});
test('fresh trusted recommendations preserve shared capacity and reject unknown/stale/paid fallback', () => {
  const now = 100000, observation = {source: 'trusted-live', observedAt: now};
  const device = id => ({id, ...observation, online: true, capabilities: ['build'],
    load: {...observation, active: 0, limit: 4}, account: {...observation, id: 'shared', active: 1, limit: 2, remaining: 7},
    route: {...observation, models: ['sub/model'], billing: 'subscription', fallbackVerified: true}});
  const task = {allowedDevices: ['a', 'b', 'c'], capabilities: ['build'], authorizedModels: ['sub/model']};
  const result = recommendDevices(task, [device('a'), device('b')], {now});
  assert.deepEqual(result.candidates.map(row => row.sharedAccountSlots), [1, 1]);
  assert.equal(new Set(result.candidates.map(row => row.accountGroup)).size, 1);
  const stale = device('c'); stale.load.observedAt = now - 40000;
  const paid = device('a'); paid.route.models.push('paid/model');
  const unknown = device('b'); delete unknown.account.remaining;
  assert.equal(recommendDevices(task, [stale, paid, unknown], {now}).candidates.length, 0);
  const conflicting = device('b'); conflicting.account.active = 0;
  assert.equal(recommendDevices(task, [device('a'), conflicting], {now}).candidates.length, 0);
  const unobserved = device('a'); delete unobserved.account; delete unobserved.route;
  const conditional = recommendDevices(task, [unobserved], {now});
  assert.equal(conditional.conditional[0].requiresAdmission, true);
  assert.equal(conditional.conditional[0].blockingEvidence.length, 2);
  assert.equal(recommendDevices(task, [paid], {now}).conditional.length, 0);
});
test('coding artifact can register unknown digest, requires independent review then actual content acceptance', async t => {
  const f = await fixture(t);
  await f.api.register(f.spec('code', {artifacts: [{path: join(f.root, 'output'), criterion: 'Exports the requested function and passes independent tests'}]}));
  await f.api.bind('code', binding); f.set({running: false, result: 'succeeded'});
  await f.api.reconcile('code');
  await assert.rejects(f.api.accept('code'), /independent review/);
  await assert.rejects(f.api.reviewArtifacts('code', {reviewerSessionId: 's1', evidence: 'I passed', artifacts: []}), /independent/);
  await writeFile(join(f.root, 'output'), 'implementation unknown at registration');
  await f.api.reviewArtifacts('code', {reviewerSessionId: 'supervisor', evidence: 'Reviewed exports and independent tests passed', artifacts: [{path: join(f.root, 'output'), sha256: hash('implementation unknown at registration')}]});
  assert.equal((await f.api.accept('code')).state, 'accepted');
});
test('a later running turn in same session prevents old successful request acceptance', async t => {
  const f = await fixture(t); await f.api.register(f.spec('a')); await f.api.bind('a', binding);
  f.set({running: false, result: 'succeeded'}); await f.api.reconcile('a');
  await writeFile(join(f.root, 'output'), 'expected artifact');
  f.set({running: true});
  await assert.rejects(f.api.accept('a'), /session must be idle/);
  assert.equal((await f.api.snapshot()).tasks[0].state, 'running');
});
test('snapshot is read-only and remains available while another process owns writer lock', async t => {
  const f = await fixture(t); await f.api.register(f.spec('a'));
  const before = await stat(f.options.statePath);
  await f.api.snapshot(); await f.api.snapshot();
  const after = await stat(f.options.statePath);
  assert.equal(after.mtimeMs, before.mtimeMs); assert.equal(after.ino, before.ino);
  await mkdir(`${f.options.statePath}.lock`);
  assert.equal((await f.api.snapshot()).tasks[0].id, 'a');
});
test('modelSelection next is checked instead of historical lastUsed', async t => {
  const f = await fixture(t); await f.api.register(f.spec('a'));
  f.remote.status = async () => ({session: {sessionId: 's1', projections: {kind: 'sequenced', asOfSeq: 42, values: {modelSelection: {lastUsed: {provider: 'authorized', model: 'model'}, next: {provider: 'paid', model: 'bad'}}}}}});
  await assert.rejects(f.api.bind('a', binding), /authorizedModels/);
  f.remote.status = async () => ({session: {sessionId: 's1', projections: {kind: 'sequenced', asOfSeq: 42, values: {modelSelection: {lastUsed: {provider: 'paid', model: 'bad'}, next: {provider: 'authorized', model: 'model'}}}}}});
  assert.equal((await f.api.bind('a', binding)).authorization.model, 'authorized/model');
});
test('symlink artifact cannot escape trusted local verification root', async t => {
  const f = await fixture(t);
  const trusted = join(f.root, 'trusted'); await mkdir(trusted);
  const api = await createCoordination({...f.options, artifactRoots: [trusted]}); t.after(() => api.close());
  const output = join(trusted, 'output');
  await api.register(f.spec('symlink', {artifacts: [{path: output, sha256: hash('expected artifact')}]}));
  await api.bind('symlink', binding); f.set({running: false, result: 'succeeded'});
  await writeFile(join(f.root, 'outside'), 'expected artifact'); await symlink(join(f.root, 'outside'), output);
  await assert.rejects(api.accept('symlink'), /outside trusted/);
});
test('changing resource labels or using existing symlink aliases cannot bypass write exclusion', async t => {
  const f = await fixture(t); const real = join(f.root, 'real'); await mkdir(real);
  const alias = join(f.root, 'alias'); await symlink(real, alias);
  await f.api.register(f.spec('first', {writeScopes: [{resource: 'one', path: join(real, 'src')}]}));
  await f.api.bind('first', binding);
  await f.api.register(f.spec('second', {writeScopes: [{resource: 'invented-label', path: join(alias, 'src')}]}));
  await assert.rejects(f.api.bind('second', {...binding, requestId: 'second', executionId: 'second'}), /occupied/);
});
test('separate process snapshot reader sees complete atomic versions during durable checkpoint writes', async t => {
  const f = await fixture(t); await f.api.register(f.spec('a')); await f.api.bind('a', binding);
  const moduleUrl = new URL('./coordination.mjs', import.meta.url).href;
  const script = `import {createCoordination} from ${JSON.stringify(moduleUrl)};
    const api=await createCoordination({statePath:process.argv[1]});
    process.stdout.write('ready\\n');
    await new Promise(resolve=>process.stdin.once('data',resolve));
    for(let i=0;i<50;i++){const s=await api.snapshot(); if(s.tasks.length!==1 || s.tasks[0].execution.requestId!=='r1')throw Error('torn snapshot');}
    await api.close(); process.stdout.write('complete\\n');`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, f.options.statePath], {stdio: ['pipe', 'pipe', 'pipe']});
  let errors = ''; child.stderr.on('data', bytes => {errors += bytes;});
  const ended = new Promise((resolve, reject) => {child.once('error', reject); child.once('close', code => code === 0 ? resolve() : reject(new Error(errors)));});
  await new Promise((resolve, reject) => {child.stdout.once('data', resolve); child.once('error', reject);});
  child.stdin.end('start');
  for (let cursor = 0; cursor < 5; cursor++) await f.api.checkpoint('a', {cursor, summary: `checkpoint ${cursor}`, artifacts: []});
  await ended;
  assert.equal((await f.api.snapshot()).tasks[0].cursor, 4);
});

test('explicit register/bind/checkpoint batch commits all or none, persists across restart', async t => {
  const f = await fixture(t);
  const before = await readFile(f.options.statePath, 'utf8').catch(() => null);
  await assert.rejects(f.api.registerMany([f.spec('a'), f.spec('bad', {dependencies: ['missing']})]), /Dependencies/);
  assert.equal(await readFile(f.options.statePath, 'utf8').catch(() => null), before);
  assert.equal((await f.api.snapshot()).tasks.length, 0);
  await f.api.registerMany([f.spec('a'), f.spec('b')]);
  const registered = await readFile(f.options.statePath, 'utf8');
  await assert.rejects(f.api.bindMany([{id: 'a', execution: binding}, {id: 'b', execution: {...binding, device: 'forbidden'}}]), /not allowed/);
  assert.equal(await readFile(f.options.statePath, 'utf8'), registered);
  await f.api.batch([
    {action: 'bind', id: 'a', execution: binding},
    {action: 'checkpoint', id: 'a', checkpoint: {cursor: 5, summary: 'durable batch', artifacts: []}},
    {action: 'bind', id: 'b', execution: {...binding, requestId: 'r2', executionId: 'r2'}},
  ]);
  const committed = await readFile(f.options.statePath, 'utf8');
  await assert.rejects(f.api.checkpointMany([
    {id: 'a', checkpoint: {cursor: 6, summary: 'must roll back', artifacts: []}},
    {id: 'b', checkpoint: {cursor: -1, summary: 'invalid', artifacts: []}},
  ]), /monotonic/);
  assert.equal(await readFile(f.options.statePath, 'utf8'), committed);
  const restarted = await createCoordination(f.options); t.after(() => restarted.close());
  assert.equal((await restarted.snapshot()).tasks[0].cursor, 5);
  assert.equal((await restarted.snapshot()).writeClaims.length, 2);
});

test('overlapping bindings in one batch fail atomically before write admission', async t => {
  const f = await fixture(t);
  await f.api.registerMany([f.spec('a'), f.spec('b', {writeScopes: f.spec('a').writeScopes})]);
  const before = await readFile(f.options.statePath, 'utf8');
  await assert.rejects(f.api.bindMany([{id: 'a', execution: binding}, {id: 'b', execution: {...binding, requestId: 'r2', executionId: 'r2'}}]), /occupied/);
  assert.equal(await readFile(f.options.statePath, 'utf8'), before);
});

test('idempotent mutations and unchanged reconciliation do not republish the state file', async t => {
  const f = await fixture(t); await f.api.register(f.spec('a')); await f.api.bind('a', binding);
  await f.api.reconcile('a');
  const before = await stat(f.options.statePath);
  await f.api.register(f.spec('a')); await f.api.bind('a', binding); await f.api.reconcile('a');
  const after = await stat(f.options.statePath);
  assert.equal(after.ino, before.ino); assert.equal(after.mtimeMs, before.mtimeMs);
});

test('unknown, idle, caller boolean and failed trusted fence never release claims', async t => {
  let mode = 'false', calls = 0;
  const f = await fixture(t, {fenceExecution: async request => {
    calls++;
    if (mode === 'throw') throw new Error('teardown unknown');
    if (mode === 'idle') return {execution: request.execution, method: 'session-idle', evidence: 'idle', fencedAt: Date.now()};
    return false;
  }});
  await f.api.register(f.spec('a')); await f.api.bind('a', binding);
  await assert.rejects(f.api.releaseWrites('a', {writerStopped: true}), /unknown retains/);
  assert.equal(calls, 0);
  f.set({running: false, result: 'failed'}); await f.api.reconcile('a');
  await assert.rejects(f.api.releaseWrites('a'), /fence receipt/);
  mode = 'idle'; await assert.rejects(f.api.releaseWrites('a'), /fence receipt/);
  mode = 'throw'; await assert.rejects(f.api.releaseWrites('a'), /teardown unknown/);
  assert.equal((await f.api.snapshot()).writeClaims.length, 1);
  const noAdapter = await createCoordination({...f.options, fenceExecution: undefined}); t.after(() => noAdapter.close());
  await assert.rejects(noAdapter.releaseWrites('a'), /adapter unavailable/);
});

test('trusted teardown fence permits sequential scope reuse and permanently retires old execution after restart', async t => {
  let teardownComplete = false;
  const f = await fixture(t, {fenceExecution: async request => {
    // Test adapter models a trusted host teardown barrier, not an actual OS fence.
    assert.equal(teardownComplete, true);
    return {...request, method: 'native-drain', evidence: 'host waited for complete teardown and retired native child', fencedAt: Date.now()};
  }});
  await f.api.register(f.spec('a')); await f.api.bind('a', binding);
  f.set({running: false, result: 'succeeded'}); await writeFile(join(f.root, 'output'), 'expected artifact');
  await f.api.accept('a');
  await f.api.register(f.spec('b', {dependencies: ['a'], writeScopes: f.spec('a').writeScopes}));
  await assert.rejects(f.api.bind('b', {...binding, requestId: 'r2', executionId: 'r2'}), /occupied/);
  teardownComplete = true;
  const released = await f.api.releaseWrites('a');
  assert.equal(released.writeRelease.method, 'native-drain');
  assert.deepEqual(await f.api.releaseWrites('a'), released);
  await f.api.bind('b', {...binding, requestId: 'r2', executionId: 'r2'});
  const restarted = await createCoordination(f.options); t.after(() => restarted.close());
  assert.deepEqual((await restarted.snapshot()).writeClaims.map(row => row.taskId), ['b']);
  await assert.rejects(restarted.bind('a', binding), /retired/);
  await assert.rejects(restarted.checkpoint('a', {cursor: 99, summary: 'late write', artifacts: []}), /retired/);
  await assert.rejects(restarted.register(f.spec('a')), /retired/);
  await assert.rejects(restarted.reviewArtifacts('a', {}), /retired/);
  await restarted.register(f.spec('c'));
  await assert.rejects(restarted.bind('c', {...binding, source: {invented: true}}), /retired/);
  assert.deepEqual(await restarted.reconcile('a'), released);
});

test('fence awaits outside store lock and CAS rejects a concurrent checkpoint', async t => {
  let entered, finish;
  const waiting = new Promise(resolve => { entered = resolve; });
  const f = await fixture(t, {fenceExecution: request => { entered(); return new Promise(resolve => { finish = () => resolve({...request, method: 'os-fence', evidence: 'trusted namespace revoked', fencedAt: Date.now()}); }); }});
  await f.api.register(f.spec('a')); await f.api.bind('a', binding);
  f.set({running: false, result: 'failed'}); await f.api.reconcile('a');
  const release = f.api.releaseWrites('a'); await waiting;
  const second = await createCoordination(f.options); t.after(() => second.close());
  await second.checkpoint('a', {cursor: 100, summary: 'new state while fence awaited', artifacts: []});
  finish(); await assert.rejects(release, /changed during fencing/);
  assert.equal((await second.snapshot()).writeClaims.length, 1);
  assert.equal((await second.snapshot()).tasks[0].writeRelease, undefined);
});

test('trusted remote artifact verifier receives only registered identities and fails closed on bad receipt', async t => {
  let seen, corrupt = false;
  const f = await fixture(t, {artifactRoots: [], artifactVerifier: async request => {
    seen = structuredClone(request);
    return {execution: request.execution, method: 'trusted-remote-sha256', evidence: 'host-selected remote descriptor check',
      checks: request.artifacts.map(row => ({...row, sha256: corrupt ? hash('wrong') : row.sha256, size: 17}))};
  }});
  await f.api.register(f.spec('a')); await f.api.bind('a', binding); f.set({running: false, result: 'succeeded'});
  await f.api.reconcile('a');
  corrupt = true; await assert.rejects(f.api.accept('a'), /verifier receipt/);
  assert.equal((await f.api.snapshot()).tasks[0].state, 'awaiting_acceptance');
  corrupt = false; const accepted = await f.api.accept('a', {host: 'attacker', path: '/etc/passwd'});
  assert.equal(accepted.acceptance.method, 'trusted-remote-sha256');
  assert.deepEqual(seen, {taskId: 'a', execution: binding, artifacts: f.spec('a').artifacts});
});

test('remote verification happens outside lock and rejects stale acceptance after checkpoint CAS', async t => {
  let entered, finish;
  const waiting = new Promise(resolve => { entered = resolve; });
  const f = await fixture(t, {artifactVerifier: request => { entered(); return new Promise(resolve => {
    finish = () => resolve({execution: request.execution, method: 'trusted-remote-sha256', evidence: 'trusted check', checks: request.artifacts.map(row => ({...row, size: 17}))});
  }); }});
  await f.api.register(f.spec('a')); await f.api.bind('a', binding); f.set({running: false, result: 'succeeded'});
  await f.api.reconcile('a');
  const acceptance = f.api.accept('a'); await waiting;
  const second = await createCoordination(f.options); t.after(() => second.close());
  await second.checkpoint('a', {cursor: 99, summary: 'changed during remote verification', artifacts: []});
  finish(); await assert.rejects(acceptance, /changed before acceptance/);
  assert.equal((await second.snapshot()).tasks[0].state, 'awaiting_acceptance');
});

test('cached and legacy model observations cannot authorize a constrained bind', async t => {
  const f = await fixture(t); await f.api.register(f.spec('a'));
  const next = {provider: 'authorized', model: 'model'};
  for (const projections of [
    {kind: 'cached', asOfSeq: 42, values: {modelSelection: {next}}},
    {kind: 'sequenced', asOfSeq: 42, values: {model: 'authorized/model'}},
    {values: {modelSelection: {next}}},
  ]) {
    f.remote.status = async () => ({session: {sessionId: 's1', projections}});
    await assert.rejects(f.api.bind('a', binding), /authorizedModels/);
  }
});

test('artifact root directory replacement is rejected despite matching expected file bytes', async t => {
  const f = await fixture(t);
  const trusted = join(f.root, 'pinned'); await mkdir(trusted);
  const api = await createCoordination({...f.options, artifactRoots: [trusted]}); t.after(() => api.close());
  const output = join(trusted, 'out');
  await api.register(f.spec('a', {artifacts: [{path: output, sha256: hash('expected artifact')}]}));
  await api.bind('a', binding); f.set({running: false, result: 'succeeded'});
  await rename(trusted, join(f.root, 'old-pinned')); await mkdir(trusted); await writeFile(output, 'expected artifact');
  await assert.rejects(api.accept('a'), /root identity changed/);
  assert.notEqual((await api.snapshot()).tasks[0].state, 'accepted');
});

test('direct accept without a prior reconciliation CASes original task and commits acceptance', async t => {
  const f = await fixture(t); await f.api.register(f.spec('a')); await f.api.bind('a', binding);
  f.set({running: false, result: 'succeeded'}); await writeFile(join(f.root, 'output'), 'expected artifact');
  assert.equal((await f.api.accept('a')).state, 'accepted');
});

test('native acceptance requires empty live queue and pending input or explicit exact-terminal cold policy', async t => {
  const f = await fixture(t);
  const originalStatus = f.remote.status;
  let state = {cursor: 50, active: true, running: false, queue: [{id: 'next-writer'}], pendingInput: []};
  f.remote.status = async () => { const status = await originalStatus(); status.session.state = state; return status; };
  f.remote.tasks = async () => [{deviceId: 'work', sessionId: 's1', requestId: 'r1', delivery: 'accepted', executions: [{id: 'r1', endedAt: 123, endSeq: 49, result: 'succeeded'}]}];
  const nativeBinding = {...binding, source: {kind: 'native-subagent'}};
  await f.api.register(f.spec('a')); await f.api.bind('a', nativeBinding); f.set({running: false});
  await writeFile(join(f.root, 'output'), 'expected artifact');
  await assert.rejects(f.api.accept('a'), /settle/);
  state = {...state, queue: [], pendingInput: ['question']}; await assert.rejects(f.api.accept('a'), /settle/);
  state = {...state, queue: null, pendingInput: []}; await assert.rejects(f.api.accept('a'), /settle/);
  state = {...state, active: false, cursor: 48}; await assert.rejects(f.api.accept('a'), /settle/);
  state = {...state, cursor: 50}; assert.equal((await f.api.accept('a')).state, 'accepted');
});

test('native idle projection without authoritative state is unknown and cannot accept', async t => {
  const f = await fixture(t); await f.api.register(f.spec('a'));
  await f.api.bind('a', {...binding, source: {kind: 'native-subagent'}});
  f.set({running: false, result: 'succeeded'});
  await writeFile(join(f.root, 'output'), 'expected artifact');
  await assert.rejects(f.api.accept('a'), /settle/);
  assert.equal((await f.api.snapshot()).tasks[0].state, 'unknown');
});

test('pre-spawn write reservation persists across restart, bind inherits claim and batch rollback is atomic', async t => {
  const f = await fixture(t);
  await f.api.registerMany([f.spec('a'), f.spec('b', {writeScopes: f.spec('a').writeScopes})]);
  const before = await readFile(f.options.statePath, 'utf8');
  await assert.rejects(f.api.reserveMany(['a', 'b']), /occupied/);
  assert.equal(await readFile(f.options.statePath, 'utf8'), before);
  const reserved = await f.api.reserveWrites('a');
  assert.ok(reserved.writeReservation.id);
  const restarted = await createCoordination(f.options); t.after(() => restarted.close());
  assert.deepEqual((await restarted.snapshot()).writeClaims.map(row => row.taskId), ['a']);
  await assert.rejects(restarted.bind('b', {...binding, requestId: 'r2', executionId: 'r2'}), /occupied/);
  await assert.rejects(restarted.releaseWrites('a'), /unknown retains/);
  const bound = await restarted.bind('a', binding);
  assert.equal(bound.writeReservation.id, reserved.writeReservation.id);
  await assert.rejects(restarted.reserveWrites('b'), /occupied/);
});

test('fresh reconcile returns sampledAt without rewriting identical persisted observation', async t => {
  let clock = 1000;
  const f = await fixture(t, {now: () => clock}); await f.api.register(f.spec('a')); await f.api.bind('a', binding);
  clock = 2000; const first = await f.api.reconcile('a');
  const before = await readFile(f.options.statePath, 'utf8');
  clock = 3000; const second = await f.api.reconcile('a');
  assert.equal(first.sampledAt, 2000); assert.equal(second.sampledAt, 3000); assert.equal(second.observedAt, 3000);
  assert.equal(second.lastChangedAt, 2000); assert.equal(await readFile(f.options.statePath, 'utf8'), before);
  const restarted = await createCoordination(f.options); t.after(() => restarted.close());
  const stored = (await restarted.snapshot()).tasks[0];
  assert.equal(stored.state, 'unknown'); assert.equal(stored.sampledAt, undefined);
});
