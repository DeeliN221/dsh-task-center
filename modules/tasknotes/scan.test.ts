import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readNote, scanVault} from './scan.mjs';

async function vault(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'tasknotes-scan-'));
  await mkdir(join(root, '.obsidian', 'plugins', 'tasknotes'), {recursive: true});
  await writeFile(join(root, '.obsidian', 'plugins', 'tasknotes', 'data.json'), JSON.stringify({
    tasksFolder: 'Tasks', archiveFolder: 'Archive', taskTag: 'task',
  }));
  await mkdir(join(root, 'Tasks'), {recursive: true});
  return root;
}

function note(extra: Record<string, string>, body = 'body'): string {
  const lines = ['---', 'id: 11111111-1111-1111-1111-111111111111', 'status: todo', ...Object.entries(extra).map(([key, value]) => `${key}: ${value}`), 'tags:', '- task', '---', '', body, ''];
  return lines.join('\n');
}

test('scan separates handed-off tasks from due candidates', async () => {
  const root = await vault();
  const now = Date.parse('2026-12-05T12:00:00+08:00');
  await writeFile(join(root, 'Tasks', 'handed-off.md'), note({dsh: 'true', scheduled: '2026-12-20'}));
  await writeFile(join(root, 'Tasks', 'due-soon.md'), note({scheduled: '2026-12-06'}));
  await writeFile(join(root, 'Tasks', 'done.md'), note({scheduled: '2026-12-06', status: 'done'}));
  await writeFile(join(root, 'Tasks', 'no-task-tag.md'), ['---', 'status: open', 'tags:', '- notes', '---', ''].join('\n'));
  await writeFile(join(root, 'Tasks', 'plain.md'), 'no frontmatter here\n');
  const result = await scanVault({vaultPath: root, now});
  assert.deepEqual(result.tasks.map(task => task.title), ['handed-off']);
  assert.deepEqual(result.candidates.map(task => task.title), ['due-soon']);
  assert.equal(result.warnings.some(warning => warning.includes('no-task-tag')), true);
  assert.equal(result.warnings.some(warning => warning.includes('plain.md')), true);
});

test('candidate window limits what is listed', async () => {
  const root = await vault();
  const now = Date.parse('2026-12-05T12:00:00+08:00');
  await writeFile(join(root, 'Tasks', 'later.md'), note({scheduled: '2027-03-01'}));
  const result = await scanVault({vaultPath: root, now, candidateDays: 7});
  assert.deepEqual(result.candidates, []);
  const wide = await scanVault({vaultPath: root, now, candidateDays: 400});
  assert.deepEqual(wide.candidates.map(task => task.title), ['later']);
});

test('readNote refuses a path outside the tasks folder', async () => {
  const root = await vault();
  await mkdir(join(root, 'Elsewhere'), {recursive: true});
  await writeFile(join(root, 'Elsewhere', 'x.md'), note({}));
  await assert.rejects(readNote(root, 'Elsewhere/x.md'), /outside the tasks folder/);
  await writeFile(join(root, 'Tasks', 'ok.md'), note({}));
  const loaded = await readNote(root, 'Tasks/ok.md');
  assert.equal(loaded.title, 'ok');
  assert.match(loaded.sha256, /^[0-9a-f]{64}$/);
});
