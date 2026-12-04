// The delta transport endpoints: one stream that names what moved, one read
// that answers with the rows.
//
// Everything here is exercised against a fake board service, because the point
// is the contract the browser depends on: the announcement is small, the read
// answers from real snapshots, an unanswerable revision falls back, auth is the
// same fence as every other plugin route, and a disposed mount leaves no
// socket or subscription behind.
//
// Run with: node --test modules/board/routes.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

import {BOARD_DELTA_PATH, BOARD_EVENTS_PATH, registerBoardRoutes} from '../../lib/board-routes.mjs';
import {boardEtag} from '../../lib/board-validator.mjs';

const task = (id, title = id) => ({id, title, status: 'todo'});

/** A board service whose document the test moves by hand. */
function fakeBoard(snapshot) {
  const listeners = new Set();
  const state = {snapshot, listeners, subscribes: 0};
  return {
    state,
    snapshot: () => state.snapshot,
    subscribe(listener) {
      state.subscribes++;
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    move(next) {
      state.snapshot = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

/** A ServerResponse twin that records what the handler wrote. */
function fakeResponse() {
  const handlers = new Map();
  const res = {
    status: undefined,
    headers: undefined,
    chunks: [],
    writableEnded: false,
    destroyed: false,
    writeHead(status, headers) {this.status = status; this.headers = headers || {}},
    write(chunk, callback) {this.chunks.push(String(chunk)); callback?.(); return true},
    end(body) {if (body !== undefined) this.chunks.push(String(body)); this.writableEnded = true},
    destroy() {this.destroyed = true; this.emit('close')},
    once(event, handler) {(handlers.get(event) ?? handlers.set(event, []).get(event)).push(handler); return this},
    on(event, handler) {(handlers.get(event) ?? handlers.set(event, []).get(event)).push(handler); return this},
    emit(event) {for (const handler of handlers.get(event) ?? []) handler()},
  };
  return res;
}

const snapshot = (revision, tasks) => ({schemaVersion: 7, revision, tasks, power: {inhibited: false},
  scheduler: {ledgerId: 'ledger-a'}, sessionDefaultPermission: 'workspace-write'});

/** Mount the routes on a fake web server. */
function mount(options = {}) {
  const routes = new Map();
  const board = options.board ?? fakeBoard(snapshot(5, [task('a'), task('b')]));
  const routesHandle = registerBoardRoutes({
    register(path, handler) {
      if (routes.has(path)) throw new Error(`duplicate route ${path}`);
      routes.set(path, handler);
      return () => routes.delete(path);
    },
    getBoard: () => board,
    getConnection: options.getConnection ?? (() => ({requestRejection: () => undefined})),
    logger: options.logger ?? (() => {}),
  });
  return {routes, board, routesHandle};
}

const get = (route, url, headers = {}) => {
  const res = fakeResponse();
  route({method: 'GET', url, headers: {host: 'localhost', ...headers}, once() {return this}, on() {return this}}, res);
  return res;
};

/** Frames written to one SSE response, parsed. */
const frames = res => res.chunks.map(chunk => chunk.startsWith('data: ') ? JSON.parse(chunk.slice(6).trim()) : {comment: chunk.trim()});

test('both transport routes are registered on this plugin own paths', () => {
  const {routes} = mount();
  assert.deepEqual([...routes.keys()].sort(), [BOARD_DELTA_PATH, BOARD_EVENTS_PATH]);
  assert.equal(BOARD_DELTA_PATH, '/plugins/dsh-task-center/board-delta');
  assert.equal(BOARD_EVENTS_PATH, '/plugins/dsh-task-center/board-events');
});

test('the stream opens with a hello frame naming the served revision', () => {
  const {routes} = mount();
  const res = get(routes.get(BOARD_EVENTS_PATH), BOARD_EVENTS_PATH);
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /text\/event-stream/);
  assert.equal(res.headers['cache-control'], 'no-cache');
  const [hello] = frames(res);
  assert.equal(hello.hello, true);
  assert.equal(hello.revision, 5);
  assert.equal(hello.etag, boardEtag(snapshot(5, [task('a'), task('b')])));
  assert.deepEqual(hello.changed, []);
});

test('a board change pushes one small frame naming the changed ids', t => {
  const {routes, board} = mount();
  const res = get(routes.get(BOARD_EVENTS_PATH), BOARD_EVENTS_PATH);
  res.chunks.length = 0;
  board.move(snapshot(6, [task('a', 'a2'), task('b')]));
  const pushed = frames(res);
  assert.equal(pushed.length, 1, 'exactly one frame per change');
  assert.equal(pushed[0].revision, 6);
  assert.deepEqual(pushed[0].changed, ['a']);
  assert.deepEqual(pushed[0].removed, []);
  assert.ok(JSON.stringify(pushed[0]).length < 300, 'the announcement stays tiny');
  const deltaResponse = get(routes.get(BOARD_DELTA_PATH), `${BOARD_DELTA_PATH}?since=5`);
  const delta = JSON.parse(deltaResponse.chunks.join(''));
  assert.deepEqual(delta.changed.map(row => row.id), ['a']);
  t.diagnostic(`single change fixture: SSE=${Buffer.byteLength(res.chunks.join(''))} bytes, delta=${Buffer.byteLength(deltaResponse.chunks.join(''))} bytes, changed=${delta.changed.length}, unchanged=1`);
});

test('an unchanged document pushes nothing, so an idle board is silent', () => {
  const {routes, board} = mount();
  const res = get(routes.get(BOARD_EVENTS_PATH), BOARD_EVENTS_PATH);
  res.chunks.length = 0;
  board.move(snapshot(5, [task('a'), task('b')]));
  assert.deepEqual(frames(res), []);
});

test('the delta read answers exactly the rows the client is missing', () => {
  const {routes, board} = mount();
  const route = routes.get(BOARD_DELTA_PATH);
  // Prime at revision 5 through a stream, then move the board.
  get(routes.get(BOARD_EVENTS_PATH), BOARD_EVENTS_PATH);
  board.move(snapshot(6, [task('a', 'a2'), task('b')]));
  board.move(snapshot(7, [task('a', 'a2'), task('c')]));
  const delta = JSON.parse(get(route, `${BOARD_DELTA_PATH}?since=5`).chunks.join(''));
  assert.equal(delta.ok, true);
  assert.equal(delta.revision, 7);
  assert.equal(delta.upToDate, false);
  assert.deepEqual(delta.changed.map(row => row.id).sort(), ['a', 'c']);
  assert.deepEqual(delta.removed, ['b']);
  assert.equal(delta.etag, boardEtag(snapshot(7, [task('a', 'a2'), task('c')])));
  assert.equal(delta.mirror.sessionDefaultPermission, 'workspace-write');
  assert.equal(delta.mirror.tasks, undefined, 'rows travel in changed, not in the mirror');
});

test('a current revision is an empty delta, not a refusal', () => {
  const {routes} = mount();
  const delta = JSON.parse(get(routes.get(BOARD_DELTA_PATH), `${BOARD_DELTA_PATH}?since=5`).chunks.join(''));
  assert.equal(delta.ok, true);
  assert.equal(delta.upToDate, true);
  assert.deepEqual(delta.changed, []);
  assert.deepEqual(delta.removed, []);
});

test('a mirror-only change announces a new validator and updates a current revision without task rows', t => {
  const {routes, board, routesHandle} = mount();
  t.after(() => routesHandle.dispose());
  const stream = get(routes.get(BOARD_EVENTS_PATH), BOARD_EVENTS_PATH);
  const before = frames(stream)[0];
  stream.chunks.length = 0;
  const next = {...snapshot(5, [task('a'), task('b')]), sessionDefaultPermission: 'read-only',
    power: {inhibited: true}, extensions: {supervisor: {counts: {sent: 2}}}};
  board.move(next);
  const [announcement] = frames(stream);
  assert.equal(announcement.revision, before.revision);
  assert.notEqual(announcement.etag, before.etag);
  assert.equal(announcement.etag, boardEtag(next));
  assert.deepEqual(announcement.changed, []);
  assert.deepEqual(announcement.removed, []);
  const response = get(routes.get(BOARD_DELTA_PATH), `${BOARD_DELTA_PATH}?since=5`);
  const delta = JSON.parse(response.chunks.join(''));
  assert.equal(response.status, 200);
  assert.equal(delta.fallback, undefined);
  assert.equal(delta.revision, 5);
  assert.equal(delta.etag, announcement.etag);
  assert.equal(delta.upToDate, true);
  assert.deepEqual(delta.changed, []);
  assert.deepEqual(delta.removed, []);
  assert.deepEqual(delta.order, ['a', 'b']);
  assert.equal(delta.mirror.sessionDefaultPermission, 'read-only');
  assert.deepEqual(delta.mirror.power, next.power);
  assert.deepEqual(delta.mirror.extensions, next.extensions);
});

test('an unanswerable revision falls back instead of guessing', () => {
  const {routes} = mount();
  const route = routes.get(BOARD_DELTA_PATH);
  for (const query of ['?since=4', '?since=-1', '?since=abc', '?since=99999999999999999', '']) {
    const res = get(route, `${BOARD_DELTA_PATH}${query}`);
    const body = JSON.parse(res.chunks.join(''));
    assert.equal(body.ok, true, query);
    assert.equal(body.fallback, true, query);
    assert.equal(body.changed, undefined, query);
    assert.equal(res.status, 200, query);
  }
});

test('auth and method handling match every other plugin route', () => {
  const denied = mount({getConnection: () => ({requestRejection: () => 401})});
  const delta = fakeResponse();
  denied.routes.get(BOARD_DELTA_PATH)({method: 'GET', url: BOARD_DELTA_PATH, headers: {}}, delta);
  assert.equal(delta.status, 401);
  assert.deepEqual(JSON.parse(delta.chunks.join('')), {ok: false, error: 'unauthorized'});
  const events = fakeResponse();
  denied.routes.get(BOARD_EVENTS_PATH)({method: 'GET', url: BOARD_EVENTS_PATH, headers: {}}, events);
  assert.equal(events.status, 401);

  const allowed = mount();
  const post = fakeResponse();
  allowed.routes.get(BOARD_DELTA_PATH)({method: 'POST', url: BOARD_DELTA_PATH, headers: {}}, post);
  assert.equal(post.status, 405);
  assert.equal(post.headers.allow, 'GET');
  const postStream = fakeResponse();
  allowed.routes.get(BOARD_EVENTS_PATH)({method: 'POST', url: BOARD_EVENTS_PATH, headers: {}}, postStream);
  assert.equal(postStream.status, 405);
});

test('dispose closes every socket and releases the board subscription', () => {
  const {routes, board, routesHandle} = mount();
  const res = get(routes.get(BOARD_EVENTS_PATH), BOARD_EVENTS_PATH);
  const other = get(routes.get(BOARD_EVENTS_PATH), BOARD_EVENTS_PATH);
  assert.equal(board.state.listeners.size, 1, 'one subscription serves every socket');
  routesHandle.dispose();
  assert.equal(res.destroyed, true);
  assert.equal(other.destroyed, true);
  assert.equal(board.state.listeners.size, 0);
  assert.equal(routes.has(BOARD_EVENTS_PATH), false);
  assert.equal(routes.has(BOARD_DELTA_PATH), false);
  // A late board change after dispose must not throw or write anywhere.
  board.move(snapshot(6, [task('a')]));
  assert.equal(res.chunks.length, 1, 'only the hello frame was ever written');
});

test('a board that is not published yet answers honestly instead of throwing', () => {
  const routes = new Map();
  registerBoardRoutes({
    register(path, handler) {routes.set(path, handler); return () => routes.delete(path)},
    getBoard: () => undefined,
    getConnection: () => ({requestRejection: () => undefined}),
  });
  const delta = JSON.parse(get(routes.get(BOARD_DELTA_PATH), `${BOARD_DELTA_PATH}?since=1`).chunks.join(''));
  assert.equal(delta.fallback, true);
  assert.equal(delta.revision, null);
  const stream = get(routes.get(BOARD_EVENTS_PATH), BOARD_EVENTS_PATH);
  assert.equal(stream.status, 200);
  assert.deepEqual(frames(stream), [], 'no hello frame without a board');
});
