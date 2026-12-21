import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createCoordination} from './coordination.mjs';
import {summarizeCoordination} from './coordination-host.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'supervision-test-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  let clock = 10_000_000;
  const sessions = new Map();
  const remote = {
    async status(_device, sessionId) {
      return {session: {sessionId, running: true, projections: {kind: 'sequenced', asOfSeq: 1,
        values: {modelSelection: {next: {provider: 'authorized', model: 'model'}}}}}};
    },
    async tasks() {
      return [...sessions].map(([sessionId, row]) => ({deviceId: 'work', sessionId, requestId: row.requestId,
        delivery: 'accepted', waitCursor: 1, executions: [{id: row.executionId}]}));
    },
  };
  const options = {statePath: join(root, 'state.json'), artifactRoots: [root], remote, now: () => clock};
  const api = await createCoordination(options);
  t.after(() => api.close());
  const spec = (id, owner, extra = {}) => ({id, title: id, ownerSessionId: owner, dependencies: [], priority: 1, capabilities: [],
    allowedDevices: ['work'], authorizedModels: ['authorized/model'], writeScopes: [{resource: 'repo', path: join(root, id)}],
    artifacts: [{path: join(root, `${id}-artifact`), sha256: hash('artifact')}], ...extra});
  const binding = id => ({device: 'work', sessionId: `s-${id}`, requestId: `r-${id}`, executionId: `r-${id}`});
  const bindRunning = async id => {
    const execution = binding(id);
    sessions.set(execution.sessionId, {requestId: execution.requestId, executionId: execution.executionId});
    await api.bind(id, execution);
    assert.equal((await api.reconcile(id)).state, 'running');
  };
  return {root, api, options, spec, binding, bindRunning, advance: ms => {clock += ms;}};
}

test('a checkpoint touching another active task scope pauses work with checkpoint, rollback and a correction for the digital supervisor', async t => {
  const f = await fixture(t);
  await f.api.register(f.spec('first', 'supervisor-session'));
  await f.api.register(f.spec('second', 'supervisor-session'));
  await f.bindRunning('first');
  await f.bindRunning('second');
  await f.api.checkpoint('first', {cursor: 1, summary: '写第二份草稿', artifacts: [join(f.root, 'second', 'draft.md')]});
  const report = await f.api.supervise({stallMs: 60_000});
  const finding = report.findings.find(row => row.taskId === 'first' && row.reason === 'scope-conflict');
  assert.ok(finding);
  assert.deepEqual(finding.relatedTaskIds, ['second']);
  assert.deepEqual(report.paused, ['first']);
  assert.deepEqual(report.alreadyPaused, []);
  const [conclusion] = report.conclusions;
  assert.equal(conclusion.taskId, 'first');
  assert.equal(conclusion.to, 'supervisor-session');
  assert.match(conclusion.correction, /已暂停.*second/);
  assert.equal(conclusion.checkpoint.cursor, 1);
  assert.equal(conclusion.checkpoint.summary, '写第二份草稿');
  assert.equal(conclusion.rollback.cursor, 0);
  assert.deepEqual(conclusion.rollback.execution, f.binding('first'));
  const paused = (await f.api.snapshot()).tasks.find(task => task.id === 'first');
  assert.equal(paused.supervision.hold.state, 'paused');
  assert.equal(paused.supervision.hold.handoff.to, 'supervisor-session');
  const summary = summarizeCoordination(await f.api.snapshot(), {statePath: f.options.statePath});
  assert.equal(summary.supervision.paused, 1);
  assert.equal(summary.supervision.holds[0].taskId, 'first');
  assert.equal(summary.supervision.holds[0].to, 'supervisor-session');
  await assert.rejects(f.api.checkpoint('first', {cursor: 2, summary: '继续', artifacts: []}), /paused for supervision/);
  const reopened = await createCoordination({...f.options});
  t.after(() => reopened.close());
  assert.equal((await reopened.snapshot()).tasks.find(task => task.id === 'first').supervision.hold.reason, 'scope-conflict');
  const resumed = await f.api.resume('first');
  assert.equal(resumed.supervision.hold, undefined);
  assert.ok(resumed.supervision.resumedAt >= 10_000_000);
  await f.api.checkpoint('first', {cursor: 2, summary: '改正后继续', artifacts: []});
  const again = await f.api.supervise({stallMs: 60_000});
  assert.equal(again.alreadyPaused.includes('first'), false);
});

