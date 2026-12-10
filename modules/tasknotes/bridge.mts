/**
 * The bridge between a TaskNotes note and a board card.
 *
 * Import creates the card through the board's own action path
 * (`board.apply('create', …)`, the same entry the GUI and the task tools use),
 * so the card lands in the ledger exactly as if it had been created in the GUI.
 * Write-back only touches the four `dsh*` keys, re-reads the note before every
 * write, and skips (reports) instead of overwriting when the file changed
 * underneath it — the user edits these files in Obsidian while the bridge runs.
 *
 * @module tasknotes/bridge
 */
import {createHash, randomUUID} from 'node:crypto';
import {readFile, rename, unlink, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import type {LinkEntry, Links} from './links.mjs';
import {parseNote, readText, setKeys} from './protocol.mjs';
import type {TaskNote} from './scan.mjs';

/** One execution row, as far as write-back reads it. */
export interface BoardExecutionLike {
  sessionId?: string;
  result?: string;
  startedAt?: number;
  endedAt?: number;
}

/** One board card, as far as the bridge reads it. */
export interface BoardTaskLike {
  id: string;
  title?: string;
  status?: string;
  /** Remote device the card executes on; absent for a Host-local card. */
  device?: string;
  updatedAt?: number;
  executions?: BoardExecutionLike[];
}

/** The board service slice the bridge uses. */
export interface TaskNotesBoardLike {
  snapshot(): unknown;
  subscribe(listener: () => void): (() => void) | void;
  apply(requestId: string, action: unknown, initiator?: string): unknown;
  registerExtension?(extension: unknown): (() => void) | void;
}

/** Bridge construction options. */
export interface BridgeOptions {
  board: TaskNotesBoardLike;
  links: Links;
  /** Absolute vault root. */
  vaultPath: string;
  /** Folders/tag overrides used when re-reading a note. */
  folders?: {tasksFolder?: string; archiveFolder?: string; taskTag?: string};
  /** Write `dsh*` keys back to notes; false keeps the bridge read-only. */
  writeBack: boolean;
  logger?: (message: string) => void;
  now?: () => number;
}

/** One import result. */
export interface ImportResult {
  cardId: string;
  noteKey: string;
  path: string;
  existing: boolean;
  ran: boolean;
}

/** One reconciliation result. */
export interface ReconcileResult {
  written: number;
  unchanged: number;
  skipped: string[];
}

/** The bridge face used by the tools. */
export interface Bridge {
  importNote(note: TaskNote, options?: {run?: boolean}): Promise<ImportResult>;
  statusFor(note: TaskNote): {note: TaskNote; card?: BoardTaskLike};
  linked(): Promise<Array<{key: string; entry: LinkEntry; card?: BoardTaskLike}>>;
  reconcile(): Promise<ReconcileResult>;
  start(): void;
  dispose(): void;
}

const DEBOUNCE_MS = 800;
const WRITE_ATTEMPTS = 3;
const INITIATOR = 'tasknotes-bridge';
const PROMPT_LIMIT = 20000;
const DAY_MS = 24 * 60 * 60 * 1000;

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function asTaskRow(value: unknown): BoardTaskLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || row.id.length === 0) return undefined;
  const task: BoardTaskLike = {id: row.id};
  if (typeof row.title === 'string') task.title = row.title;
  if (typeof row.status === 'string') task.status = row.status;
  if (typeof row.updatedAt === 'number') task.updatedAt = row.updatedAt;
  if (Array.isArray(row.executions)) task.executions = row.executions.filter((row): row is BoardExecutionLike => typeof row === 'object' && row !== null);
  return task;
}

function tasksFromSnapshot(snapshot: unknown): BoardTaskLike[] {
  if (typeof snapshot !== 'object' || snapshot === null) return [];
  const tasks = (snapshot as {tasks?: unknown}).tasks;
  if (!Array.isArray(tasks)) return [];
  return tasks.map(asTaskRow).filter((task): task is BoardTaskLike => task !== undefined);
}

function latestExecution(task: BoardTaskLike): BoardExecutionLike | undefined {
  const rows = task.executions ?? [];
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row !== undefined && (row.sessionId !== undefined || row.endedAt !== undefined || row.startedAt !== undefined)) return row;
  }
  return undefined;
}

/** The five values write-back derives from one card. */
function desiredKeys(task: BoardTaskLike): Record<string, string> {
  const execution = latestExecution(task);
  const stamp = execution?.endedAt ?? execution?.startedAt ?? task.updatedAt;
  const patch: Record<string, string> = {
    dshCard: task.id,
    dshState: task.status ?? 'unknown',
  };
  if (execution?.sessionId !== undefined && execution.sessionId.length > 0) patch.dshSession = execution.sessionId;
  if (task.device !== undefined && task.device.length > 0) patch.dshDevice = task.device;
  if (stamp !== undefined && Number.isFinite(stamp)) patch.dshUpdated = iso(stamp);
  return patch;
}

/** Permission presets, weakest first; the board's gate compares these ranks. */
const PERMISSION_RANK: Record<string, number> = {'': 0, 'read-only': 1, 'workspace-write': 2, 'danger-full-access': 3};

