// Composition of the absorbed task centre: one apply mounts the vendored board
// host (which publishes `taskBoard`), then the supervisor, the script
// scheduler and the managed notification worker on the same context, and a
// second apply of the same plugin in one process changes nothing.
//
// Run with: node --import ./modules/supervisor/test-support/register.mjs --test modules/composition.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {access, mkdtemp, writeFile} from 'node:fs/promises';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';

import {apply, Config, inject, resolveConfig} from '../lib/index.mjs';
import {DEFAULT_DSH_HOME, isBoardService, resolveBoardDir, resolveDshHome} from '../lib/vendor-board.mjs';

const TASK_BOARD_TOOLS = ['task_board_create', 'task_board_get', 'task_board_list', 'task_board_manage',
  'task_board_run', 'task_board_schedule', 'task_board_set_parent', 'task_board_update'];
const SUPERVISOR_TOOLS = ['supervisor_coordination', 'supervisor_follow_up', 'supervisor_notification_retry',
  'supervisor_remote', 'supervisor_review', 'supervisor_status'];

/** A minimal but faithful host: every service the board and this plugin resolve. */
function createHost({root, board} = {}) {
  const provided = [];
  const tools = new Map();
  const toolRegistrations = [];
  const routes = new Map();
  const routeRegistrations = [];
  const cleanups = [];
  const sections = [];
  const services = new Map();
  const ctx = {
    effect(factory) { cleanups.push(factory()); return () => {}; },
    on() { return () => {}; },
    get(name) { return services.get(name); },
    provide(name, value) { provided.push(name); services.set(name, value); ctx[name] = value; return () => {}; },
    inject(names, callback) { if (names.every(name => services.has(name))) ctx.ready = callback(ctx); return () => {}; },
    logger: () => ({info() {}, warn() {}, error() {}, debug() {}}),
    typertGateway: {async invoke({namespace, method}) {
      if (namespace === 'session' && method === 'list') return {items: []};
      if (namespace === 'session' && method === 'prompt') return {accepted: true};
      return {};
    }},
    workspaceRegistry: {list: () => [], snapshot: () => ({workspaces: []})},
    agents: {get: () => undefined},
    commands: {async execute() { return {result: ''}; }},
    systemPrompt: {section(section) { sections.push(section.name); return () => {}; }},
    // The Host web server rejects a duplicate route path, and so does this fake:
    // that is what makes a repeated registration visible instead of silent.
    webServer: {register(route) {
      if (routes.has(route.path)) throw new Error(`duplicate route ${route.path}`);
      routes.set(route.path, route.handler);
      routeRegistrations.push(route.path);
      return () => routes.delete(route.path);
    }},
  };
  services.set('timer', {
    timeout(fn, ms) { const timer = setTimeout(fn, ms); timer.unref?.(); return () => clearTimeout(timer); },
    interval(fn, ms) { const timer = setInterval(fn, ms); timer.unref?.(); return () => clearInterval(timer); },
  });
  // The host connection service is the one auth adapter the routes consult; a
  // loopback request with no rejection is the deployment's own browser.
  services.set('connection', {requestRejection: () => undefined});
  services.set('tools', {register(tool) {
    tools.set(tool.name, tool);
    toolRegistrations.push(tool.name);
    return () => tools.delete(tool.name);
  }});
  if (board !== undefined) {
    services.set('taskBoard', board);
    ctx.taskBoard = board;
  }
  return {ctx, provided, tools, toolRegistrations, routes, routeRegistrations, cleanups, sections, services,
    async dispose() { for (const cleanup of cleanups.reverse()) await cleanup?.(); }};
}

/** A stand-in for a board published by another row (the rollback install). */function externalBoard() {
  const tools = new Map();
  const tasks = [];
  return {tools, tasks, isExtensionEnabled: () => true, snapshot: () => ({tasks}), subscribe: () => () => {},
    registerExtension(extension) {
      extension.start({tasks: {get: id => tasks.find(task => task.id === id), rework() {}}, publish() {},
        registerTool(tool) { tools.set(tool.name, tool); return () => {}; }});
      return () => extension.stop();
    }};
}

