import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {readScheduledNotePrompt} from './scheduled-prompt.mjs';

test('scheduled prompt uses the current Markdown body of the linked note', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-note-prompt-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const vaultPath = join(root, 'vault');
  const linksPath = join(root, 'links.json');
  await mkdir(vaultPath);
  const path = '每日学习.md';
  await writeFile(linksPath, JSON.stringify({notes: {key: {cardId: 'daily', path}}}));
  const config = {vaultPath, linksPath};
  assert.equal(await readScheduledNotePrompt(config, 'standalone'), undefined);
  await assert.rejects(readScheduledNotePrompt(config, 'daily'), /无法读取 TaskNotes 笔记/);

  const note = join(vaultPath, path);
  const properties = '---\r\ndsh: true\r\ndshCron: 30 7 * * *\r\n---\r\n';
  const body = '# 学习\r\n\r\n- 步骤一\r\n  - 细节\r\n';
  await writeFile(note, properties + body);
  assert.equal(await readScheduledNotePrompt(config, 'daily'), body);
  await writeFile(note, properties + '更新后的正文\r\n');
  assert.equal(await readScheduledNotePrompt(config, 'daily'), '更新后的正文\r\n');
  await writeFile(note, properties + '\r\n');
  await assert.rejects(readScheduledNotePrompt(config, 'daily'), /缺少有效的属性区或正文/);

  const outside = join(root, 'other.md');
  await writeFile(outside, properties + body);
  await rm(note);
  await symlink(outside, note);
  await assert.rejects(readScheduledNotePrompt(config, 'daily'), /无法读取 TaskNotes 笔记/);
});
