// The board binds every new card to the conversation that created it and
// launches the card's execution Session under that conversation.
//
// The Host stamps sourceSessionId from the action's initiator (a request body
// cannot set it), and the runner passes it to session/create as parentSession
// with origin 'task'. This harness mounts the real vendored host service with a
// stub session gateway, so it observes the exact wire arguments the failure
// would hide.
//
// Run with: node --import ./modules/supervisor/test-support/register.mjs --test modules/board/source-session.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {mountBoardHost} from '../../lib/vendor-board.mjs';

/** The subset of the Host context the vendored board host resolves. */
function createBoardHost({home, calls}) {
  const routes = new Map();
  const cleanups = [];
  const services = new Map();
  const ctx = {
    effect(factory) {cleanups.push(factory()); return () => {}},
    on() {return () => {}},
    get(name) {return services.get(name)},
    provide(name, value) {services.set(name, value); ctx[name] = value; return () => {}},
    inject(names, callback) {return names.every(name => services.has(name)) ? callback(ctx) : () => {}},
    logger: () => ({info() {}, warn() {}, error() {}, debug() {}}),
    typertGateway: {async invoke(request) {
      calls.push(request);
      if (request.namespace === 'session' && request.method === 'create') return {sessionId: 'session-exec'};
      if (request.namespace === 'session' && request.method === 'rename') return {title: 'exec', seq: 1};
      return {items: []};
    }},
    // The card's creator is a member of one workspace, which the create action
    // inherits exactly as a real deployment's registry does.
    workspaceRegistry: {
      list: () => [{id: 'ws-1', path: '/tmp/source-session-ws', title: 'ws', sessionIds: ['session-source']}],
      snapshot: () => ({workspaces: []}),
    },
    agents: {get: () => undefined},
    commands: {async execute() {return {result: ''}}},
    systemPrompt: {section() {return () => {}}},
    webServer: {register(route) {
      if (routes.has(route.path)) throw new Error(`duplicate route ${route.path}`);
      routes.set(route.path, route.handler);
      return () => routes.delete(route.path);
    }},
  };
  services.set('timer', {
    timeout(fn, ms) {const timer = setTimeout(fn, ms); timer.unref?.(); return () => clearTimeout(timer)},
    interval(fn, ms) {const timer = setInterval(fn, ms); timer.unref?.(); return () => clearInterval(timer)},
  });
  services.set('connection', {requestRejection: () => undefined});
  services.set('tools', {register() {return () => {}}});
  return {ctx, routes, home, cleanups, async dispose() {for (const cleanup of cleanups.reverse()) await cleanup?.()}};
}

async function sleep(ms) {
  await new Promise(resolve => setTimeout(resolve, ms));
}

test('a new card binds its creator and launches the run under that conversation', async t => {
  const root = await mkdtemp(join(tmpdir(), 'task-center-source-session-'));
  process.env.DSH_HOME = join(root, 'home');
  const calls = [];
  const host = createBoardHost({home: process.env.DSH_HOME, calls});
  mountBoardHost(host.ctx, {});
  t.after(async () => {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  });

  const created = host.ctx.taskBoard.apply('source-session-create', {
    kind: 'create', id: 'task-source-session',
    input: {title: 'Bind the creator', description: '', prompt: 'do the work'},
  }, 'session-source');
  const task = created.tasks.find(item => item.id === 'task-source-session');
  assert.equal(task?.sourceSessionId, 'session-source', 'the Host stamps the creating conversation');
  assert.equal(task?.workspaceId, 'ws-1', 'the creator workspace is still inherited');

  host.ctx.taskBoard.apply('source-session-run', {kind: 'run', taskId: 'task-source-session'}, 'session-runner');

  const deadline = Date.now() + 5000;
  let create;
  while (create === undefined && Date.now() < deadline) {
    create = calls.find(call => call.namespace === 'session' && call.method === 'create');
    if (create === undefined) await sleep(20);
  }
  assert.ok(create, 'the run must create a Session');
  // A Remote method takes its one `request` parameter under that wire key.
  const request = create.args.request;
  assert.equal(request?.parentSessionId, 'session-source', 'the launch joins the card creator, not the runner');
  assert.equal(request?.origin, 'task');
  assert.equal(request?.workspaceId, 'ws-1');
});
