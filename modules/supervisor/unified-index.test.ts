import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm, copyFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {apply, resolveConfig} from '../../lib/index.mjs';
import {apply as applySupervisor} from './index.mjs';
import {Readable} from 'node:stream';

function call(handler, url, {method = 'GET', headers = {}} = {}) {
  const res = {writeHead(status, headers) {this.status = status; this.headers = headers || {};}, end(body) {this.body = body;}};
  return Promise.resolve(handler({method, url, headers}, res)).then(() => res);
}

test('index keeps the panel private and supervisor bounds and authenticates cached reads', async () => {
  const root = await mkdtemp(join(tmpdir(), 'supervisor-panel-'));
  const cleanups = [];
  try {
    const fixture = join(root, 'fake-ssh.mjs');
    // This child is an isolated protocol fixture, never an SSH or DSH service.
    await writeFile(fixture, `#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on('end',()=>process.stdout.write(JSON.stringify({ok:true,value:{observedAt:'sample',sessions:Array.from({length:120},(_,i)=>({sessionId:'remote-'+i,title:'Remote',running:false,projections:{values:{title:'Remote'},private:'projection-secret'.repeat(1000)}}))}})));\n`, {mode: 0o700});
    const settings = join(root, 'settings.json');
    await writeFile(settings, JSON.stringify({followUpStatePath: join(root, 'followups.json'), sshBinary: fixture,
      remoteMachines: [{id: 'work', port: 1234, sshHost: 'fixture', dshHome: '/fake', workspaceRoots: ['/fake/workspace']}]}));
    await writeFile(join(root, 'followups.json'), JSON.stringify({version: 1, records: Array.from({length: 120}, (_, i) => ({
      id: `follow-${i}`, taskId: 'task-0', initiatedBy: 'owner', baselineExecutionId: 'baseline', instructions: 'private instructions',
      text: 'full followup '.repeat(250), status: 'dispatched'}))}));
    await writeFile(join(root, 'notifications.json'), JSON.stringify({version: 1, activatedAt: Date.now(), baselineDone: true,
      records: Object.fromEntries(Array.from({length: 120}, (_, i) => [`notice-${i}`, {id: `notice-${i}`, taskId: 'task-0',
        title: 'Full title', summary: 'full summary '.repeat(500), result: 'succeeded', chat: {status: 'sent', headers: {private: 'never-return'}}, push: {status: 'skipped'}}]))}));
    const routes = new Map(), tools = new Map();
    let denied = 0, listCalls = 0;
    const tasks = Array.from({length: 120}, (_, i) => ({id: `task-${i}`, title: 'Task', description: 'private description '.repeat(20), prompt: 'private prompt '.repeat(20), status: 'todo', sourceSessionId: i % 2 === 0 ? 'session-owner' : 'session-other', executions: []}));
    const sessions = Array.from({length: 120}, (_, i) => ({sessionId: `local-${i}`, title: 'Local', running: false, cwd: '/private/cwd', projections: {secret: 'local-secret'}}));
    const ctx = {
      inject(names, callback) {assert.deepEqual(names, ['taskBoard']); this.ready = callback(this); return () => {};},
      effect(factory) {cleanups.push(factory());}, get: () => ({requestRejection: () => denied || undefined}),
      taskBoard: {snapshot: () => ({tasks}), subscribe: () => () => {}, registerExtension(extension) {
        extension.start({tasks: {get: id => tasks.find(t => t.id === id), rework() {throw new Error('running followup must queue');}}, publish() {}, registerTool(tool) {tools.set(tool.name, tool); return () => {};}});
        return () => extension.stop();
      }},
      typertGateway: {async invoke({method}) {assert.equal(method, 'list'); listCalls++; return {items: sessions};}},
      systemPrompt: {section: () => () => {}},
      webServer: {register(route) {routes.set(route.path, route.handler); return () => routes.delete(route.path);}},
    };
    const routesFile = join(root, 'routes.json');
    await writeFile(routesFile, JSON.stringify({routes: {}}));
    assert.equal(await apply(ctx, {supervisor: {settingsFile: settings, statePath: join(root, 'notifications.json'), deviceName: 'nas', pollMs: 600000}, cron: {dir: join(root, 'cron'), pollMs: 600000}, notifications: {enabled: false, routesFile, statePath: join(root, 'managed.json'), sessionRoot: root}}), undefined);
    await ctx.ready;
    const stateRoute = routes.get('/plugins/dsh-supervisor/state');
    assert.equal(routes.has('/plugins/dsh-task-center/panel'), false);
    // The panel handler remains internal. Mount a separate supervisor with its own state.
    const panelRoot = await mkdtemp(join(root, 'internal-'));
    const panelSettings = join(panelRoot, 'settings.json');
    await copyFile(join(root, 'followups.json'), join(panelRoot, 'followups.json'));
    await copyFile(join(root, 'notifications.json'), join(panelRoot, 'notifications.json'));
    await writeFile(panelSettings, JSON.stringify({...JSON.parse(await readFile(settings, 'utf8')), followUpStatePath: join(panelRoot, 'followups.json')}));
    let panelLists = 0;
    const service = await applySupervisor({...ctx, get: name => ctx.get(name), webServer: {register: () => () => {}},
      typertGateway: {async invoke({method}) {assert.equal(method, 'list'); panelLists++; return {items: sessions};}}},
      {settingsFile: panelSettings, statePath: join(panelRoot, 'notifications.json'), deviceName: 'nas', pollMs: 600000});
    const panelRoute = service.panelHandler;
    assert.equal(typeof panelRoute, 'function');
    assert.equal(routes.has('/api/supervisor/status'), false);
    // Await only the isolated child protocol fixture, bounded to two seconds.
    let legacy;
    for (let i = 0; i < 200; i++) {
      legacy = JSON.parse((await call(stateRoute, '/plugins/dsh-supervisor/state')).body);
      if (legacy.devices[0]?.sessions?.length && service.status().devices[0]?.sessions?.length) break;
      await delay(10);
    }
    assert.equal(legacy.devices[0]?.online, true);
    // `coordination` is the one additive key the port introduces; every legacy key keeps its place.
    assert.deepEqual(Object.keys(legacy), ['device', 'automaticNotifications', 'pushEnabled', 'refreshedAt', 'error', 'tasks', 'sessions', 'devices', 'notifications', 'followups', 'localSessionsObservation', 'coordination']);
    assert.equal(legacy.sessions.length, 120);
    assert.equal(legacy.sessions[0].cwd, '/private/cwd');
    assert.equal(legacy.devices[0].sessions.length, 120);
    assert.ok(legacy.devices[0].sessions[0].projections.private.includes('projection-secret'));
    assert.deepEqual(legacy.devices[0].workspaceRoots, ['/fake/workspace']);
    const legacyBytes = Buffer.byteLength(JSON.stringify(legacy));
    assert.ok(legacyBytes > 1000000);
    const response = (await call(panelRoute, '/plugins/dsh-supervisor/panel'));
    assert.equal(response.status, 200);
    const panel = JSON.parse(response.body);
    assert.deepEqual(panel.sections.devices.items[0].workspaceRoots, ['/fake/workspace']);
    assert.equal(panel.sections.sessions.items.length, 20);
    assert.equal(panel.sections.remoteSessions.items.length, 20);
    assert.equal(panel.counts.remoteSessions, 120);
    assert.equal(panel.counts.tasks, 120);
    assert.equal(panel.sections.notifications.items.length, 20);
    assert.equal(panel.sections.followups.items.length, 20);
    const filtered = JSON.parse((await call(panelRoute, '/panel?section=remoteSessions&device=work&page=6')).body);
    assert.equal(filtered.sections.remoteSessions.items[0].sessionId, 'remote-100');
    assert.equal((await call(panelRoute, '/panel?section=remoteSessions&device=unknown')).status, 400);
    const followDetail = (await call(panelRoute, '/panel?section=followups&id=follow-0'));
    assert.equal(JSON.parse(followDetail.body).detail.text, 'full followup '.repeat(250));
    assert.equal((await call(panelRoute, '/panel?section=followups&id=follow-0', {headers: {'if-none-match': followDetail.headers.etag}})).status, 304);
    const noticeDetail = (await call(panelRoute, '/panel?section=notifications&id=notice-0'));
    assert.equal(JSON.parse(noticeDetail.body).detail.summary.length, 6500);
    assert.ok(!noticeDetail.body.includes('never-return'));
    assert.equal((await call(panelRoute, '/panel?section=notifications&id=missing')).status, 404);
    assert.equal((await call(panelRoute, '/panel?section=notifications&id=notice-0&page=1')).status, 400);
    for (const forbidden of ['projection-secret', 'local-secret', 'projections', '/private/cwd']) assert.ok(!response.body.includes(forbidden));
    assert.ok(Buffer.byteLength(response.body) < 20000);
    assert.equal((await call(panelRoute, '/panel', {headers: {'if-none-match': response.headers.etag}})).status, 304);
    for (const url of ['/panel?page=0', '/panel?limit=51', '/panel?path=/tmp', '/panel?section=unknown']) assert.equal((await call(panelRoute, url)).status, 400);
    assert.equal((await call(panelRoute, '/panel', {method: 'POST'})).status, 405);
    denied = 401;
    assert.equal((await call(panelRoute, '/panel', {headers: {'if-none-match': response.headers.etag}})).status, 401);
    assert.equal((await call(stateRoute, '/state')).status, 401);
    denied = 403;
    assert.equal((await call(panelRoute, '/panel')).status, 403);
    ctx.get = () => ({requestRejection: () => 401});
    assert.equal((await call(panelRoute, '/panel')).status, 401);
    assert.equal((await call(stateRoute, '/state')).status, 401);
    ctx.get = () => undefined;
    assert.equal((await call(panelRoute, '/panel')).status, 403);
    assert.equal((await call(stateRoute, '/state')).status, 403);
    assert.equal(panelLists, 1);
    assert.equal(listCalls, 1, 'panel reads must not trigger native list collection');
    assert.ok(tools.has('supervisor_status'));
    denied = 0; ctx.get = () => ({requestRejection: () => denied || undefined});
    const unified = JSON.parse((await call(routes.get('/plugins/dsh-task-center/state'), '/state')).body);
    assert.deepEqual(Object.keys(unified), ['supervisor', 'cron', 'notifications']);
    assert.equal(unified.supervisor.sessions.length, 120);
    assert.equal(unified.notifications.enabled, false);
    // The read-only Conversation task list sits behind the same guard, filters by
    // source Session and returns bounded summaries only.
    const tasksPath = '/plugins/dsh-task-center/session-tasks';
    assert.ok(routes.has(tasksPath));
    const listResponse = await call(routes.get(tasksPath), `${tasksPath}?sessionId=session-owner`);
    assert.equal(listResponse.status, 200);
    const taskList = JSON.parse(listResponse.body);
    assert.deepEqual(Object.keys(taskList), ['ok', 'sessionId', 'tasks']);
    assert.equal(taskList.ok, true);
    assert.equal(taskList.sessionId, 'session-owner');
    assert.equal(taskList.tasks.length, 60);
    assert.equal(taskList.tasks.every(row => row.title === 'Task' && row.status === 'todo'), true);
    for (const row of taskList.tasks) {
      assert.deepEqual(Object.keys(row).sort(), ['depth', 'id', 'status', 'title']);
    }
    assert.equal(listResponse.body.includes('private prompt'), false, 'card prompts never reach the task list');
    assert.equal(listResponse.body.includes('private description'), false, 'card descriptions never reach the task list');
    assert.equal(listResponse.body.includes('updatedAt'), false, 'timestamps are not part of the task list');
    assert.equal((await call(routes.get(tasksPath), `${tasksPath}?sessionId=bad`)).status, 400);
    assert.equal((await call(routes.get(tasksPath), tasksPath)).status, 400);
    assert.equal((await call(routes.get(tasksPath), `${tasksPath}?sessionId=session-owner`, {method: 'POST'})).status, 405);
    denied = 401;
    ctx.get = () => ({requestRejection: () => denied || undefined});
    assert.equal((await call(routes.get(tasksPath), `${tasksPath}?sessionId=session-owner`)).status, 401);
    denied = 0;
    ctx.get = () => ({requestRejection: () => denied || undefined});
    assert.deepEqual(Object.keys(JSON.parse((await call(routes.get('/plugins/dsh-cron/state'), '/cron')).body)), Object.keys(unified.cron));
    assert.ok(routes.has('/plugins/dsh-cron/action'));
    assert.equal(resolveConfig().supervisor.localListMs, 15000);
    assert.equal(resolveConfig().supervisor.localListTimeoutMs, 12000);
    assert.equal(resolveConfig({cron: {managedNotifications: false}}).cron.managedNotifications, true);
    // Exercise unchanged root action adapters using actual JSON streams.
    denied = 0; ctx.get = () => ({requestRejection: () => denied || undefined});
    async function post(path, body) {
      const req = Readable.from([JSON.stringify(body)]); req.method = 'POST'; req.headers = {'content-type': 'application/json'};
      const res = {writeHead(code, headers) {this.status = code; this.headers = headers;}, end(body) {this.body = body;}};
      await routes.get(path)(req, res); return res;
    }
    const notices = await post('/plugins/dsh-task-center/notifications', {action: 'retry'});
    assert.equal(notices.status, 200); assert.equal(JSON.parse(notices.body).enabled, false);
    const retry = await post('/plugins/dsh-task-center/action', {action: 'notifications_retry'});
    assert.equal(JSON.parse(retry.body).ok, true);
    const invalid = await post('/plugins/dsh-task-center/action', {action: 'follow_up', taskId: 'task-0', text: 'follow'});
    assert.equal(invalid.status, 400); assert.match(invalid.body, /stable-requestId/);
    const follow = await post('/plugins/dsh-task-center/action', {action: 'follow_up', taskId: 'task-0', text: 'follow', supervisorSessionId: 'session-owner', requestId: 'stable'});
    assert.equal(follow.status, 400); assert.match(follow.body, /尚无可继续/);
    tasks[0].status = 'running'; tasks[0].executions = [{id: 'running', sessionId: 'session-worker', startedAt: Date.now()}];
    const queued = await post('/plugins/dsh-task-center/action', {action: 'follow_up', taskId: 'task-0', text: 'follow', supervisorSessionId: 'session-owner', requestId: 'queued'});
    assert.equal(queued.status, 200); assert.equal(JSON.parse(queued.body).status, 'waiting');
    const duplicate = await post('/plugins/dsh-task-center/action', {action: 'follow_up', taskId: 'task-0', text: 'follow', supervisorSessionId: 'session-owner', requestId: 'queued'});
    assert.equal(JSON.parse(duplicate.body).requestId, JSON.parse(queued.body).requestId);
    const remote = await post('/plugins/dsh-task-center/action', {action: 'remote', args: {action: 'list'}});
    assert.equal(remote.status, 200); assert.equal(JSON.parse(remote.body).ok, true);
    assert.ok(JSON.parse((await call(stateRoute, '/state')).body).pushEnabled, 'managed route override enables receipt fencing even without general ntfy');
    console.log(JSON.stringify({legacyBytes, panelBytes: Buffer.byteLength(response.body), nativeListCalls: listCalls}));
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup?.();
    await rm(root, {recursive: true, force: true});
  }
});
