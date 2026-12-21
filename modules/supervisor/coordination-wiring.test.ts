import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {apply} from '../../lib/index.mjs';

const OWNER = 'session-owner';
const OTHER = 'session-other';

async function fixture(t, coordination) {
  const root = await mkdtemp(join(tmpdir(), 'coordination-wiring-'));
  const cleanups = [];
  t.after(async () => {for (const cleanup of cleanups.reverse()) await cleanup?.(); await rm(root, {recursive: true, force: true});});
  const settingsFile = join(root, 'settings.json');
  await writeFile(settingsFile, JSON.stringify({followUpStatePath: join(root, 'followups.json'),
    ...(coordination ? {coordination} : {})}));
  const routes = new Map(), tools = new Map();
  const task = {id: 'board-1', title: 'Board task', status: 'done', executions: [
    {id: 'exec-1', sessionId: 'session-a', initiatedBy: OWNER, startedAt: 1, endedAt: 2, result: 'succeeded'}]};
  const live = {running: false, active: false, cursor: 12, queue: null, pendingInput: []};
  const projections = {kind: 'sequenced', asOfSeq: 12, values: {modelSelection: {next: {provider: 'authorized', model: 'model'}}}};
  const ctx = {
    inject(names, callback) {assert.deepEqual(names, ['taskBoard']); this.ready = callback(this); return () => {};},
    effect(factory) {cleanups.push(factory());},
    get: () => ({requestRejection: () => undefined}),
    workspaceRegistry: {archivedSessionIds: []},
    agents: new Map(),
    sessions: new Map(),
    taskBoard: {snapshot: () => ({tasks: [task]}), subscribe: () => () => {}, registerExtension(extension) {
      extension.start({tasks: {get: id => (id === task.id ? task : undefined)}, publish() {},
        registerTool(tool) {tools.set(tool.name, tool); return () => {};}});
      return () => extension.stop();
    }},
    typertGateway: {invoke: async ({method}) => {
      if (method === 'list') return {items: [{sessionId: 'session-a', cwd: root, origin: 'session', running: false}]};
      if (method === 'projections') return projections;
      if (method === 'state') return {...live};
      if (method === 'prompt') return {accepted: true};
      throw new Error(`unexpected native method ${method}`);
    }},
    systemPrompt: {section: () => () => {}},
    webServer: {register(route) {routes.set(route.path, route.handler); return () => routes.delete(route.path);}},
  };
  const service = await apply(ctx, {supervisor: {settingsFile, statePath: join(root, 'notifications.json'), deviceName: 'nas', pollMs: 600000,
    localListMs: 600000}, cron: {dir: join(root, 'cron'), pollMs: 600000},
    notifications: {enabled: false, routesFile: join(root, 'routes.json'), statePath: join(root, 'managed.json'), sessionRoot: root}});
  await ctx.ready;
  const post = (path, body) => {
    const payload = Buffer.from(JSON.stringify(body));
    const req = {method: 'POST', headers: {'content-type': 'application/json'},
      [Symbol.asyncIterator]: async function* () {yield payload;}};
    const res = {writeHead(status, headers) {this.status = status; this.headers = headers || {};}, end(value) {this.body = value;}};
    return Promise.resolve(routes.get(path)(req, res)).then(() => res);
  };
  const stateRoute = () => {
    const res = {writeHead(status, headers) {this.status = status; this.headers = headers || {};}, end(body) {this.body = body;}};
    return Promise.resolve(routes.get('/plugins/dsh-supervisor/state')({method: 'GET', headers: {}}, res)).then(() => res);
  };
  const tool = name => tools.get(name);
  const run = async (args, sessionId = OWNER) => tool('supervisor_coordination').execute(args, {agent: {session: {id: sessionId}}, callId: 'call-1'});
  return {root, service, routes, tools, tool, run, stateRoute, post, task, settingsFile, ctx};
}

