import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createBridge, type BoardTaskLike, type TaskNotesBoardLike} from './bridge.mjs';
import {openLinks} from './links.mjs';
import {scanVault} from './scan.mjs';

interface FakeAction {kind?: string; id?: string; taskId?: string; input?: {title?: string; prompt?: string; workspaceId?: string; model?: string; permission?: string}}

/** A board stand-in that honours the create/run actions the bridge uses. */
class FakeBoard implements TaskNotesBoardLike {
  tasks: BoardTaskLike[] = [];
  readonly actions: FakeAction[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly defaultPermission: string;
  constructor(defaultPermission = 'workspace-write') { this.defaultPermission = defaultPermission; }

  snapshot(): unknown {
    return {tasks: this.tasks, sessionDefaultPermission: this.defaultPermission};
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  apply(_requestId: string, action: unknown): unknown {
    const parsed = action as FakeAction;
    this.actions.push(parsed);
    if (parsed.kind === 'create' && typeof parsed.id === 'string') {
      this.tasks.push({id: parsed.id, title: parsed.input?.title ?? '', status: 'todo', executions: []});
    }
    if (parsed.kind === 'run' && typeof parsed.taskId === 'string') {
      const task = this.tasks.find(row => row.id === parsed.taskId);
      if (task !== undefined) {
        task.status = 'running';
        task.executions = [{sessionId: 'session-run-1', startedAt: 1000}];
      }
    }
    this.emit();
    return {tasks: this.tasks};
  }

  emit(): void {
    for (const listener of this.listeners) listener();
  }
}

async function fixture(options: {dsh?: boolean; writeBack?: boolean; extra?: string[]; defaultPermission?: string; workspace?: string | null} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'tasknotes-bridge-'));
  await mkdir(join(root, '.obsidian', 'plugins', 'tasknotes'), {recursive: true});
  await writeFile(join(root, '.obsidian', 'plugins', 'tasknotes', 'data.json'), JSON.stringify({tasksFolder: 'Tasks', archiveFolder: 'Archive', taskTag: 'task'}));
  await mkdir(join(root, 'Tasks'), {recursive: true});
  // The bridge fails closed without a workspace pin, so the shared fixture
  // carries one; `workspace: null` omits the key and `workspace: '   '` writes
  // a blank value, which are the two refusals under test.
  const workspace = options.workspace === undefined ? 'ws-1' : options.workspace;
  const workspaceLine = workspace === null ? [] : [`dshWorkspace: ${workspace.trim().length === 0 ? JSON.stringify(workspace) : workspace}`];
  const text = ['---', 'id: 22222222-2222-2222-2222-222222222222', 'status: todo', 'scheduled: 2026-12-06',
    `dsh: ${options.dsh === false ? 'false' : 'true'}`, ...workspaceLine, ...(options.extra ?? []), 'tags:', '- task', '---', '', '记得带拍子。', ''].join('\n');
  await writeFile(join(root, 'Tasks', '示例任务.md'), text);
  const links = await openLinks(join(root, 'state', 'links.json'));
  const board = new FakeBoard(options.defaultPermission);
  const bridge = createBridge({board, links, vaultPath: root, writeBack: options.writeBack !== false, now: () => Date.parse('2026-12-05T10:00:00.000Z')});
  const scan = await scanVault({vaultPath: root, now: Date.parse('2026-12-05T10:00:00.000Z')});
  assert.equal(scan.tasks.length, 1);
  const note = scan.tasks[0];
  assert.ok(note);
  return {root, links, board, bridge, note, file: join(root, 'Tasks', '示例任务.md')};
}

test('import creates a card, links it and writes dshCard back', async () => {
  const {bridge, board, links, note, file} = await fixture();
  const result = await bridge.importNote(note);
  assert.equal(result.existing, false);
  assert.equal(result.ran, false);
  assert.equal(board.tasks.length, 1);
  assert.equal(board.tasks[0]?.title, '示例任务');
  assert.match(board.actions[0]?.input?.prompt ?? '', /记得带拍子/);
  assert.equal(links.get(note.key)?.cardId, result.cardId);
  const text = await readFile(file, 'utf8');
  assert.match(text, new RegExp(`dshCard: ${result.cardId}`));
  assert.match(text, /dshState: todo/);
  assert.match(text, /记得带拍子。/);
});

test('importing the same note twice returns the existing card', async () => {
  const {bridge, board, note} = await fixture();
  const first = await bridge.importNote(note);
  const second = await bridge.importNote(note);
  assert.equal(second.existing, true);
  assert.equal(second.cardId, first.cardId);
  assert.equal(board.tasks.length, 1);
  // Idempotency comes first: a note whose pin was removed after linking still
  // resolves to the card it already owns instead of failing closed.
  const third = await bridge.importNote({...note, dshWorkspace: ''});
  assert.equal(third.existing, true);
  assert.equal(third.cardId, first.cardId);
  assert.equal(board.tasks.length, 1);
});

