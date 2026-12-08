/**
 * The agent-facing tools of the TaskNotes bridge.
 *
 * All three are read-mostly: `tasknotes_scan` never writes, `tasknotes_status`
 * never writes, and `tasknotes_import` writes exactly one thing outside the
 * board — the note's `dshCard` key (plus the state keys the bridge owns).
 *
 * @module tasknotes/tools
 */
import type {Bridge} from './bridge.mjs';
import type {TaskNote} from './scan.mjs';
import {readNote, scanVault} from './scan.mjs';

/** One tool definition, ready for `defineTool`. */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute(args: Record<string, unknown>): Promise<unknown>;
}

/** What the tools are built from. */
export interface ToolsOptions {
  bridge: Bridge;
  vaultPath: string;
  folders: {tasksFolder?: string; archiveFolder?: string; taskTag?: string};
  candidateDays: number;
}

function textArg(args: Record<string, unknown>, name: string): string {
  const value = args[name];
  return typeof value === 'string' ? value.trim() : '';
}

function boolArg(args: Record<string, unknown>, name: string): boolean {
  return args[name] === true;
}

/** One note as the model sees it; keeps rows small and stable. */
function project(note: TaskNote, entry: {cardId: string} | undefined, cardStatus: string | undefined): Record<string, unknown> {
  const row: Record<string, unknown> = {
    key: note.key,
    title: note.title,
    path: note.path,
    status: note.status,
    scheduled: note.scheduled,
    dsh: note.dsh,
  };
  if (entry !== undefined) row.cardId = entry.cardId;
  if (cardStatus !== undefined) row.cardState = cardStatus;
  return row;
}

/**
 * Build the three bridge tools.
 * @param options - bridge, mapping store, vault root and scan settings.
 */
export function createTaskNotesTools(options: ToolsOptions): ToolSpec[] {
  const {bridge, vaultPath, folders, candidateDays} = options;

  const findNote = async (args: Record<string, unknown>): Promise<TaskNote> => {
    const path = textArg(args, 'path');
    if (path.length > 0) return readNote(vaultPath, path, folders);
    const key = textArg(args, 'key');
    if (key.length === 0) throw new Error('id 或 path 必须提供一个');
    const scan = await scanVault({vaultPath, ...folders, candidateDays});
    const fromTasks = scan.tasks.find(note => note.key === key);
    if (fromTasks !== undefined) return fromTasks;
    const candidate = scan.candidates.find(note => note.key === key);
    if (candidate !== undefined) throw new Error('这条笔记还没有勾选「交给 DSH」；先在任务弹窗勾选，或直接传 path 明确点名');
    throw new Error(`找不到笔记：${key}`);
  };

  return [
    {
      name: 'tasknotes_scan',
      description: '只读扫描 TaskNotes 库：列出已勾选「交给 DSH」的任务，以及今日窗口内到期但未勾选的候选（只列不导入）。不会修改任何文件。',
      parameters: {includeCandidates: {type: 'boolean', description: '是否同时列出到期候选；默认 true'}},
      async execute(args) {
        const scan = await scanVault({vaultPath, ...folders, candidateDays});
        const linked = new Map((await bridge.linked()).map(row => [row.key, row]));
        const rows = scan.tasks.map(note => {
          const row = linked.get(note.key);
          return project(note, row?.entry, row?.card?.status);
        });
        const includeCandidates = args.includeCandidates !== false;
        const candidates = includeCandidates
          ? scan.candidates.map(note => project(note, linked.get(note.key)?.entry, undefined))
          : [];
        return {tasks: rows, candidates, warnings: scan.warnings.slice(0, 20)};
      },
    },
    {
      name: 'tasknotes_import',
      description: '把一条 TaskNotes 任务建成看板卡片（幂等：已链接的笔记返回原卡片）。传 key 时该笔记必须已勾选「交给 DSH」；传 path 表示明确点名。笔记必须写 dshWorkspace（工作区 id），没写或只有空白时拒绝导入、不建卡。可选 run=true 立即执行。',
      parameters: {
        key: {type: 'string', description: '笔记 frontmatter 的 id（UUID），来自 tasknotes_scan'},
        path: {type: 'string', description: '库内相对路径，例如 90-System/TaskNotes/Tasks/260101示例任务.md'},
        run: {type: 'boolean', description: '建成卡片后立即执行；默认 false'},
      },
      async execute(args) {
        const note = await findNote(args);
        const result = await bridge.importNote(note, {run: boolArg(args, 'run')});
        return {cardId: result.cardId, noteKey: result.noteKey, path: result.path, existing: result.existing, ran: result.ran};
      },
    },
    {
      name: 'tasknotes_status',
      description: '只读投影：一条笔记对应的看板卡片状态与执行会话；不传参数时列出全部已链接的笔记。不修改任何文件。',
      parameters: {
        key: {type: 'string', description: '笔记 id；与 path 二选一'},
        path: {type: 'string', description: '库内相对路径；与 key 二选一'},
      },
      async execute(args) {
        const key = textArg(args, 'key');
        const path = textArg(args, 'path');
        if (key.length === 0 && path.length === 0) {
          const rows = await bridge.linked();
          return {linked: rows.map(row => ({key: row.key, path: row.entry.path, cardId: row.entry.cardId,
            cardState: row.card?.status, lastState: row.entry.lastState, lastWriteAt: row.entry.lastWriteAt}))};
        }
        const note = await findNote(args);
        const status = bridge.statusFor(note);
        const row: Record<string, unknown> = {key: note.key, title: note.title, path: note.path, status: note.status,
          scheduled: note.scheduled, dsh: note.dsh, dshCard: note.dshCard, dshState: note.dshState,
          dshSession: note.dshSession, dshUpdated: note.dshUpdated};
        if (status.card !== undefined) {
          row.card = {id: status.card.id, title: status.card.title, status: status.card.status,
            lastExecution: status.card.executions?.at(-1) ?? null};
        }
        return row;
      },
    },
  ];
}
