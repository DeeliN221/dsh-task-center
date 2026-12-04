// Exercise the real TypeScript source before or after the parent rebuilds.
// Transform only; VM globals replace browser/platform dependencies, never the
// transport, merge algorithm, or controller read loop under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';

const root = new URL('../../vendor/task-board/src/', import.meta.url);
function sourceModule(path) {
  return stripTypeScriptTypes(readFileSync(new URL(path, root), 'utf8'), {mode: 'strip'})
    .replace(/^import[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, '')
    .replace(/^export\s*\{[^}]*\}\s*from\s+["'][^"']+["'];?\s*$/gm, '')
    .replace(/\bexport (?=(?:async|class|function|const|let|var)\b)/g, '');
}
const clientCode = ['core/remote-transport.ts', 'client/host-api.ts', 'core/controller.ts'].map(sourceModule).join('\n');
function loadClient(code = clientCode) {
  const calls = [];
  let responses = [];
  const sources = [];
  const listeners = new Map();
  const document = {visibilityState: 'visible', addEventListener(name, fn) {listeners.set(name, fn)}, removeEventListener(name) {listeners.delete(name)}};
  class EventSource {
    constructor(url) {this.url = url; sources.push(this)}
    close() {this.closed = true}
  }
  const context = vm.createContext({AbortController, URL, URLSearchParams, setTimeout, clearTimeout, console,
    document, EventSource, localStorage: undefined, TASK_BOARD_API_PREFIX: '/api/task-board',
    t: key => key,
    fetch: async (url, init) => {
      calls.push({url: String(url), ...init});
      const next = responses.shift();
      if (next === undefined) throw new Error(`unexpected fetch ${url}`);
      if (next instanceof Error) throw next;
      return {status: next.status ?? 200, ok: (next.status ?? 200) < 400,
        headers: {get: name => next.headers?.[name.toLowerCase()] ?? null}, text: async () => next.body ?? ''};
    },
  });
  const api = vm.runInContext(`${code}\n;({HttpTaskBoardHostTransport, BoardController, HOST_NOT_MODIFIED, mergeTaskDelta});`, context);
  return {...api, calls, sources, document, listeners,
    transport(script) {responses = [...script]; return new api.HttpTaskBoardHostTransport()},
    controller(transport, revision = 5, rows = [task('a')]) {
      const controller = new api.BoardController({store: {load: () => []}, transport,
        sessions: {current: () => undefined, subscribe: () => () => {}}});
      controller.acceptRemote(boardState(revision, rows));
      return controller;
    },
  };
}
const task = (id, title = id) => ({id, title, status: 'todo'});
const boardState = (revision, tasks) => ({schemaVersion: 7, revision, tasks,
  scheduler: {ledgerId: 'ledger-a', timeZone: 'UTC'}, power: {phase: 'idle'}, cardDefaults: {model: 'old'}});
const json = (value, etag) => ({body: JSON.stringify(value), headers: etag ? {etag} : {}});
const delta = (revision, fields = {}) => {
  const {tasks, revision: ignored, ...mirror} = boardState(revision, []);
  return {revision, etag: `"rev-${revision}"`, mirror, changed: [task('a', 'changed')], removed: [], order: ['a'], ...fields};
};
const titles = controller => Array.from(controller.getSnapshot().tasks, row => row.title);
const deferred = () => {let resolve; const promise = new Promise(done => {resolve = done}); return {promise, resolve}};

test('state reads echo a validator, keep default priority, and resolve 304 without parsing a body', async () => {
  const client = loadClient();
  const transport = client.transport([json(boardState(5, []), '"rev-5"'), {status: 304}]);
  assert.equal((await transport.state()).revision, 5);
  assert.equal(await transport.state(), client.HOST_NOT_MODIFIED);
  assert.equal(client.calls[0].headers, undefined);
  assert.equal(client.calls[1].headers['if-none-match'], '"rev-5"');
  assert.equal(client.calls[0].priority, undefined);
  assert.equal(client.calls[0].url, 'api/task-board/state');
});

test('bootstrap resets validators and an unconditional 304 is rejected', async () => {
  const client = loadClient();
  const transport = client.transport([json(boardState(5, []), '"rev-5"'), json(boardState(6, []), '"rev-6"')]);
  await transport.state();
  assert.equal((await transport.bootstrap([])).revision, 6);
  assert.equal(client.calls[1].headers, undefined);
  await assert.rejects(() => loadClient().transport([{status: 304}]).state(), error => error.failure === 'unexpected');
});