test('a running task without new checkpoints is detected as stalled and paused until resumed', async t => {
  const f = await fixture(t);
  await f.api.register(f.spec('slow', 'owner-slow'));
  await f.bindRunning('slow');
  assert.deepEqual((await f.api.supervise({stallMs: 60_000})).findings, []);
  f.advance(60_000);
  const report = await f.api.supervise({stallMs: 60_000});
  assert.deepEqual(report.paused, ['slow']);
  const finding = report.findings.find(row => row.taskId === 'slow');
  assert.equal(finding.reason, 'stalled');
  const conclusion = report.conclusions.find(row => row.taskId === 'slow');
  assert.equal(conclusion.to, 'owner-slow');
  const task = (await f.api.snapshot()).tasks[0];
  assert.equal(task.supervision.hold.reason, 'stalled');
  assert.equal(task.supervision.hold.checkpoint.cursor, 1);
  assert.match(task.supervision.hold.checkpoint.summary, /绑定基线：slow/);
  assert.equal(task.supervision.hold.rollback.cursor, 0);
  assert.equal(task.supervision.hold.rollback.recordedAt, task.boundAt);
  const second = await f.api.supervise({stallMs: 60_000});
  assert.deepEqual(second.paused, []);
  assert.deepEqual(second.alreadyPaused, ['slow']);
  await f.api.resume('slow');
  await f.api.checkpoint('slow', {cursor: 1, summary: '完成第一步', artifacts: []});
  f.advance(30_000);
  assert.deepEqual((await f.api.supervise({stallMs: 60_000})).findings, []);
});

test('direction drift outside declared scope and from an explicit supervisor report pauses the task', async t => {
  const f = await fixture(t);
  await f.api.register(f.spec('drifting', 'owner-drift'));
  await f.bindRunning('drifting');
  await f.api.checkpoint('drifting', {cursor: 1, summary: '开始做支付', artifacts: [join(f.root, 'elsewhere', 'pay.ts')]});
  const report = await f.api.supervise({stallMs: 60_000});
  assert.deepEqual(report.paused, ['drifting']);
  assert.equal(report.findings[0].reason, 'direction-drift');
  assert.match(report.conclusions[0].correction, /超出.*写入范围/);
  await f.api.resume('drifting');
  await f.api.checkpoint('drifting', {cursor: 2, summary: '回到登记范围', artifacts: []});
  await f.api.register(f.spec('manual', 'owner-manual'));
  await f.bindRunning('manual');
  const manual = await f.api.supervise({stallMs: 60_000, drift: [{taskId: 'manual', detail: '产物改成与目标无关的登录页'}]});
  assert.deepEqual(manual.paused, ['manual']);
  assert.equal(manual.findings.find(row => row.taskId === 'manual').reason, 'direction-drift');
  assert.match(manual.findings.find(row => row.taskId === 'manual').detail, /登录页/);
  await assert.rejects(f.api.supervise({drift: [{taskId: 'missing', detail: 'x'}]}), /Unknown coordination task/);
});

test('overlapping active write scopes are all paused and handed to their digital supervisors', async t => {
  const root = await mkdtemp(join(tmpdir(), 'supervision-overlap-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const path = join(root, 'state.json');
  const task = id => ({
    id, title: id, ownerSessionId: `owner-${id}`, dependencies: [], priority: 1, capabilities: [], allowedDevices: ['work'],
    authorizedModels: [], writeScopes: [{resource: 'repo', path: join(root, 'shared')}],
    artifacts: [{path: join(root, `${id}-out`), sha256: hash('out')}], state: 'unknown', createdAt: 1, checkpoints: [],
    execution: {device: 'work', sessionId: `s-${id}`, requestId: `r-${id}`, executionId: `r-${id}`}, boundAt: 1,
  });
  const tasks = [task('a'), task('b')].map(task => ({...task, spec: {...task}}));
  await writeFile(path, JSON.stringify({version: 1, tasks}));
  const api = await createCoordination({statePath: path, artifactRoots: [root], now: () => 5000});
  t.after(() => api.close());
  const report = await api.supervise({stallMs: 60_000});
  assert.deepEqual(new Set(report.paused), new Set(['a', 'b']));
  assert.equal(report.conclusions.length, 2);
  assert.ok(report.findings.every(row => row.reason === 'scope-conflict'));
  const saved = (await api.snapshot()).tasks;
  assert.ok(saved.every(task => task.supervision.hold.reason === 'scope-conflict' && task.supervision.hold.relatedTaskIds.length === 1));
  assert.deepEqual(new Set(report.conclusions.map(row => row.to)), new Set(['owner-a', 'owner-b']));
});
