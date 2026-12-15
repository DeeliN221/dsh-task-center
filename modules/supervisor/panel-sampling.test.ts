import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createLocalSessionSampler, createPanelHandler} from './panel-state.mjs';
import {apply} from './index.mjs';

const deferred = () => {let resolve, reject; const promise = new Promise((a, b) => {resolve = a; reject = b;}); return {promise, resolve, reject};};
const flush = async () => {for (let i = 0; i < 8; i++) await Promise.resolve();};
function response(handler, headers = {}, url = '/plugins/dsh-supervisor/panel') {
  const res = {writeHead(status, headers) {this.status = status; this.headers = headers;}, end(body) {this.body = body;}};
  handler({method: 'GET', url, headers}, res); return res;
}

test('local sampling retains data on errors, bounds waits, and never overlaps even after ignored abort', async () => {
  let now = 100000, calls = 0, pending, signal;
  const timeouts = new Set();
  const sampler = createLocalSessionSampler({now: () => now, load: input => {
    calls++; signal = input; pending = deferred(); return pending.promise;
  }, schedule: fn => {timeouts.add(fn); return fn;}, cancel: fn => timeouts.delete(fn)});
  const first = sampler.sample();
  assert.equal(sampler.sample(), first);
  await flush();
  assert.equal(calls, 1);
  pending.resolve({items: [{sessionId: 'saved'}]});
  assert.equal(await first, true);
  const saved = sampler.snapshot();
  assert.equal(saved.observation.stale, false);
  assert.equal(saved.observation.source, 'native session/list');
  now += 15000;
  const failed = sampler.sample(); await flush();
  pending.reject(new Error('offline'));
  assert.equal(await failed, false);
  assert.equal(sampler.snapshot().items[0].sessionId, 'saved');
  assert.equal(sampler.snapshot().observation.observedAt, saved.observation.observedAt);
  assert.equal(sampler.snapshot().observation.error, 'offline');
  assert.equal(sampler.snapshot().observation.stale, true);
  const timed = sampler.sample(); await flush();
  [...timeouts][0]();
  assert.equal(await timed, false);
  assert.equal(signal.aborted, true);
  assert.equal(sampler.sample(), timed);
  assert.equal(calls, 3, 'an abort-ignoring pending load must retain single-flight ownership');
  pending.resolve({items: [{sessionId: 'late ignored'}]}); await flush();
  assert.equal(sampler.snapshot().items[0].sessionId, 'saved');
  const recovered = sampler.sample(); await flush();
  pending.resolve({items: [{sessionId: 'recovered'}]});
  assert.equal(await recovered, true);
  assert.equal(sampler.snapshot().observation.error, '');
  assert.equal(sampler.snapshot().observation.stale, false);
  now += 30001;
  assert.equal(sampler.snapshot().observation.stale, true);
  const closing = sampler.sample(); await flush();
  sampler.close();
  assert.equal(signal.aborted, true);
  assert.equal(await closing, false);
  pending.resolve({items: [{sessionId: 'after close'}]}); await flush();
  assert.equal(sampler.snapshot().items[0].sessionId, 'recovered');
  assert.equal(await sampler.sample(), false);
  assert.equal(calls, 5);
});

test('local source time, staleness and errors invalidate ETags; attempt/tick times do not', () => {
  const state = {sessions: [{sessionId: 'one'}], localSessionsObservation: {source: 'native session/list', observedAt: '2026-11-12T01:00:00Z', stale: false, error: ''}};
  const handler = createPanelHandler({getState: () => state, requestRejection: () => undefined});
  const first = response(handler);
  assert.deepEqual(JSON.parse(first.body).localSessionsObservation, state.localSessionsObservation);
  state.localSessionsObservation.lastAttemptAt = 'attempt';
  state.localSessionsObservation.sampling = true;
  state.refreshedAt = 'next notification tick';
  assert.equal(response(handler, {'if-none-match': first.headers.etag}).status, 304);
  state.localSessionsObservation.observedAt = '2026-11-12T01:00:15Z';
  const second = response(handler, {'if-none-match': first.headers.etag});
  assert.equal(second.status, 200);
  assert.notEqual(JSON.parse(second.body).revision, JSON.parse(first.body).revision);
  assert.equal(second.headers['x-supervisor-local-sessions-observed-at'], '2026-11-12T01:00:15Z');
  assert.equal(JSON.parse(second.body).localSessionsObservation.lastAttemptAt, undefined);
  assert.equal(JSON.parse(second.body).localSessionsObservation.sampling, undefined);
  state.localSessionsObservation.stale = true;
  const stale = response(handler, {'if-none-match': second.headers.etag});
  assert.equal(stale.status, 200);
  assert.equal(JSON.parse(stale.body).localSessionsObservation.stale, true);
  assert.equal(stale.headers['x-supervisor-local-sessions-stale'], 'true');
  state.localSessionsObservation.error = 'native list unavailable';
  const failed = response(handler, {'if-none-match': stale.headers.etag});
  assert.equal(failed.status, 200);
  assert.equal(JSON.parse(failed.body).localSessionsObservation.error, 'native list unavailable');
  assert.equal(response(handler, {'if-none-match': failed.headers.etag}).status, 304);
});

