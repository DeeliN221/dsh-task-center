// The board draws a per-column source header only when the split carries
// information. One source is the ordinary case and must render as plain cards,
// so the rule lives in `source-group.ts` where it can be exercised without a
// DOM: the column keeps no "本地任务 14 / 收起" row of its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';

const root = new URL('../../vendor/task-board/src/client/board/', import.meta.url);
function sourceModule(path) {
  return stripTypeScriptTypes(readFileSync(new URL(path, root), 'utf8'), {mode: 'strip'})
    .replace(/^import[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, '')
    .replace(/^export\s*\{[^}]*\}\s*from\s+["'][^"']+["'];?\s*$/gm, '')
    .replace(/\bexport (?=(?:async|class|function|const|let|var)\b)/g, '');
}

const code = sourceModule('source-group.ts');
const context = vm.createContext({});
// `groupTasksBySource` and `needsSourceGroupHeader` are the two pieces the
// board's column body branches on; nothing here touches the DOM.
const scope = vm.runInContext(`${code}\n;({groupTasksBySource, needsSourceGroupHeader, LOCAL_SOURCE_GROUP_ID, isSourceGroupFolded})`, context);

const local = id => ({id});
const provider = (id, label) => ({id, label});

test('a single source renders no header row', () => {
  const bucket = scope.groupTasksBySource([local('a'), local('b')], []);
  assert.equal(bucket.length, 1);
  assert.equal(scope.needsSourceGroupHeader(bucket.length), false);
});

test('an empty column asks for no header either', () => {
  assert.equal(scope.groupTasksBySource([], []).length, 0);
  assert.equal(scope.needsSourceGroupHeader(0), false);
});

test('two or more sources keep the header, so the split stays readable', () => {
  const selector = task => (task.id === 'a' ? provider('repo-1', 'owner/one') : undefined);
  const buckets = scope.groupTasksBySource([local('a'), local('b')], [selector]);
  assert.equal(buckets.length, 2);
  // Cross-realm arrays: compare contents, not the vm context's Array prototype.
  assert.equal(buckets.map(bucket => bucket.id).sort().join(','), 'local,repo-1');
  assert.equal(scope.needsSourceGroupHeader(buckets.length), true);
});

test('the local bucket stays last and stays labelled by the board, not the provider', () => {
  const selector = task => (task.id === 'b' ? provider('repo-2', 'owner/two') : undefined);
  const buckets = scope.groupTasksBySource([local('a'), local('b')], [selector]);
  assert.equal(buckets.at(-1).id, scope.LOCAL_SOURCE_GROUP_ID);
  assert.equal(buckets.at(-1).local, true);
  assert.equal(buckets.at(-1).label, '');
});

test('a fold override never folds a source group the board no longer draws a header for', () => {
  // The single-source column has no disclosure control, so the fold state that
  // used to hide a settled column behind "本地任务 14" cannot leak into it: the
  // body is rendered unconditionally, and only a multi-source column consults
  // the preference (see the fold branch in TaskBoard.tsx).
  const folds = {'done:local': true};
  assert.equal(scope.isSourceGroupFolded(folds, 'done', 'local', false), true);
  const bucket = scope.groupTasksBySource([local('a')], []);
  assert.equal(scope.needsSourceGroupHeader(bucket.length), false);
});
