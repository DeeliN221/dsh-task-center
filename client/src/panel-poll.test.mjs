import test from 'node:test';
import assert from 'node:assert/strict';
import {createPanelPoll} from './panel-poll.mjs';
const flush = () => new Promise(resolve => setImmediate(resolve));
function harness(options = {}) {
  let seq = 0;
  const timers = new Map(), calls = [], changes = [];
  const controller = createPanelPoll({
    fetcher(url, options) { return new Promise((resolve, reject) => calls.push({url, options, resolve, reject})); },
    onChange: state => changes.push(state),
    schedule(fn, ms) { const id = ++seq; timers.set(id, {fn, ms}); return id; },
    cancel(id) { timers.delete(id); },
    ...options,
  });
  return {controller, calls, changes, timers, run(ms) {
    const item = [...timers].find(([, timer]) => timer.ms === ms);
    assert.ok(item, `timer ${ms} exists`); timers.delete(item[0]); item[1].fn();
  }};
}
function response(data, etag = '"v1"') { return {ok: true, status: 200, headers: new Headers({etag}), json: async () => data}; }
const start = h => h.controller.update({mounted: true, visible: true, url: '/panel?page=1'});

test('requires both mounted and visible, stops timers and aborts when hidden', async () => {
  const h = harness();
  h.controller.update({mounted: true, visible: false, url: '/panel'});
  assert.equal(h.calls.length, 0);
  h.controller.update({visible: true}); assert.equal(h.calls.length, 1);
  h.controller.update({visible: false});
  assert.equal(h.calls[0].options.signal.aborted, true); assert.equal(h.timers.size, 0);
  const changes = h.changes.length;
  h.calls[0].reject(new DOMException('Aborted', 'AbortError')); await flush();
  assert.equal(h.changes.length, changes); assert.equal(h.timers.size, 0);
  h.controller.update({visible: true}); assert.equal(h.calls.length, 2);
  h.controller.dispose(); assert.equal(h.calls[1].options.signal.aborted, true); assert.equal(h.timers.size, 0);
  h.calls[1].reject(new DOMException('Aborted', 'AbortError')); await flush();
  assert.equal(h.timers.size, 0);
});

test('ETag sends conditional request and 304 neither reads a body nor redraws', async () => {
  const h = harness(); start(h);
  const data = {sections: {tasks: {items: [{id: 'a'}]}}};
  h.calls[0].resolve(response(data)); await flush();
  const changes = h.changes.length;
  h.run(10000); assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].options.headers['If-None-Match'], '"v1"');
  h.calls[1].resolve({status: 304, json() { assert.fail('304 must not parse JSON'); }}); await flush();
  assert.equal(h.changes.length, changes); assert.equal(h.changes.at(-1).data, data);
  h.controller.dispose();
});

test('refresh error preserves last known data, a subsequent 304 clears only the error', async () => {
  const h = harness(); start(h);
  const data = {count: 42}; h.calls[0].resolve(response(data)); await flush();
  h.run(10000); h.calls[1].reject(new Error('offline')); await flush();
  assert.equal(h.changes.at(-1).data, data); assert.equal(h.changes.at(-1).error.message, 'offline');
  h.run(10000); h.calls[2].resolve({status: 304}); await flush();
  assert.equal(h.changes.at(-1).data, data); assert.equal(h.changes.at(-1).error, null);
  h.controller.dispose();
});

test('URL change aborts old request and waits for settlement without overlapping or leaking a stale response', async () => {
  const h = harness(); start(h);
  h.controller.update({url: '/panel?page=2'});
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].options.signal.aborted, true);
  h.calls[0].resolve({status: 200, ok: true, json() { assert.fail('stale response must not be parsed'); }}); await flush();
  assert.equal(h.calls.length, 2); assert.equal(h.calls[1].url, '/panel?page=2');
  h.calls[1].resolve(response({page: 2}, '"v2"')); await flush();
  assert.equal(h.changes.at(-1).data.page, 2);
  h.controller.update({url: '/panel?page=1'});
  assert.equal(h.changes.at(-1).data, null);
  h.controller.dispose(); h.calls[2].reject(new DOMException('Aborted', 'AbortError')); await flush();
});

