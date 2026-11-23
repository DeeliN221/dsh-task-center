// The board change log: what a delta may say, and when it must refuse.
//
// A delta that silently omits a changed row would leave a tab showing a
// document the Host never confirmed, so the log has to be able to tell
// "I know the gap" apart from "I do not" and answer the second with a
// fallback. These cases pin both sides of that boundary, plus the union rules
// (removal, re-add, superset gaps) a client applies blindly.
//
// Run with: node --test modules/board/delta.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

import {createBoardDeltaLog, deltaMirror, taskFingerprint} from '../../lib/board-delta.mjs';
import {boardEtag} from '../../lib/board-validator.mjs';

/** A snapshot with the fields the board actually serves. */
const snapshot = (revision, tasks, extra = {}) => ({
  schemaVersion: 7,
  revision,
  tasks,
  scheduler: {ledgerId: 'ledger-a'},
  power: {inhibited: false},
  sessionDefaultPermission: 'workspace-write',
  maxSubtaskDepth: 1,
  goalRunEnabled: true,
  cardDefaults: {permission: 'workspace-write'},
  ...extra,
});
const task = (id, title = id, extra = {}) => ({id, title, status: 'todo', updatedAt: 1, ...extra});

test('any row-level change moves the fingerprint', () => {
  assert.equal(taskFingerprint(task('a')), taskFingerprint(task('a')));
  assert.notEqual(taskFingerprint(task('a')), taskFingerprint(task('a', 'renamed')));
  assert.notEqual(taskFingerprint(task('a')), taskFingerprint(task('a', 'a', {status: 'running'})));
  assert.equal(taskFingerprint(undefined), 'null');
});

test('the first observation primes the log and records nothing as changed from before', () => {
  const log = createBoardDeltaLog();
  assert.equal(log.revision, undefined);
  const entry = log.observe(snapshot(5, [task('a')]));
  assert.equal(entry.revision, 5);
  assert.equal(entry.from, 5, 'nothing is known before the first observation');
  assert.deepEqual(entry.changed.map(row => row.id), ['a']);
  assert.equal(entry.etag, boardEtag(snapshot(5, [task('a')])));
  // A client at an older revision cannot be served from this history.
  assert.equal(log.since(4), undefined);
  // A client at the primed revision is up to date.
  assert.deepEqual(log.since(5), {revision: 5, etag: entry.etag, mirror: entry.mirror, changed: [], removed: [], order: ['a'], upToDate: true});
});

test('an unchanged snapshot records nothing, so the stream stays silent', () => {
  const log = createBoardDeltaLog();
  log.observe(snapshot(5, [task('a')]));
  assert.equal(log.observe(snapshot(5, [task('a')])), undefined);
  assert.equal(log.size, 1);
});

test('a delta carries exactly the changed and removed rows', () => {
  const log = createBoardDeltaLog();
  log.observe(snapshot(5, [task('a'), task('b')]));
  log.observe(snapshot(6, [task('a', 'a2'), task('b')]));
  log.observe(snapshot(7, [task('a', 'a2'), task('c')]));
  const delta = log.since(5);
  assert.equal(delta.revision, 7);
  assert.deepEqual(delta.changed.map(row => row.id).sort(), ['a', 'c']);
  assert.equal(delta.changed.find(row => row.id === 'a').title, 'a2', 'the latest row wins');
  assert.deepEqual(delta.removed, ['b']);
  assert.equal(delta.etag, boardEtag(snapshot(7, [task('a', 'a2'), task('c')])));
  assert.equal(delta.upToDate, false);
  assert.deepEqual(delta.order, ['a', 'c'], 'the delta carries the document row order, not just the rows');
});

test('a re-added row is a row, not a removal', () => {
  const log = createBoardDeltaLog();
  log.observe(snapshot(5, [task('a')]));
  log.observe(snapshot(6, []));
  log.observe(snapshot(7, [task('a')]));
  const delta = log.since(5);
  assert.deepEqual(delta.changed.map(row => row.id), ['a']);
  assert.deepEqual(delta.removed, []);
});

test('a client already current gets an empty, up-to-date delta', () => {
  const log = createBoardDeltaLog();
  log.observe(snapshot(5, [task('a')]));
  const delta = log.since(5);
  assert.equal(delta.upToDate, true);
  assert.deepEqual(delta.changed, []);
  assert.deepEqual(delta.removed, []);
});