test('failed or validator-less responses do not leave a poisoned validator', async () => {
  const client = loadClient();
  const transport = client.transport([json(boardState(5, []), '"rev-5"'), {status: 500, body: '{}', headers: {etag: '"error"'}}, json(boardState(6, [])), json(boardState(6, []))]);
  await transport.state();
  await assert.rejects(() => transport.state());
  assert.equal(transport.currentEtag(), '"rev-5"');
  await transport.state();
  await transport.state();
  assert.equal(client.calls[3].headers, undefined);
});

test('delta URL is relative and its validator waits for merge acceptance', async () => {
  const client = loadClient();
  const transport = client.transport([json(delta(6)), json(boardState(5, []), '"rev-5"')]);
  const answer = await transport.delta(5);
  assert.equal(client.calls[0].url, 'plugins/dsh-task-center/board-delta?since=5');
  assert.equal(transport.currentEtag(), undefined);
  transport.acceptDelta(answer.etag);
  assert.equal(transport.currentEtag(), '"rev-6"');
});

test('unreachable host remains a transport failure', async () => {
  await assert.rejects(() => loadClient().transport([new Error('socket reset')]).state(), error => error.failure === 'unreachable');
});

test('SSE open does not read; hello, errors, and visibility carry lifecycle signals', () => {
  const client = loadClient();
  const received = [];
  const release = client.transport([]).subscribe(event => received.push(event));
  const stream = client.sources[0];
  assert.equal(stream.url, 'plugins/dsh-task-center/board-events');
  stream.onopen();
  assert.equal(received.length, 0);
  stream.onmessage({data: '{"revision":5,"etag":"hello"}'});
  assert.equal(received[0].revision, 5);
  stream.onerror(); stream.onerror();
  assert.equal(received.length, 2, 'stream errors are throttled');
  client.listeners.get('visibilitychange')();
  assert.equal(received.length, 3);
  release();
  assert.equal(stream.closed, true);
  assert.equal(client.listeners.size, 0);
});

test('new revision merges replacement, addition, removal and server order in one delta read', async () => {
  const client = loadClient();
  const reads = [];
  let accepted;
  const controller = client.controller({async delta(since) {reads.push(since); return delta(6, {changed: [task('a', 'renamed'), task('c')], removed: ['b'], order: ['c', 'a']})}, acceptDelta(tag) {accepted = tag}}, 5, [task('a'), task('b')]);
  controller.onRemoteEvent({revision: 6});
  await controller.remoteSync;
  assert.deepEqual(reads, [5]);
  assert.deepEqual(titles(controller), ['c', 'renamed']);
  assert.equal(accepted, '"rev-6"');
});

for (const [name, changes] of Object.entries({
  'unaccounted local row': {order: []},
  'missing ordered row': {order: ['a', 'missing']},
  'duplicate order': {order: ['a', 'a']},
  'duplicate changed row': {changed: [task('a'), task('a')]},
  'contradictory removal': {removed: ['a']},
  'invalid revision': {revision: NaN},
  'missing mirror': {mirror: undefined},
  'different ledger': {mirror: {...delta(6).mirror, scheduler: {ledgerId: 'ledger-b'}}},
  'fallback': {fallback: true},
})) test(`invalid delta (${name}) falls back before installing a validator`, async () => {
  const client = loadClient();
  const reads = [];
  const controller = client.controller({async delta() {reads.push('delta'); return delta(6, changes)},
    async state() {reads.push('state'); return boardState(6, [task('full')])},
    acceptDelta() {assert.fail('invalid delta adopted a validator')}});
  controller.onRemoteEvent({revision: 6});
  await controller.remoteSync;
  assert.deepEqual(reads, ['delta', 'state']);
  assert.deepEqual(titles(controller), ['full']);
});

test('invalid delta fallback still uses the old validator', async () => {
  const client = loadClient();
  const transport = client.transport([json(boardState(5, [task('a')]), '"rev-5"'), json(delta(6, {order: ['a', 'missing']})), json(boardState(6, [task('full')]), '"rev-6"')]);
  const controller = client.controller(transport);
  await controller.refreshRemote();
  controller.onRemoteEvent({revision: 6});
  await controller.remoteSync;
  assert.equal(client.calls[2].headers['if-none-match'], '"rev-5"');
  assert.deepEqual(titles(controller), ['full']);
});

