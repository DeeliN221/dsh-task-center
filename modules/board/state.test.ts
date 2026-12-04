// The board's own state route, as the browser polls it.
//
// The endpoint answers a ~1 MB document, so the point of these cases is the
// transport contract around it: a strong ETag on every answer, a body-less 304
// for a client whose copy is current, a full 200 for a stale one, and a new
// validator whenever the board really changed. Nothing here inspects board
// behaviour — the ledger is the vendored one, untouched.
//
// Run with: node --test modules/board/state.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {mountBoardHost} from '../../lib/vendor-board.mjs';
import {boardEtag} from '../../lib/board-validator.mjs';

/** The subset of the Host context the vendored board host resolves. */
function createBoardHost({home}) {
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
    typertGateway: {async invoke() {return {items: []}}},
    workspaceRegistry: {list: () => [], snapshot: () => ({workspaces: []})},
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

/** One authenticated same-origin read against the registered state route. */
async function read(host, {headers = {}, method = 'GET', url = '/api/task-board/state'} = {}) {
  const route = host.routes.get('/api/task-board/state');
  assert.equal(typeof route, 'function', 'the board state route must be registered');
  const res = {writeHead(status, responseHeaders) {this.status = status; this.headers = responseHeaders || {}},
    end(body) {this.body = body;}};
  await route({method, url, headers: {host: 'localhost', ...headers}}, res);
  return res;
}

async function deployed() {
  const root = await mkdtemp(join(tmpdir(), 'task-center-board-state-'));
  const home = join(root, 'home');
  process.env.DSH_HOME = home;
  const host = createBoardHost({home});
  mountBoardHost(host.ctx, {});
  return {root, host};
}

test('the board state answers a revalidatable document with a strong etag', async t => {
  const {root, host} = await deployed();
  try {
    const first = await read(host);
    assert.equal(first.status, 200);
    assert.equal(first.headers['cache-control'], 'no-cache', 'revalidate, do not store-forever: no-store would forbid the cache entry');
    assert.match(first.headers.etag, /^"[A-Za-z0-9_-]{27}"$/);
    const body = JSON.parse(first.body);
    assert.equal(first.headers.etag, boardEtag(body), 'the served tag is the tag of the served body');

    // (a) a matching validator is answered 304 and carries no body.
    const revalidated = await read(host, {headers: {'if-none-match': first.headers.etag}});
    assert.equal(revalidated.status, 304);
    assert.equal(revalidated.body, undefined, '304 must not write the 1 MB document');
    assert.equal(revalidated.headers.etag, first.headers.etag);
    t.diagnostic(`idle state: status=${revalidated.status}, body=${Buffer.byteLength(revalidated.body ?? '')} bytes, cache-control=${revalidated.headers['cache-control']}`);

    // (b) a stale validator still receives the document.
    const stale = await read(host, {headers: {'if-none-match': '"stale-validator"'}});
    assert.equal(stale.status, 200);
    assert.ok(Buffer.byteLength(stale.body) > 100, 'the body is the whole snapshot');
    assert.equal(stale.headers.etag, first.headers.etag);

    // (c) a cache-lost revalidation and a weak tag both match.
    assert.equal((await read(host, {headers: {'if-none-match': '*'}})).status, 304);
    assert.equal((await read(host, {headers: {'if-none-match': `W/${first.headers.etag}`}})).status, 304);

    // (d) a board change derives a new validator, and the old one stops matching.
    host.ctx.taskBoard.apply('board-state-test-1', {kind: 'create', id: 'task-state-1', input: {title: 'State route', description: '', prompt: ''}});
    const changed = await read(host, {headers: {'if-none-match': first.headers.etag}});
    assert.equal(changed.status, 200);
    assert.notEqual(changed.headers.etag, first.headers.etag);
    assert.equal(changed.headers.etag, boardEtag(JSON.parse(changed.body)));
    assert.equal((await read(host, {headers: {'if-none-match': changed.headers.etag}})).status, 304);

    // One more mutation must keep moving the validator.
    host.ctx.taskBoard.apply('board-state-test-2', {kind: 'create', id: 'task-state-2', input: {title: 'State route 2', description: '', prompt: ''}});
    const again = await read(host, {headers: {'if-none-match': changed.headers.etag}});
    assert.equal(again.status, 200);
    assert.notEqual(again.headers.etag, changed.headers.etag);

    // Method handling and the auth guard are unchanged by the patch.
    const rejected = await read(host, {method: 'POST'});
    assert.equal(rejected.status, 405);
    assert.equal(rejected.headers['cache-control'], 'no-store');
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});
