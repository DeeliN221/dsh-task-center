import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import semver from 'semver';

test('the bundle and embedded board accept the DSH RC4 host and browser peers', () => {
  const bundle = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const board = JSON.parse(readFileSync(new URL('../vendor/task-board/package.json', import.meta.url), 'utf8'));
  const release = '0.3.0-rc.4';
  for (const range of [bundle.engines.dsh, ...[bundle, board].flatMap(({peerDependencies}) => [
    peerDependencies['@deepseek-ai/dsh-tools'], peerDependencies['@deepseek-ai/dsh-llm'],
  ])]) {
    assert.ok(semver.satisfies(release, range), range);
    assert.ok(semver.satisfies('0.2.3', range), range);
    assert.ok(!semver.satisfies('0.3.0-rc.5', range, {includePrerelease: true}), range);
  }
  for (const {peerDependencies} of [bundle, board]) {
    assert.ok(semver.satisfies('4.2.1', peerDependencies['@deepseek-ai/cordis']));
    assert.ok(semver.satisfies('19.3.1', peerDependencies.react));
  }
});