test('304 does not churn listeners, preserves action errors, and clears recovered transport errors', async () => {
  const client = loadClient();
  const controller = client.controller({async state() {return client.HOST_NOT_MODIFIED}});
  let notified = 0;
  controller.subscribe(() => {notified++});
  await controller.refreshRemote();
  assert.equal(notified, 0);
  await controller.refreshRemote('action refused');
  assert.equal(controller.transportError, 'action refused');
  await controller.refreshRemote();
  assert.equal(controller.transportError, undefined);
});

test('repeated reconnect signals share one pending request', async () => {
  const client = loadClient();
  const pending = deferred();
  let reads = 0;
  const controller = client.controller({state() {reads++; return pending.promise}});
  controller.onRemoteEvent();
  await Promise.resolve();
  controller.onRemoteEvent(); controller.onRemoteEvent();
  pending.resolve(boardState(5, [task('a')]));
  await controller.remoteSync;
  assert.equal(reads, 1);
  assert.equal(controller.remoteSync, undefined);
});

test('hidden announcement is retained until visibility returns, including same revision mirror changes', async () => {
  const client = loadClient();
  const reads = [];
  const controller = client.controller({currentEtag() {return '"old"'}, async delta(since) {reads.push(since); return delta(5, {mirror: {...delta(5).mirror, cardDefaults: {model: 'new'}}})}});
  client.document.visibilityState = 'hidden';
  controller.onRemoteEvent({revision: 5, etag: '"new"'});
  assert.equal(controller.remoteSync, undefined);
  assert.deepEqual(reads, []);
  client.document.visibilityState = 'visible';
  controller.onRemoteEvent();
  await controller.remoteSync;
  assert.deepEqual(reads, [5]);
  assert.equal(controller.hostState.cardDefaults.model, 'new');
});

test('explicit reads run while hidden and equal document announcements cost no read', async () => {
  const client = loadClient();
  let reads = 0;
  const controller = client.controller({currentEtag() {return '"same"'}, async state() {reads++; return boardState(5, [])}});
  controller.onRemoteEvent({revision: 5, etag: '"same"'});
  await controller.remoteSync;
  assert.equal(reads, 0);
  client.document.visibilityState = 'hidden';
  await controller.refreshRemote();
  assert.equal(reads, 1);
});

test('a newer announcement during a read advances in a second serialized step', async () => {
  const client = loadClient();
  const pending = deferred();
  const reads = [];
  const controller = client.controller({async delta(since) {reads.push(since); return reads.length === 1 ? pending.promise : delta(7)}});
  controller.onRemoteEvent({revision: 6});
  await Promise.resolve();
  controller.onRemoteEvent({revision: 7});
  pending.resolve(delta(6));
  await controller.remoteSync;
  assert.deepEqual(reads, [5, 6]);
  assert.equal(controller.hostState.revision, 7);
});

test('a concurrent action invalidates the in-flight delta base', async () => {
  const client = loadClient();
  const pending = deferred();
  let fullReads = 0;
  const controller = client.controller({delta() {return pending.promise}, async state() {fullReads++; return boardState(8, [task('full')])}});
  controller.onRemoteEvent({revision: 6});
  await Promise.resolve();
  controller.acceptRemote(boardState(7, [task('action')]));
  pending.resolve(delta(6));
  await controller.remoteSync;
  assert.equal(fullReads, 1);
  assert.deepEqual(titles(controller), ['full']);
});


test('an accepted delta installs its validator for the next conditional confirmation', async () => {
  const client = loadClient();
  const transport = client.transport([json(boardState(5, [task('a')]), '"rev-5"'), json(delta(6)), {status: 304}]);
  const controller = client.controller(transport);
  await controller.refreshRemote();
  controller.onRemoteEvent({revision: 6, etag: '"rev-6"'});
  await controller.remoteSync;
  await controller.refreshRemote();
  assert.equal(client.calls[2].headers['if-none-match'], '"rev-6"');
  assert.equal(controller.hostState.revision, 6);
  assert.deepEqual(titles(controller), ['changed']);
});

