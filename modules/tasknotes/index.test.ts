import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {applyTaskNotes, resolveTaskNotesConfig} from './index.mjs';
import type {BoardTaskLike, TaskNotesBoardLike} from './bridge.mjs';

interface FakeAction {kind?: string; id?: string; taskId?: string; input?: {title?: string}}

/** A board stand-in with the extension surface the wiring uses. */
class ExtensionBoard implements TaskNotesBoardLike {
  tasks: BoardTaskLike[] = [];
  tools: Array<{name: string; execute(args: unknown, exec: unknown): Promise<unknown>}> = [];

  snapshot(): unknown { return {tasks: this.tasks}; }

  subscribe(): () => void { return () => {}; }

  apply(_requestId: string, action: unknown): unknown {
    const parsed = action as FakeAction;
    if (parsed.kind === 'create' && typeof parsed.id === 'string') {
      this.tasks.push({id: parsed.id, title: parsed.input?.title ?? '', status: 'todo', executions: []});
    }
    return {tasks: this.tasks};
  }

  registerExtension(extension: unknown): () => void {
    const value = extension as {start(host: {registerTool(tool: unknown): () => void}): void};
    value.start({registerTool: tool => { this.tools.push(tool as {name: string; execute(args: unknown, exec: unknown): Promise<unknown>}); return () => {}; }});
    return () => {};
  }
}

async function vault(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'tasknotes-wiring-'));
  await mkdir(join(root, '.obsidian', 'plugins', 'tasknotes'), {recursive: true});
  await writeFile(join(root, '.obsidian', 'plugins', 'tasknotes', 'data.json'), JSON.stringify({tasksFolder: 'Tasks', archiveFolder: 'Archive', taskTag: 'task'}));
  await mkdir(join(root, 'Tasks'), {recursive: true});
  await writeFile(join(root, 'Tasks', '示例任务.md'), ['---', 'id: 55555555-5555-5555-5555-555555555555', 'status: todo',
    'scheduled: 2026-12-06', 'dsh: true', 'dshWorkspace: ws-1', 'tags:', '- task', '---', '', '记得带拍子。', ''].join('\n'));
  return root;
}

test('config resolution fills defaults and stays off unless enabled', () => {
  const resolved = resolveTaskNotesConfig(undefined, '/home/x/.dsh');
  assert.equal(resolved.enabled, false);
  assert.equal(resolved.writeBack, true);
  assert.equal(resolved.candidateDays, 7);
  assert.equal(resolved.linksPath, '/home/x/.dsh/tasknotes/links.json');
});

test('wiring registers three tools that scan, import and report over a real vault', async () => {
  const root = await vault();
  const board = new ExtensionBoard();
  const warnings: string[] = [];
  const ctx = {taskBoard: board, logger: () => ({warn: (message: string) => warnings.push(message)})};
  const config = {...resolveTaskNotesConfig({enabled: true, vaultPath: root, linksPath: join(root, 'state', 'links.json')}, root)};
  const dispose = await applyTaskNotes(ctx, config);
  try {
    assert.deepEqual(board.tools.map(tool => tool.name).sort(), ['tasknotes_import', 'tasknotes_scan', 'tasknotes_status']);
    assert.deepEqual(warnings, []);
    const [scan, imported, status] = ['tasknotes_scan', 'tasknotes_import', 'tasknotes_status'].map(name => {
      const tool = board.tools.find(candidate => candidate.name === name);
      assert.ok(tool, `${name} registered`);
      return tool;
    });
    const scanned = await scan.execute({includeCandidates: true}, {}) as {tasks: Array<{title: string}>, candidates: unknown[]};
    assert.deepEqual(scanned.tasks.map(row => row.title), ['示例任务']);
    assert.deepEqual(scanned.candidates, []);
    const created = await imported.execute({path: 'Tasks/示例任务.md'}, {}) as {cardId: string, existing: boolean};
    assert.equal(created.existing, false);
    assert.equal(board.tasks.length, 1);
    const projected = await status.execute({key: '55555555-5555-5555-5555-555555555555'}, {}) as {card?: {id: string, status: string}};
    assert.equal(projected.card?.id, created.cardId);
    assert.equal(projected.card?.status, 'todo');
    const text = await readFile(join(root, 'Tasks', '示例任务.md'), 'utf8');
    assert.match(text, new RegExp(`dshCard: ${created.cardId}`));
  } finally {
    dispose();
  }
});

test('wiring keeps the plugin alive when the vault is missing', async () => {
  const warnings: string[] = [];
  const ctx = {taskBoard: new ExtensionBoard(), logger: () => ({warn: (message: string) => warnings.push(message)})};
  const config = resolveTaskNotesConfig({enabled: true, vaultPath: '/nonexistent/vault'}, '/home/x/.dsh');
  const dispose = await applyTaskNotes(ctx, config);
  dispose();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? '', /vault unusable/);
});