/**
 * The refusal a note without a workspace pin gets.
 *
 * An unpinned card is not neutral: the Host resolves it at launch to the
 * deployment's most recently used workspace (`host-runner` `recentWorkspaceId`),
 * so a scheduled card drifts into whichever project the user touched last —
 * observed 2026-12-08, the 07:30 and 08:00 scheduled cards ran in
 * `deepseek-harness`. Import therefore fails closed, and the text says what to
 * write into the note rather than only what went wrong.
 */
const MISSING_WORKSPACE = '这条笔记没有钉工作区（frontmatter 缺 dshWorkspace，或只有空白），拒绝导入。'
  + '不钉工作区的卡片运行时会被兜底到「最近改动的工作区」，定时卡会漂到别的工作区。'
  + '请在笔记 frontmatter 里加 `dshWorkspace: <工作区id>` 再导入：'
  + '工作区 id 可在任务中心查看，'
  + '或在看板卡片上选一个工作区后照抄。';

/** The board's default permission for a run started without an explicit pin. */
function defaultPermission(snapshot: unknown): string {
  if (typeof snapshot === 'object' && snapshot !== null) {
    const value = (snapshot as {sessionDefaultPermission?: unknown}).sessionDefaultPermission;
    if (typeof value === 'string') return value;
  }
  return '';
}

function noteAbsolute(vaultPath: string, relativePath: string): string {
  return join(vaultPath, relativePath);
}

async function readBody(vaultPath: string, relativePath: string): Promise<string> {
  try {
    const text = await readFile(noteAbsolute(vaultPath, relativePath), 'utf8');
    return parseNote(text).body.trim();
  } catch {
    return '';
  }
}

type WriteOutcome = 'written' | 'unchanged' | 'missing' | 'conflict';

/**
 * Create the bridge.
 *
 * A single instance per plugin row: the debounced subscriber and the write queue
 * are owned here, and all note writes are serialized through one promise chain
 * so two reconciliations can never interleave a read-modify-write.
 * @param options - board, mapping store, vault root and write policy.
 */