test('a gap wider than one revision is answered as a superset, never a subset', () => {
  const log = createBoardDeltaLog();
  log.observe(snapshot(5, [task('a'), task('b')]));
  log.observe(snapshot(6, [task('a', 'a2'), task('b')]));
  log.observe(snapshot(7, [task('a', 'a2'), task('b', 'b2')]));
  // The client skipped revision 6 entirely; it must still learn both rows.
  const delta = log.since(5);
  assert.deepEqual(delta.changed.map(row => row.id).sort(), ['a', 'b']);
});

test('a revision older than the retained history, or newer than the Host, is refused', () => {
  const log = createBoardDeltaLog({limit: 2});
  log.observe(snapshot(5, [task('a')]));
  log.observe(snapshot(6, [task('a', 'a2')]));
  log.observe(snapshot(7, [task('a', 'a3')]));
  log.observe(snapshot(8, [task('a', 'a4')]));
  assert.equal(log.size, 2);
  assert.equal(log.since(4), undefined, 'predates the history');
  assert.equal(log.since(8).upToDate, true, 'current revision still answers');
  assert.equal(log.since(9), undefined, 'the client is ahead of the Host (rolled-back ledger)');
  assert.equal(log.since(-1), undefined);
  assert.equal(log.since('not-a-revision'), undefined);
  assert.equal(createBoardDeltaLog().since(0), undefined, 'an unprimed log cannot answer at all');
});

test('the mirror subset travels with the delta', () => {
  const log = createBoardDeltaLog();
  log.observe(snapshot(5, [task('a')]));
  log.observe(snapshot(6, [task('a')], {maxSubtaskDepth: 2, sessionDefaultPermission: 'read-only'}));
  const delta = log.since(5);
  assert.equal(delta.mirror.maxSubtaskDepth, 2);
  assert.equal(delta.mirror.sessionDefaultPermission, 'read-only');
  assert.equal(deltaMirror(null).constructor, Object);
  assert.deepEqual(deltaMirror(undefined), {});
  assert.ok(!('tasks' in deltaMirror(snapshot(5, [task('a')]))));
});

test('a malformed snapshot is ignored instead of recorded', () => {
  const log = createBoardDeltaLog();
  assert.equal(log.observe(null), undefined);
  assert.equal(log.observe(undefined), undefined);
  log.observe(snapshot(5, [task('a'), {title: 'no id'}, null]));
  assert.equal(log.revision, 5);
  assert.equal(log.since(5).upToDate, true);
  assert.equal(log.observe(snapshot('invalid', [task('other')])), undefined);
  assert.deepEqual(log.since(5).order, ['a'], 'invalid observations cannot corrupt confirmed order');
});

test('mirror-only changes at the same revision update the validator and delta mirror', () => {
  const log = createBoardDeltaLog();
  const first = log.observe(snapshot(5, [task('a')]));
  const changed = log.observe(snapshot(5, [task('a')], {maxSubtaskDepth: 3}));
  assert.notEqual(changed.etag, first.etag);
  assert.deepEqual(changed.changed, []);
  assert.equal(log.since(5).mirror.maxSubtaskDepth, 3);
  assert.equal(log.since(5).etag, changed.etag);
  log.observe(snapshot(6, [task('a', 'new')]));
  const latest = log.observe(snapshot(6, [task('a', 'new')], {maxSubtaskDepth: 4}));
  assert.equal(log.since(5).mirror.maxSubtaskDepth, 4);
  assert.equal(log.since(5).etag, latest.etag);
});

test('an unobserved intermediate revision cannot establish a safe delta base', () => {
  const log = createBoardDeltaLog();
  log.observe(snapshot(5, [task('a')]));
  log.observe(snapshot(8, [task('a', 'new')]));
  assert.equal(log.since(6), undefined);
  assert.equal(log.since(7), undefined);
  assert.equal(log.since(5).changed[0].title, 'new');
});

test('rollback and ledger replacement discard the earlier history', () => {
  const log = createBoardDeltaLog();
  log.observe(snapshot(5, [task('a')]));
  log.observe(snapshot(6, [task('a', 'new')]));
  log.observe(snapshot(3, [task('b')]));
  assert.equal(log.since(2), undefined);
  assert.equal(log.since(5), undefined);
  log.observe(snapshot(6, [task('c')], {scheduler: {ledgerId: 'ledger-b'}}));
  assert.equal(log.since(3), undefined);
  assert.equal(log.since(6).mirror.scheduler.ledgerId, 'ledger-b');
});

test('a log refuses an unusable limit', () => {
  assert.throws(() => createBoardDeltaLog({limit: 0}), /positive integer/);
  assert.throws(() => createBoardDeltaLog({limit: 1.5}), /positive integer/);
});