test('hiding during an in-flight read retains a newer announcement without another hidden read', async () => {
  const client = loadClient();
  const pending = deferred();
  const reads = [];
  const controller = client.controller({async delta(since) {reads.push(since); return reads.length === 1 ? pending.promise : delta(7)}});
  controller.onRemoteEvent({revision: 6});
  await Promise.resolve();
  client.document.visibilityState = 'hidden';
  controller.onRemoteEvent({revision: 7});
  pending.resolve(delta(6));
  await controller.remoteSync;
  assert.deepEqual(reads, [5]);
  client.document.visibilityState = 'visible';
  controller.onRemoteEvent();
  await controller.remoteSync;
  assert.deepEqual(reads, [5, 6]);
  assert.equal(controller.hostState.revision, 7);
});


/** Evaluate unchanged transport/controller sections from each shipped asset. */
function generatedClientCode(asset) {
  const source = readFileSync(new URL(asset, import.meta.url), 'utf8');
  function section(name) {
    const start = source.indexOf(`// ${name}`);
    assert.ok(start >= 0, `${asset} contains ${name}`);
    const end = source.indexOf('// src/', start + name.length + 3);
    assert.ok(end > start, `${asset} terminates ${name}`);
    return source.slice(start, end);
  }
  const sentinel = source.match(/\bHOST_NOT_MODIFIED\s*=\s*Symbol\([^)]*\)/);
  assert.ok(sentinel, 'generated conditional sentinel');
  const mergeStart = source.indexOf('function mergeTaskDelta(');
  const mergeEnd = source.indexOf('function isJsonValue(', mergeStart);
  assert.ok(mergeStart >= 0 && mergeEnd > mergeStart, 'generated delta merger');
  return `const ${sentinel[0]};\n${source.slice(mergeStart, mergeEnd)}\n${section('src/client/host-api.ts')}\n${section('src/core/controller.ts')}`;
}

for (const asset of ['../../vendor/task-board/lib/client.js', '../index.js']) {
  test(`generated transport conditional/delta/visibility parity: ${asset}`, async () => {
    const client = loadClient(generatedClientCode(asset));
    const transport = client.transport([json(boardState(5, [task('a')]), '"rev-5"'), json(delta(6)), {status: 304}]);
    const controller = client.controller(transport);
    await controller.refreshRemote();
    const release = transport.subscribe(event => controller.onRemoteEvent(event));
    client.sources[0].onopen();
    assert.equal(client.calls.length, 1, 'SSE open issues no read');
    client.document.visibilityState = 'hidden';
    client.sources[0].onmessage({data: JSON.stringify({revision: 6, etag: '"rev-6"'})});
    assert.equal(client.calls.length, 1, 'hidden announcement is retained');
    client.document.visibilityState = 'visible';
    client.listeners.get('visibilitychange')();
    await controller.remoteSync;
    assert.equal(client.calls[1].url, 'plugins/dsh-task-center/board-delta?since=5');
    assert.deepEqual(titles(controller), ['changed']);
    await controller.refreshRemote();
    assert.equal(client.calls[2].headers['if-none-match'], '"rev-6"');
    assert.equal(client.calls[2].priority, undefined);
    assert.equal(controller.hostState.revision, 6);
    assert.equal(client.mergeTaskDelta([task('a')], delta(7, {order: ['a', 'missing']})), undefined);
    assert.equal(client.mergeTaskDelta([task('a')], delta(7, {order: ['a', 'a']})), undefined);
    release();
  });

  test(`generated single-flight and rejected delta fallback parity: ${asset}`, async () => {
    const client = loadClient(generatedClientCode(asset));
    const pending = deferred();
    let reads = 0;
    const controller = client.controller({state() {reads++; return pending.promise}});
    controller.onRemoteEvent();
    await Promise.resolve();
    controller.onRemoteEvent(); controller.onRemoteEvent();
    pending.resolve(boardState(5, [task('a')]));
    await controller.remoteSync;
    assert.equal(reads, 1);
    const transport = client.transport([json(boardState(5, [task('a')]), '"rev-5"'), json(delta(6, {order: ['a', 'missing']})), json(boardState(6, [task('full')]), '"rev-6"')]);
    const mirror = client.controller(transport);
    await mirror.refreshRemote();
    mirror.onRemoteEvent({revision: 6});
    await mirror.remoteSync;
    assert.equal(client.calls[2].headers['if-none-match'], '"rev-5"');
    assert.deepEqual(titles(mirror), ['full']);
  });
}