const spec = (root, id, extra = {}) => ({id, title: id, dependencies: [], priority: 1, capabilities: [], allowedDevices: ['nas'],
  authorizedModels: ['authorized/model'], writeScopes: [{resource: 'shared-repo', path: join(root, id)}],
  artifacts: [{path: join(root, `${id}-artifact`), sha256: 'a'.repeat(64)}], ...extra});

test('task-center exposes one coordination tool, keeps its state shape and scopes changes to the owner', async t => {
  const f = await fixture(t);
  assert.ok(f.tool('supervisor_coordination'), 'the coordination tool is registered next to the existing tools');
  for (const name of ['supervisor_status', 'supervisor_follow_up', 'supervisor_notification_retry']) assert.ok(f.tool(name), `${name} stays registered`);

  const registered = await f.run({action: 'register', input: JSON.stringify(spec(f.root, 'a'))});
  assert.equal(registered.id, 'a');
  assert.equal(registered.state, 'pending');
  assert.equal(registered.ownerSessionId, OWNER);

  const state = JSON.parse((await f.stateRoute()).body);
  for (const key of ['device', 'tasks', 'sessions', 'devices', 'notifications', 'followups', 'localSessionsObservation']) assert.ok(key in state, `${key} is unchanged`);
  assert.equal(state.coordination.status, 'ready');
  assert.equal(state.coordination.counts.pending, 1);
  assert.equal(state.coordination.autoExecution, false);

  assert.equal((await f.run({action: 'snapshot'})).tasks.length, 1);
  const duplicate = await f.run({action: 'register', input: JSON.stringify(spec(f.root, 'a'))});
  assert.equal(duplicate.id, 'a', 'an identical re-registration is idempotent');
  const stolen = await f.run({action: 'register', input: JSON.stringify(spec(f.root, 'a', {title: 'hijack'}))}, OTHER);
  assert.equal(stolen.ok, false);
  assert.match(stolen.error, /different immutable requirements/);

  const routed = await f.post('/plugins/dsh-task-center/action', {action: 'coordination', args: {action: 'snapshot'},
    supervisorSessionId: OWNER, requestId: 'request-1'});
  assert.equal(routed.status, 200);
  assert.equal(JSON.parse(routed.body).tasks.length, 1, 'the existing action route reaches the coordination tool');
  const anonymous = await f.post('/plugins/dsh-task-center/action', {action: 'coordination', args: {action: 'snapshot'}});
  assert.equal(anonymous.status, 400);
  assert.match(JSON.parse(anonymous.body).error, /supervisorSessionId-and-stable-requestId-required/);
  const unknown = await f.post('/plugins/dsh-task-center/action', {action: 'coordination', args: {action: 'launch-missiles'},
    supervisorSessionId: OWNER, requestId: 'request-1'});
  assert.equal(unknown.status, 400);
  assert.match(JSON.parse(unknown.body).error, /unknown-coordination-action/);
});

test('bind refuses native children and unverifiable executions', async t => {
  const f = await fixture(t);
  await f.run({action: 'register', input: JSON.stringify(spec(f.root, 'a'))});
  const native = await f.run({action: 'bind', taskId: 'a', input: JSON.stringify({device: 'nas', sessionId: 'session-a',
    requestId: 'exec-1', executionId: 'exec-1', source: {kind: 'native-subagent', parentSessionId: OWNER, mode: 'continuable'}})});
  assert.equal(native.ok, false);
  assert.match(native.error, /Native subagent executions are not observable/);
  const invented = await f.run({action: 'bind', taskId: 'a', input: JSON.stringify({device: 'nas', sessionId: 'session-a',
    requestId: 'invented', executionId: 'invented'})});
  assert.equal(invented.ok, false);
  assert.match(invented.error, /exact execution id/);
  assert.equal((await f.run({action: 'snapshot'})).tasks[0].state, 'pending', 'a refused bind leaves the task untouched');
});