/** Temp deployment home: the board writes its real ledger-v2.json underneath. */
async function deployment() {
  const root = await mkdtemp(join(tmpdir(), 'task-center-composition-'));
  const home = join(root, 'home');
  const settings = join(root, 'supervisor-settings.json');
  // A real SSH config may resolve the fixture's 'work' alias during the first poll.
  await writeFile(settings, JSON.stringify({sshBinary: '/bin/false', remoteMachines: [{id: 'work', transport: 'ssh', sshHost: 'work',
    port: 22, dshHome: '/data/dsh', workspaceRoots: ['/data/workspace']}]}));
  const config = {
    supervisor: {settingsFile: settings, statePath: join(root, 'notifications.json'), pollMs: 600000},
    cron: {dir: join(root, 'cron'), pollMs: 600000},
    // /bin/true stands in for the python worker: the point is that it starts.
    notifications: {enabled: true, pythonBinary: '/bin/true', routesFile: join(root, 'routes.json'),
      statePath: join(root, 'card-notify.json'), sessionRoot: join(root, 'sessions'), pollMs: 600000, timeoutMs: 5000},
  };
  return {root, home, settings, config};
}

/** One authenticated same-origin read against a registered exact route. */
async function read(host, path) {
  const route = host.routes.get(path);
  assert.equal(typeof route, 'function', `route ${path} must be registered`);
  const res = {writeHead(status, headers) { this.status = status; this.headers = headers || {}; },
    end(body) { this.body = body; }};
  await route({method: 'GET', url: path, headers: {host: 'localhost'}}, res);
  assert.equal(res.status, 200, `${path} answered ${res.status}: ${res.body}`);
  return JSON.parse(res.body);
}

test('one apply mounts the board once and starts supervisor, cron and notifications', async () => {
  const {home, config} = await deployment();
  process.env.DSH_HOME = home;
  const host = createHost();
  try {
    assert.equal(await apply(host.ctx, config), undefined);
    await host.ctx.ready;
    // (a) exactly one board service, published by this apply.
    assert.deepEqual(host.provided, ['taskBoard']);
    assert.ok(isBoardService(host.ctx.taskBoard));
    assert.equal(host.ctx.taskBoard.snapshot().tasks.length, 0);
    // (b) the eight board tools, registered through the host tool registry.
    assert.deepEqual([...host.tools.keys()].filter(name => name.startsWith('task_board_')).sort(), TASK_BOARD_TOOLS);
    // (c) the supervisor extension still registers all its tools.
    assert.deepEqual([...host.tools.keys()].filter(name => name.startsWith('supervisor_')).sort(), SUPERVISOR_TOOLS);
    assert.deepEqual(host.sections, ['plugin:supervisor']);
    // (d) cron and the notification worker are running on the same context.
    assert.ok(host.routes.has('/plugins/dsh-cron/state'));
    assert.ok(host.routes.has('/plugins/dsh-cron/action'));
    const cron = await read(host, '/plugins/dsh-cron/state');
    assert.equal(typeof cron, 'object');
    // The worker's first tick is asynchronous: poll until it recorded its run.
    let notifications = await read(host, '/plugins/dsh-task-center/notifications');
    for (let attempt = 0; attempt < 100 && !notifications.finishedAt; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 20));
      notifications = await read(host, '/plugins/dsh-task-center/notifications');
    }
    assert.equal(notifications.enabled, true);
    assert.ok(notifications.finishedAt, 'the managed worker must have polled at least once');
    // The board keeps its production data location: <DSH_HOME>/task-board.
    await access(join(home, 'task-board', 'ledger-v2.json'));
  } finally {
    await host.dispose();
  }
});

test('a second apply in the same process registers nothing twice', async () => {
  const {home, config} = await deployment();
  process.env.DSH_HOME = home;
  const host = createHost();
  try {
    await apply(host.ctx, config);
    await host.ctx.ready;
    const providedAfterFirst = host.provided.length;
    const toolsAfterFirst = host.toolRegistrations.length;
    const routesAfterFirst = host.routeRegistrations.length;
    const knownRoutes = [...host.routes.keys()].sort();
    assert.equal(await apply(host.ctx, config), undefined);
    await host.ctx.ready;
    assert.equal(host.provided.filter(name => name === 'taskBoard').length, 1);
    assert.equal(host.provided.length, providedAfterFirst);
    assert.equal(host.toolRegistrations.length, toolsAfterFirst);
    assert.equal(host.routeRegistrations.length, routesAfterFirst);
    assert.deepEqual([...host.routes.keys()].sort(), knownRoutes);
  } finally {
    await host.dispose();
  }
});