test('a note without dshWorkspace is refused before any card is created', async () => {
  const {bridge, board, note, file} = await fixture({workspace: null});
  await assert.rejects(bridge.importNote(note), (error: Error) => {
    assert.match(error.message, /没有钉工作区/);
    assert.match(error.message, /dshWorkspace: <工作区id>/);
    assert.match(error.message, /工作区 id 可在任务中心查看/);
    return true;
  });
  assert.equal(board.actions.length, 0, 'board.apply was never called');
  assert.equal(board.tasks.length, 0);
  assert.doesNotMatch(await readFile(file, 'utf8'), /dshCard:/);
});

test('a whitespace-only dshWorkspace is refused the same way', async () => {
  const {bridge, board, note, file} = await fixture({workspace: '   '});
  await assert.rejects(bridge.importNote(note), /没有钉工作区/);
  assert.equal(board.actions.length, 0);
  assert.equal(board.tasks.length, 0);
  assert.doesNotMatch(await readFile(file, 'utf8'), /dshCard:/);
});

test('a pinned workspace is passed to the created card', async () => {
  const {bridge, board, note} = await fixture({workspace: 'a6cd8f5e-9902-434c-97de-84edd8297f32'});
  const result = await bridge.importNote(note);
  assert.equal(result.existing, false);
  const create = board.actions.find(action => action.kind === 'create');
  assert.equal(create?.input?.workspaceId, 'a6cd8f5e-9902-434c-97de-84edd8297f32');
});

test('reconcile writes state, session and stamp, and preserves the user text', async () => {
  const {bridge, board, note, file} = await fixture();
  await bridge.importNote(note);
  const task = board.tasks[0];
  assert.ok(task);
  task.status = 'done';
  task.executions = [{sessionId: 'session-done-1', result: 'succeeded', startedAt: 1000, endedAt: 2000}];
  const result = await bridge.reconcile();
  assert.equal(result.written, 1);
  const text = await readFile(file, 'utf8');
  assert.match(text, /dshState: done/);
  assert.match(text, /dshSession: session-done-1/);
  assert.match(text, /dshUpdated: "1970-01-01T00:00:02.000Z"/);
  assert.match(text, /status: todo/, "the user's status is untouched");
  assert.match(text, /记得带拍子。/);
  const again = await bridge.reconcile();
  assert.equal(again.written, 0);
  assert.equal(again.unchanged, 1);
});

test('a note edited between import and reconcile keeps the user edit', async () => {
  const {bridge, board, note, file} = await fixture();
  await bridge.importNote(note);
  const edited = (await readFile(file, 'utf8')).replace('记得带拍子。', '记得带拍子和水。');
  await writeFile(file, edited);
  const task = board.tasks[0];
  assert.ok(task);
  task.status = 'done';
  await bridge.reconcile();
  const text = await readFile(file, 'utf8');
  assert.match(text, /记得带拍子和水。/);
  assert.match(text, /dshState: done/);
});

test('write-back can be disabled while import still links the card', async () => {
  const {bridge, board, note, file} = await fixture({writeBack: false});
  await bridge.importNote(note);
  assert.equal(board.tasks.length, 1);
  const text = await readFile(file, 'utf8');
  assert.doesNotMatch(text, /dshCard:/);
});

test('a card removed from the board is reported, not overwritten', async () => {
  const {bridge, board, note, file} = await fixture();
  await bridge.importNote(note);
  board.tasks = [];
  const result = await bridge.reconcile();
  assert.equal(result.written, 0);
  assert.equal(result.skipped.length, 1);
  assert.match(result.skipped[0] ?? '', /is gone/);
  const text = await readFile(file, 'utf8');
  assert.match(text, /dshState: todo/);
});

test('run requests are forwarded to the board action path', async () => {
  const {bridge, board, note} = await fixture();
  const result = await bridge.importNote(note, {run: true});
  assert.equal(result.ran, true);
  assert.equal(board.actions.some(action => action.kind === 'run'), true);
  assert.equal(board.tasks[0]?.status, 'running');
});

test('note-level execution overrides are passed to the card input', async () => {
  const {bridge, board, note} = await fixture({extra: ['dshModel: model-1', 'dshPermission: workspace-write']});
  await bridge.importNote(note);
  const input = board.actions[0]?.input;
  assert.equal(input?.workspaceId, 'ws-1');
  assert.equal(input?.model, 'model-1');
  assert.equal(input?.permission, 'workspace-write');
});

test('a permission above the session default is refused before a card is created', async () => {
  const {bridge, board, note} = await fixture({extra: ['dshPermission: danger-full-access']});
  await assert.rejects(bridge.importNote(note), /高于会话默认/);
  assert.equal(board.tasks.length, 0);
  assert.equal(board.actions.length, 0);
});

test('an unknown permission value is named instead of silently applied', async () => {
  const {bridge, note} = await fixture({extra: ['dshPermission: root']});
  await assert.rejects(bridge.importNote(note), /未知权限/);
});

test('a card inherits the board default when the note pins nothing', async () => {
  const {bridge, board, note} = await fixture({defaultPermission: 'danger-full-access'});
  await bridge.importNote(note);
  assert.equal(board.actions[0]?.input?.permission, undefined);
  assert.equal(board.tasks.length, 1);
});
