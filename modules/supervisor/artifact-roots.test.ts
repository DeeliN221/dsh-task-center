import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultArtifactRoots } from './index.mjs';

/**
 * The NAS keeps the workspace beside DSH_HOME (/data/workspace for /data/dsh),
 * every other station keeps it elsewhere. The default roots therefore derive
 * from DSH_HOME and must only ever contain directories that exist.
 */

test('artifact roots derive from DSH_HOME and keep the sibling workspace', async t => {
  const root = await mkdtemp(join(tmpdir(), 'tc-artifact-roots-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = join(root, 'data', 'dsh');
  const workspace = join(root, 'data', 'workspace');
  await mkdir(home, { recursive: true });
  await mkdir(workspace);

  const roots = defaultArtifactRoots({ DSH_HOME: home });
  assert.ok(roots.includes(workspace), `expected ${workspace} in ${JSON.stringify(roots)}`);
  assert.deepEqual([...roots], [...new Set(roots)], 'roots must be de-duplicated');
});

test('missing roots are skipped instead of making coordination unavailable', async t => {
  const root = await mkdtemp(join(tmpdir(), 'tc-artifact-missing-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const absentHome = join(root, 'absent', 'dsh');

  const roots = defaultArtifactRoots({ DSH_HOME: absentHome });
  assert.ok(!roots.includes(join(root, 'absent', 'workspace')), 'a directory that does not exist cannot hold artifacts');
  for (const entry of roots) assert.equal(typeof entry, 'string');
});