test('a taskBoard published by another row is reused instead of mounted twice', async () => {
  const {home, config} = await deployment();
  process.env.DSH_HOME = home;
  const board = externalBoard();
  const host = createHost({board});
  try {
    await apply(host.ctx, config);
    await host.ctx.ready;
    assert.deepEqual(host.provided, [], 'the absorbed host must not republish a live taskBoard');
    assert.equal(host.ctx.taskBoard, board);
    assert.deepEqual([...board.tools.keys()].sort(), SUPERVISOR_TOOLS);
    board.tasks.push({id: 'card', title: 'Review', status: 'running', executions: [{id: 'run', sessionId: 'worker'}]});
    const report = await board.tools.get('supervisor_review').execute({taskId: 'card', kind: 'decide', text: 'Continue?'},
      {agent: {session: {id: 'worker'}}});
    assert.equal(report.ok, true);
    const request = {method: 'POST', headers: {host: 'localhost', 'content-type': 'application/json'},
      async *[Symbol.asyncIterator]() {yield Buffer.from(JSON.stringify({action: 'review', args: {op: 'list'}}));}};
    const response = {writeHead(status) {this.status = status;}, end(body) {this.body = body;}};
    await host.routes.get('/plugins/dsh-task-center/action')(request, response);
    assert.equal(response.status, 200);
    assert.equal(JSON.parse(response.body).items[0].id, report.id);
    assert.equal(host.toolRegistrations.filter(name => name.startsWith('task_board_')).length, 0);
  } finally {
    await host.dispose();
  }
});

test('inject is the union of the board host services and the plugin modules', () => {
  assert.deepEqual(inject, ['systemPrompt', 'typertGateway', 'workspaceRegistry', 'webServer', 'agents', 'commands', 'sessions', 'sessionQuery']);
  assert.ok(!inject.includes('taskBoard'), 'the plugin provides taskBoard itself');
  // The row config still accepts the board's own settings-card fields.
  assert.ok(Config.dict.enabled && Config.dict.maxSubtaskDepth && Config.dict.goalVerification);
});

test('every default path derives from DSH_HOME and patch config can move it', () => {
  // With no DSH_HOME the plugin follows the platform layout (like DSH itself);
  // the station layout is reproduced through DSH_HOME, which production sets.
  assert.equal(DEFAULT_DSH_HOME, join(homedir(), '.dsh'));
  assert.equal(resolveDshHome({}), join(homedir(), '.dsh'));
  assert.equal(resolveDshHome({DSH_HOME: '/srv/dsh'}), '/srv/dsh');
  assert.equal(resolveDshHome({DSH_HOME: '/srv/dsh'}, '/opt/dsh'), '/opt/dsh');
  assert.equal(resolveBoardDir({DSH_HOME: '/srv/dsh'}), '/srv/dsh/task-board');
  // The station home: every derived path stays exactly where it was.
  const legacy = resolveConfig({}, {DSH_HOME: '/data/dsh'});
  assert.equal(legacy.supervisor.settingsFile, '/data/dsh/supervisor/settings.json');
  assert.equal(legacy.supervisor.statePath, '/data/dsh/supervisor/notifications.json');
  assert.equal(legacy.cron.dir, '/data/dsh/cron');
  assert.equal(legacy.notifications.routesFile, '/data/dsh/cron/notify-routes.json');
  assert.equal(legacy.notifications.statePath, '/data/dsh/cron/state/card-notify.json');
  assert.equal(legacy.notifications.sessionRoot, '/data/dsh/sessions');
  // A relocated deployment home moves them all.
  const moved = resolveConfig({dshHome: '/srv/dsh'});
  assert.equal(moved.supervisor.settingsFile, '/srv/dsh/supervisor/settings.json');
  assert.equal(moved.cron.dir, '/srv/dsh/cron');
  assert.equal(moved.notifications.sessionRoot, '/srv/dsh/sessions');
  // Individual paths still win over the derived ones.
  assert.equal(resolveConfig({supervisor: {settingsFile: '/x/y.json'}}).supervisor.settingsFile, '/x/y.json');
  assert.equal(resolveConfig({cron: {dir: '/x/cron'}}).cron.dir, '/x/cron');
  assert.equal(resolveConfig({cron: {managedNotifications: false}}).cron.managedNotifications, true);
});