export function createBridge(options: BridgeOptions): Bridge {
  const {board, links, vaultPath, writeBack} = options;
  const logger = options.logger ?? (() => {});
  const now = options.now ?? (() => Date.now());
  let disposed = false;
  let unsubscribe: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  const snapshotTasks = (): BoardTaskLike[] => tasksFromSnapshot(board.snapshot());

  const serialize = <T,>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work);
    queue = run.then(() => undefined, () => undefined);
    return run;
  };

  /** Write one card's state into one note; caller holds the serialized queue. */
  const writeNote = async (key: string, entry: LinkEntry, task: BoardTaskLike): Promise<WriteOutcome> => {
    const absolute = noteAbsolute(vaultPath, entry.path);
    const patch = desiredKeys(task);
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      let text: string;
      try {
        text = await readFile(absolute, 'utf8');
      } catch (error) {
        const code = (error as {code?: unknown}).code;
        if (code === 'ENOENT') return 'missing';
        throw error;
      }
      let parsed;
      try {
        parsed = parseNote(text);
      } catch {
        return 'conflict';
      }
      if (!parsed.hasFrontmatter) return 'conflict';
      const current: Record<string, string> = {};
      for (const [name, value] of Object.entries(patch)) current[name] = readText(parsed.data, name).trim();
      if (Object.entries(patch).every(([name, value]) => current[name] === value)) return 'unchanged';
      let next: string;
      try {
        next = setKeys(text, patch).text;
      } catch {
        return 'conflict';
      }
      if (next === text) return 'unchanged';
      const basedOn = sha256(text);
      const temporary = join(dirname(absolute), `.dsh-${process.pid}-${Date.now()}.tmp`);
      await writeFile(temporary, next, 'utf8');
      let latest: string;
      try {
        latest = await readFile(absolute, 'utf8');
      } catch {
        await unlink(temporary).catch(() => {});
        return 'missing';
      }
      if (sha256(latest) !== basedOn) {
        await unlink(temporary).catch(() => {});
        continue; // the user edited the note; re-read and retry once more
      }
      try {
        await rename(temporary, absolute);
      } catch (error) {
        await unlink(temporary).catch(() => {});
        throw error;
      }
      await links.set(key, {...entry, sha256: sha256(next), lastState: task.status, lastWriteAt: iso(now())});
      return 'written';
    }
    return 'conflict';
  };

  const reconcileOnce = async (): Promise<ReconcileResult> => {
    const tasks = new Map(snapshotTasks().map(task => [task.id, task]));
    const result: ReconcileResult = {written: 0, unchanged: 0, skipped: []};
    for (const [key, entry] of links.all()) {
      const task = tasks.get(entry.cardId);
      if (task === undefined) { result.skipped.push(`${key}: card ${entry.cardId} is gone`); continue; }
      if (!writeBack) { result.skipped.push(`${key}: write-back disabled`); continue; }
      try {
        const outcome = await writeNote(key, entry, task);
        if (outcome === 'written') result.written += 1;
        else if (outcome === 'unchanged') result.unchanged += 1;
        else result.skipped.push(`${key}: ${outcome}`);
      } catch (error) {
        result.skipped.push(`${key}: ${String((error as {message?: unknown}).message ?? error)}`);
      }
    }
    return result;
  };

  const schedule = (): void => {
    if (disposed || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      void reconcile().catch(error => logger(`tasknotes: write-back failed: ${String((error as {message?: unknown}).message ?? error)}`));
    }, DEBOUNCE_MS);
    timer.unref?.();
  };

  const importNote = async (note: TaskNote, opts: {run?: boolean} = {}): Promise<ImportResult> => serialize(async () => {
    const existing = links.get(note.key);
    if (existing !== undefined) {
      const card = snapshotTasks().find(task => task.id === existing.cardId);
      if (card !== undefined) {
        if (writeBack) {
          try { await writeNote(note.key, existing, card); } catch (error) { logger(`tasknotes: write-back after re-import failed: ${String((error as {message?: unknown}).message ?? error)}`); }
        }
        return {cardId: card.id, noteKey: note.key, path: note.path, existing: true, ran: false};
      }
    }
    // Fail closed before anything is created or written: an unpinned card is
    // resolved at launch to the most recently used workspace, never to the
    // project the note was written for. A note already linked above keeps its
    // card (idempotency), because that card's pin is not this import's to change.
    // The board publishes no workspace registry on its snapshot, so the id's
    // existence cannot be checked here; the runner refuses an unknown id at
    // launch with `workspace not found`.
    const workspaceId = note.dshWorkspace.trim();
    if (workspaceId.length === 0) throw new Error(MISSING_WORKSPACE);
    const snapshot = board.snapshot();
    const requested = note.dshPermission.trim();
    if (requested.length > 0) {
      if (!(requested in PERMISSION_RANK)) throw new Error(`未知权限：${requested}`);
      const ceiling = defaultPermission(snapshot);
      if (ceiling.length === 0) throw new Error('看板没有公布默认权限，不能接受笔记里的权限覆盖；请用默认权限或在对话里执行');
      if (PERMISSION_RANK[requested]! > (PERMISSION_RANK[ceiling] ?? 0)) {
        throw new Error(`这条笔记要求 ${requested}，高于会话默认 ${ceiling}；高权限卡片需要人工确认，请在对话里让 agent 直接执行`);
      }
    }
    const cardId = randomUUID();
    const requestId = `tasknotes-import-${note.key}-${now()}`;
    const body = await readBody(vaultPath, note.path);
    const prompt = (body.length > 0 ? body : note.title).slice(0, PROMPT_LIMIT);
    const input: Record<string, unknown> = {
      title: note.title,
      description: `notes: ${note.path}\nsha256: ${note.sha256}\n来源：TaskNotes 任务笔记`,
      prompt,
      applyCardDefaults: true,
    };
    input.workspaceId = workspaceId;
    if (note.dshModel.length > 0) input.model = note.dshModel;
    if (requested.length > 0) input.permission = requested;
    const action = {kind: 'create', id: cardId, input};
    await board.apply(requestId, action, INITIATOR);
    const created = snapshotTasks().find(task => task.id === cardId);
    if (created === undefined) throw new Error('the board did not publish the created card');
    const entry: LinkEntry = {cardId, path: note.path, sha256: note.sha256, importedAt: iso(now()), lastState: created.status};
    await links.set(note.key, entry);
    let ran = false;
    if (opts.run === true) {
      await board.apply(`tasknotes-run-${cardId}-${now()}`, {kind: 'run', taskId: cardId}, INITIATOR);
      ran = true;
    }
    if (writeBack) {
      try { await writeNote(note.key, entry, created); } catch (error) { logger(`tasknotes: first write-back failed: ${String((error as {message?: unknown}).message ?? error)}`); }
    }
    schedule();
    return {cardId, noteKey: note.key, path: note.path, existing: false, ran};
  });

  const statusFor = (note: TaskNote): {note: TaskNote; card?: BoardTaskLike} => {
    const entry = links.get(note.key);
    const card = entry === undefined ? undefined : snapshotTasks().find(task => task.id === entry.cardId);
    return card === undefined ? {note} : {note, card};
  };

  const linked = async (): Promise<Array<{key: string; entry: LinkEntry; card?: BoardTaskLike}>> => {
    const tasks = new Map(snapshotTasks().map(task => [task.id, task]));
    return links.all().map(([key, entry]) => {
      const card = tasks.get(entry.cardId);
      return card === undefined ? {key, entry} : {key, entry, card};
    });
  };

  const reconcile = (): Promise<ReconcileResult> => serialize(reconcileOnce);

  return {
    importNote,
    statusFor,
    linked,
    reconcile,
    start: () => {
      if (disposed) return;
      const listener = board.subscribe(schedule);
      unsubscribe = typeof listener === 'function' ? listener : undefined;
    },
    dispose: () => {
      disposed = true;
      if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
      unsubscribe?.();
      unsubscribe = undefined;
    },
  };
}

export {DAY_MS};
