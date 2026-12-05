import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openLinks} from './links.mjs';

test('a missing mapping file starts empty and persists entries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tasknotes-links-'));
  const file = join(root, 'nested', 'links.json');
  const links = await openLinks(file);
  assert.equal(links.warning(), undefined);
  assert.deepEqual(links.all(), []);
  await links.set('note-1', {cardId: 'card-1', path: 'Tasks/a.md', sha256: 'abc', importedAt: '2026-12-05T00:00:00.000Z'});
  const reopened = await openLinks(file);
  assert.deepEqual(reopened.get('note-1'), {cardId: 'card-1', path: 'Tasks/a.md', sha256: 'abc', importedAt: '2026-12-05T00:00:00.000Z'});
  const onDisk = JSON.parse(await readFile(file, 'utf8')) as {version: number};
  assert.equal(onDisk.version, 1);
});

test('a corrupt mapping file is moved aside and reported', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tasknotes-links-bad-'));
  const file = join(root, 'links.json');
  await writeFile(file, '{not json');
  const warnings: string[] = [];
  const links = await openLinks(file, message => warnings.push(message));
  assert.equal(links.all().length, 0);
  assert.match(links.warning() ?? '', /moved to/);
  assert.equal(warnings.length, 1);
  await links.set('note-1', {cardId: 'card-1', path: 'Tasks/a.md', sha256: 'abc', importedAt: 'now'});
  assert.equal((await openLinks(file)).get('note-1')?.cardId, 'card-1');
});

test('remove drops an entry and rewrites the file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tasknotes-links-rm-'));
  const file = join(root, 'links.json');
  const links = await openLinks(file);
  await links.set('a', {cardId: 'c', path: 'Tasks/a.md', sha256: '', importedAt: ''});
  await links.remove('a');
  assert.equal(links.get('a'), undefined);
  assert.deepEqual((await openLinks(file)).all(), []);
});