test('record detail carries semantic local observation metadata', () => {
  const state = {notifications: {records: [{id: 'n', title: 'Detail'}]},
    localSessionsObservation: {source: 'native session/list', observedAt: null, stale: true, error: ''}};
  const handler = createPanelHandler({getState: () => state, requestRejection: () => undefined});
  const url = '/panel?section=notifications&id=n';
  const first = response(handler, {}, url);
  assert.deepEqual(JSON.parse(first.body).localSessionsObservation, state.localSessionsObservation);
  state.localSessionsObservation.observedAt = '2026-11-12T01:00:15Z';
  state.localSessionsObservation.stale = false;
  const changed = response(handler, {'if-none-match': first.headers.etag}, url);
  assert.equal(changed.status, 200);
  assert.equal(JSON.parse(changed.body).localSessionsObservation.stale, false);
  assert.equal(response(handler, {'if-none-match': changed.headers.etag}, url).status, 304);
});

test('actual apply: delivery and 3s ticks never wait for 15s local list; status joins one sample; unload aborts', {timeout: 10000}, async () => {
  const root = await mkdtemp(join(tmpdir(), 'supervisor-sampling-'));
  const originalInterval = globalThis.setInterval, originalClear = globalThis.clearInterval;
  const intervals = [], cleared = [];
  let cleanup, listCalls = 0, list, listSignal, boardChanged;
  const delivered = deferred();
  try {
    globalThis.setInterval = (fn, ms) => {const timer = {fn, ms, unref() {}}; intervals.push(timer); return timer;};
    globalThis.clearInterval = timer => cleared.push(timer);
    const settingsFile = join(root, 'settings.json');
    await writeFile(settingsFile, JSON.stringify({followUpStatePath: join(root, 'followups.json')}));
    const routes = new Map(), tools = new Map();
    const execution = {id: 'execution', sessionId: 'worker', initiatedBy: 'owner', startedAt: Date.now()};
    const task = {id: 'task', title: 'Deliver while list hangs', status: 'running', executions: [execution]};
    const ctx = {workspaceRegistry:{archivedSessionIds:[]}, sessions:{get:id=>id==='owner'?{id,header:{id,origin:'user'},snapshotEvents:()=>[]}:undefined}, effect(factory) {cleanup = factory();}, get: () => ({requestRejection: () => undefined}),
      taskBoard: {snapshot: () => ({tasks: [task]}), subscribe(fn) {boardChanged = fn; return () => {};}, registerExtension(ext) {
        ext.start({tasks: {get: () => task}, publish() {}, registerTool(tool) {tools.set(tool.name, tool); return () => {};}});
        return () => ext.stop();
      }},
      typertGateway: {invoke({method, signal}) {
        if (method === 'list') {listCalls++; listSignal = signal; list = deferred(); return list.promise;}
        assert.equal(method, 'prompt'); delivered.resolve(); return Promise.resolve({accepted: true});
      }}, systemPrompt: {section: () => () => {}},
      webServer: {register(route) {routes.set(route.path, route.handler); return () => routes.delete(route.path);}},
    };
    const service = await apply(ctx, {settingsFile, statePath: join(root, 'notifications.json')});
    assert.deepEqual(intervals.map(timer => timer.ms), [3000, 15000]);
    assert.equal(listCalls, 1);
    const stateRoute = routes.get('/plugins/dsh-supervisor/state');
    const panelRoute = service.panelHandler;
    for (let i = 0; i < 3; i++) {response(stateRoute); response(panelRoute);}
    assert.equal(listCalls, 1, 'GETs only read the current snapshot');
    intervals[1].fn(); await flush();
    assert.equal(listCalls, 1, '15s timer joins the existing sample');
    const queryA = tools.get('supervisor_status').execute({}, {});
    const queryB = tools.get('supervisor_status').execute({}, {});
    intervals[0].fn();
    task.status = 'done'; execution.endedAt = Date.now(); execution.result = 'succeeded';
    boardChanged();
    await delivered.promise;
    assert.equal(listCalls, 1);
    assert.equal(listSignal.aborted, false);
    list.resolve({items: [{sessionId: 'kept', title: 'Keep on failure'}]});
    const [statusA, statusB] = await Promise.all([queryA, queryB]);
    assert.equal(statusA.sessions[0].sessionId, 'kept');
    assert.equal(statusB.localSessionsObservation.stale, false);
    const observedAt = statusA.localSessionsObservation.observedAt;
    for (let i = 0; i < 4; i++) intervals[0].fn();
    await flush(); assert.equal(listCalls, 1, 'notification ticks must not collect native lists');
    intervals[1].fn(); await flush(); assert.equal(listCalls, 2);
    const failingStatus = tools.get('supervisor_status').execute({}, {});
    list.reject(new Error('native list unavailable'));
    const failed = await failingStatus;
    assert.equal(failed.sessions[0].sessionId, 'kept');
    assert.equal(failed.localSessionsObservation.observedAt, observedAt);
    assert.equal(failed.localSessionsObservation.stale, true);
    assert.match(failed.error, /native list unavailable/);
    const waitingStatus = tools.get('supervisor_status').execute({}, {}); await flush();
    assert.equal(listCalls, 3);
    const closingSignal = listSignal;
    await cleanup(); cleanup = undefined;
    assert.equal(closingSignal.aborted, true);
    assert.equal((await waitingStatus).sessions[0].sessionId, 'kept');
    assert.equal(cleared.length, 2);
    list.resolve({items: [{sessionId: 'too-late'}]}); await flush();
    assert.equal(JSON.parse(response(stateRoute).body).sessions[0].sessionId, 'kept');
  } finally {
    await cleanup?.();
    globalThis.setInterval = originalInterval; globalThis.clearInterval = originalClear;
    await rm(root, {recursive: true, force: true});
  }
});
