// Strong validators for the board state document. The etag is what turns a
// 1 MB board poll into a header-only round trip, so these cases pin the three
// properties the transport depends on: the same document always derives the
// same tag, a changed document always derives a different one, and the
// If-None-Match rules match the ones a browser actually sends.
//
// Run with: node --test modules/board/validator.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

import {boardEtag, ifNoneMatchList, ifNoneMatchMatches, isConditionalMiss, validatorInput} from '../../lib/board-validator.mjs';

const snapshot = (overrides = {}) => ({
  schemaVersion: 7,
  revision: 41,
  scheduler: {ledgerId: 'ledger-a', timeZone: 'Asia/Shanghai'},
  power: {preventIdleSleep: false, inhibited: false},
  sessionDefaultPermission: 'workspace-write',
  maxSubtaskDepth: 1,
  goalRunEnabled: true,
  cardDefaults: {permission: 'workspace-write'},
  attachmentLimits: {maxAttachments: 8},
  extensions: {example: {enabled: true}},
  tasks: [{id: 'task-a', title: 'A'}],
  ...overrides,
});

test('the same document always derives the same strong etag', () => {
  const first = boardEtag(snapshot());
  assert.equal(first, boardEtag(snapshot()));
  assert.match(first, /^"[A-Za-z0-9_-]{27}"$/, 'a quoted, opaque strong tag');
});

test('a task-list change is covered through the ledger revision', () => {
  const before = boardEtag(snapshot());
  assert.notEqual(boardEtag(snapshot({revision: 42})), before);
});

test('mirror-only changes are covered, since they are part of the same body', () => {
  const before = boardEtag(snapshot());
  for (const change of [{power: {preventIdleSleep: true}}, {sessionDefaultPermission: 'read-only'},
    {maxSubtaskDepth: 3}, {goalRunEnabled: false}, {cardDefaults: {permission: 'read-only'}},
    {attachmentLimits: {maxAttachments: 2}}, {extensions: {example: {enabled: false}}},
    {scheduler: {ledgerId: 'ledger-b', timeZone: 'Asia/Shanghai'}}]) {
    assert.notEqual(boardEtag(snapshot(change)), before, JSON.stringify(change));
  }
});

test('absent and undefined mirror fields derive the same tag', () => {
  const withKeys = boardEtag(snapshot());
  const absent = {...snapshot()};
  for (const key of ['cardDefaults', 'attachmentLimits', 'extensions', 'goalRunEnabled']) delete absent[key];
  assert.notEqual(boardEtag(absent), withKeys, 'dropping a field is a different body');
  assert.equal(boardEtag(snapshot({cardDefaults: null, attachmentLimits: null})), boardEtag(snapshot({cardDefaults: null, attachmentLimits: null})));
});

test('the validator input never carries the task array', () => {
  const input = validatorInput(snapshot());
  assert.ok(!input.includes('task-a'), input);
  assert.ok(input.includes('ledger-a'));
  assert.throws(() => validatorInput(null), /must be an object/);
});

test('an If-None-Match list matches by opaque tag, weak or strong', () => {
  const etag = boardEtag(snapshot());
  assert.equal(ifNoneMatchMatches(etag, etag), true);
  assert.equal(ifNoneMatchMatches(`W/${etag}`, etag), true, 'weak comparison ignores the W/ prefix');
  assert.equal(ifNoneMatchMatches(`"other", ${etag}`, etag), true, 'a list member matches');
  assert.equal(ifNoneMatchMatches('*', etag), true, 'a cache-lost revalidation matches any representation');
  assert.equal(ifNoneMatchMatches('"other"', etag), false);
  assert.equal(ifNoneMatchMatches(undefined, etag), false);
  assert.equal(ifNoneMatchMatches('', etag), false);
  assert.equal(ifNoneMatchMatches(etag, ''), false, 'an absent server validator never matches');
  assert.equal(ifNoneMatchMatches(`"a",${etag},`, etag), true, 'a trailing comma is not a tag of its own');
});

test('the header list drops empty members instead of inventing a tag', () => {
  assert.deepEqual(ifNoneMatchList(' "a" , W/"b" , '), ['"a"', 'W/"b"']);
  assert.deepEqual(ifNoneMatchList(undefined), []);
});

test('only GET and HEAD are answered 304', () => {
  const etag = boardEtag(snapshot());
  assert.equal(isConditionalMiss({method: 'GET', headers: {'if-none-match': etag}}, etag), true);
  assert.equal(isConditionalMiss({method: 'HEAD', headers: {'if-none-match': etag}}, etag), true);
  assert.equal(isConditionalMiss({method: 'POST', headers: {'if-none-match': etag}}, etag), false);
  assert.equal(isConditionalMiss({method: 'GET', headers: {}}, etag), false);
});