test('requests never overlap under repeated active updates; timeout is isolated from last data', async () => {
  const h = harness(); start(h);
  for (let i = 0; i < 20; i++) h.controller.update({mounted: true, visible: true});
  assert.equal(h.calls.length, 1);
  h.calls[0].resolve(response({ok: true})); await flush(); h.run(10000);
  h.run(12000); assert.equal(h.calls[1].options.signal.aborted, true);
  h.calls[1].reject(new DOMException('Aborted', 'AbortError')); await flush();
  assert.equal(h.changes.at(-1).data.ok, true); assert.equal(h.changes.at(-1).error.message, 'HTTP timeout');
  h.controller.dispose();
});

test('timeout immediately exposes error when transport ignores abort, discards late 200, and retains single flight', async () => {
  const h = harness(); start(h);
  const data = {lastGood: true}; h.calls[0].resolve(response(data)); await flush(); h.run(10000);
  h.run(12000);
  assert.equal(h.changes.at(-1).data, data); assert.equal(h.changes.at(-1).error.code, 'timeout');
  assert.equal(h.calls[1].options.signal.aborted, true); assert.equal(h.calls.length, 2);
  for (let i = 0; i < 10; i++) h.controller.update({visible: true, mounted: true});
  assert.equal(h.calls.length, 2); assert.equal(h.timers.size, 0);
  const changes = h.changes.length;
  h.calls[1].resolve({ok: true, status: 200, json() { assert.fail('late timed-out response must not parse'); }}); await flush();
  assert.equal(h.changes.length, changes); assert.equal(h.changes.at(-1).data, data);
  assert.equal(h.calls.length, 2); h.run(10000); assert.equal(h.calls.length, 3);
  h.calls[2].resolve(response({recovered: true})); await flush();
  assert.equal(h.changes.at(-1).data.recovered, true); assert.equal(h.changes.at(-1).error, null);
  h.controller.dispose();
});

test('timeout during body decoding also discards a late decoded body', async () => {
  const h = harness(); start(h);
  let finishBody;
  h.calls[0].resolve({ok: true, status: 200, headers: new Headers(), json: () => new Promise(resolve => { finishBody = resolve; })}); await flush();
  h.run(12000); assert.equal(h.changes.at(-1).error.code, 'timeout');
  const changes = h.changes.length; finishBody({late: true}); await flush();
  assert.equal(h.changes.length, changes); assert.equal(h.changes.at(-1).data, undefined);
  h.controller.dispose();
});

test('detail mode requests only when enabled and schedules no recurring poll', async () => {
  const h = harness({interval: false});
  h.controller.update({mounted: true, visible: false, url: '/panel?section=followups&id=f1'});
  assert.equal(h.calls.length, 0);
  h.controller.update({visible: true}); h.calls[0].resolve(response({detail: {text: 'full text'}})); await flush();
  assert.equal(h.timers.size, 0); assert.equal(h.calls.length, 1);
  h.controller.update({visible: false}); h.controller.update({visible: true});
  assert.equal(h.calls.length, 2); assert.equal(h.changes.at(-1).data.detail.text, 'full text');
  assert.equal(h.calls[1].options.headers['If-None-Match'], '"v1"');
  h.controller.dispose(); h.calls[1].reject(new DOMException('Aborted', 'AbortError')); await flush();
});

test('dispose suppresses late successful transport completion', async () => {
  const h = harness(); start(h); const changes = h.changes.length;
  h.controller.dispose(); h.calls[0].resolve(response({late: true})); await flush();
  assert.equal(h.changes.length, changes); assert.equal(h.timers.size, 0);
});
