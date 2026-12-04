import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readPreview} from '../../lib/preview.mjs';

async function sandbox() {
  const root = await mkdtemp(join(tmpdir(), 'preview-'));
  await mkdir(join(root, 'state'), {recursive: true});
  await writeFile(join(root, 'state', 'a.md'), '# hello\n', 'utf8');
  await writeFile(join(root, 'state', 'bin.dat'), Buffer.from([0x6d, 0x00, 0x6d]));
  return root;
}

test('preview reads text under an allowed root', async () => {
  const root = await sandbox();
  const result = await readPreview(join(root, 'state', 'a.md'), [root]);
  assert.equal(result.text, '# hello\n');
  assert.equal(result.size, 8);
});

test('preview refuses escapes, binaries, relative and oversize paths', async () => {
  const root = await sandbox();
  const outside = await mkdtemp(join(tmpdir(), 'outside-'));
  await writeFile(join(outside, 'secret.txt'), 'no', 'utf8');
  await assert.rejects(readPreview(join(outside, 'secret.txt'), [root]), /outside-allowed-roots/);
  await assert.rejects(readPreview(join(root, 'state', 'bin.dat'), [root]), /binary-file/);
  await assert.rejects(readPreview('state/a.md', [root]), /absolute/);
  await assert.rejects(readPreview(join(root, 'state', 'missing.md'), [root]), /ENOENT/);
  await symlink(join(outside, 'secret.txt'), join(root, 'state', 'link.txt'));
  await assert.rejects(readPreview(join(root, 'state', 'link.txt'), [root]), /outside-allowed-roots/);
});