test('a broken coordination store never prevents the rest of the plugin from loading', async t => {
  const f = await fixture(t, {artifactRoots: ['/nonexistent-artifact-root-for-coordination']});
  const state = JSON.parse((await f.stateRoute()).body);
  assert.equal(state.coordination.status, 'unknown');
  assert.ok(state.coordination.error);
  assert.ok(Array.isArray(state.tasks));
  const refused = await f.run({action: 'snapshot'});
  assert.equal(refused.ok, false);
  assert.match(refused.error, /协调不可用/);
});

test('coordination can be disabled without touching the existing state contract', async t => {
  const f = await fixture(t, {enabled: false});
  const state = JSON.parse((await f.stateRoute()).body);
  assert.equal(state.coordination.status, 'disabled');
  assert.equal(state.coordination.enabled, false);
  assert.ok(state.tasks.length >= 1, 'task tracking keeps working');
  const refused = await f.run({action: 'snapshot'});
  assert.equal(refused.ok, false);
  assert.match(refused.error, /协调未启用/);
});

test('the digital supervisor receives paused corrections and only the task owner can resume', async t => {
  const f = await fixture(t);
  await f.run({action: 'register', input: JSON.stringify(spec(f.root, 'a'))});
  const bound = await f.run({action: 'bind', taskId: 'a', input: JSON.stringify({device: 'nas', sessionId: 'session-a', requestId: 'exec-1', executionId: 'exec-1'})});
  assert.equal(bound.id, 'a');
  const report = await f.run({action: 'supervise', input: JSON.stringify({drift: [{taskId: 'a', detail: '开始改成与目标无关的页面'}]})});
  assert.deepEqual(report.paused, ['a']);
  assert.equal(report.conclusions[0].to, OWNER);
  assert.equal(report.deliveries[0].status, 'caller_handles');
  assert.match(report.conclusions[0].correction, /开始改成与目标无关的页面/);
  const frozen = await f.run({action: 'checkpoint', taskId: 'a', input: JSON.stringify({cursor: 1, summary: '继续', artifacts: []})});
  assert.equal(frozen.ok, false);
  assert.match(frozen.error, /paused for supervision/);
  const stolen = await f.run({action: 'resume', taskId: 'a'}, OTHER);
  assert.equal(stolen.ok, false);
  assert.match(stolen.error, /只有登记该任务的主管会话/);
  const resumed = await f.run({action: 'resume', taskId: 'a'});
  assert.equal(resumed.supervision.hold, undefined);
  const next = await f.run({action: 'checkpoint', taskId: 'a', input: JSON.stringify({cursor: 1, summary: '改正后继续', artifacts: []})});
  assert.equal(next.id, 'a');
  const state = JSON.parse((await f.stateRoute()).body);
  assert.equal(state.coordination.supervision.paused, 0);
  assert.deepEqual(state.coordination.supervision.holds, []);
});

test('a supervisor session hands its conclusion to the owning digital supervisor session', async t => {
  const f = await fixture(t);
  f.ctx.agents.set(OWNER, {id: OWNER, status: 'idle', inbox: {nextTurn: [], nextStep: []},
    session: {id: OWNER, header: {id: OWNER, origin: 'user'}, snapshotEvents: () => [], events: []}});
  await f.run({action: 'register', input: JSON.stringify(spec(f.root, 'a'))});
  await f.run({action: 'bind', taskId: 'a', input: JSON.stringify({device: 'nas', sessionId: 'session-a', requestId: 'exec-1', executionId: 'exec-1'})});
  const report = await f.run({action: 'supervise', input: JSON.stringify({drift: [{taskId: 'a', detail: '方向偏离'}]})}, OTHER);
  assert.deepEqual(report.paused, ['a']);
  assert.equal(report.conclusions[0].to, OWNER);
  assert.equal(report.deliveries[0].status, 'queued');
  assert.equal(report.deliveries[0].receipt, `supervision-a-${report.conclusions[0].at}`);
  const stolen = await f.run({action: 'resume', taskId: 'a'}, OTHER);
  assert.equal(stolen.ok, false);
  const resumed = await f.run({action: 'resume', taskId: 'a'}, OWNER);
  assert.equal(resumed.supervision.hold, undefined);
});
