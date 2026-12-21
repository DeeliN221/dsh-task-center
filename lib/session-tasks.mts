/**
 * Read-only task list for one Conversation, shown as a static section of the
 * Session panel.
 *
 * Only task cards dispatched to a repository workspace by this Conversation
 * belong here: `sourceSessionId === sessionId`. Research, organizing and
 * consulting work stays in the Conversation as subagents and is shown by the
 * existing subagents section, not in this list. Archived and hidden cards are
 * left out; parent/child links among the listed cards are kept.
 *
 * Each row carries only what the compact panel draws: id, title, status, the
 * latest execution Session to open, and an optional parent link with its nest
 * depth. Prompts, descriptions, execution summaries, errors and timestamps
 * never enter this projection.
 *
 * @module dsh-task-center/session-tasks
 */
import {scanSensitive} from '../modules/supervisor/token-guard.mjs';

/** Host route serving this projection; read-only and behind the shared guard. */
export const SESSION_TASKS_PATH = '/plugins/dsh-task-center/session-tasks';

/** Session identities the route accepts: one opaque `session-…` token, bounded. */
export const SESSION_ID_PATTERN = /^session-[A-Za-z0-9-]{1,190}$/;

/** Field bounds: enough to recognize a card, never a transcript. */
export const SESSION_TASK_LIMITS = {
  title: 120,
  session: 200,
  id: 200,
} as const;

/** Display status: the board's status, with a cancelled run surfaced as 已取消. */
export type SessionTaskStatus = 'running' | 'failed' | 'todo' | 'backlog' | 'done' | 'cancelled';

/** One task row as the Session panel section renders it. */
export interface SessionTaskRow {
  id: string;
  title: string;
  status: SessionTaskStatus;
  /** Latest execution Session; absent when no execution has a Session. */
  sessionId?: string;
  /** Parent card in this list, when the parent is listed too. */
  parentId?: string;
  depth: number;
}

/** The document the session-tasks route returns. */
export interface SessionTaskList {
  ok: true;
  sessionId: string;
  tasks: SessionTaskRow[];
}

/** Options: env is the test seam for credential redaction. */
export interface SessionTasksOptions {
  env?: Record<string, string | undefined>;
}

/** Loose input row shapes: the board owns its schema, this module narrows it. */
interface RawExecution {
  sessionId?: unknown;
  endedAt?: unknown;
  result?: unknown;
}

interface RawTask {
  id?: unknown;
  title?: unknown;
  status?: unknown;
  sourceSessionId?: unknown;
  parentId?: unknown;
  archivedAt?: unknown;
  hidden?: unknown;
  updatedAt?: unknown;
  executions?: unknown;
}

const BOARD_STATUSES: readonly SessionTaskStatus[] = ['running', 'failed', 'todo', 'backlog', 'done'];

const rawString = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed.slice(0, max);
};

/**
 * Bounded, redacted, single-line title. Loaded secrets and bearer-shaped tokens
 * are masked by the shared scanner; control characters collapse to spaces. The
 * raw value is capped before scanning so a pathological field cannot stall the
 * read.
 */
function safeText(value: unknown, max: number, env?: Record<string, string | undefined>): string | undefined {
  if (typeof value !== 'string') return undefined;
  const bounded = value.length > max * 8 ? value.slice(0, max * 8) : value;
  let text: string;
  try {
    text = scanSensitive(bounded, env === undefined ? {} : {env}).redacted;
  } catch {
    text = bounded;
  }
  text = text
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text === '') return undefined;
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…` : text;
}

function normalizeStatus(value: unknown): SessionTaskStatus {
  return typeof value === 'string' && (BOARD_STATUSES as readonly string[]).includes(value)
    ? value as SessionTaskStatus
    : 'todo';
}

/** The last execution's outcome marker and the latest execution Session to open. */
function executionInfo(executions: unknown,): {sessionId?: string; result?: string} {
  if (!Array.isArray(executions) || executions.length === 0) return {};
  const rows = executions.filter((row): row is RawExecution => row !== null && typeof row === 'object');
  if (rows.length === 0) return {};
  const last = rows[rows.length - 1] as RawExecution;
  const rawResult = rawString(last.result, 32);
  const result = rawResult ?? (last.endedAt === undefined ? 'running' : undefined);
  // The latest execution ever backed by a Session: an external outcome has no
  // session of its own, so the last real one stays reachable.
  let sessionId: string | undefined;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const candidate = rawString(rows[index]?.sessionId, SESSION_TASK_LIMITS.session);
    if (candidate !== undefined) { sessionId = candidate; break; }
  }
  return {
    ...(sessionId === undefined ? {} : {sessionId}),
    ...(result === undefined ? {} : {result}),
  };
}

const statusRank = (status: SessionTaskStatus): number => {
  if (status === 'running') return 0;
  if (status === 'failed') return 1;
  if (status === 'done') return 3;
  return 2;
};

/**
 * Order one tree forest: active work surfaces first, a parent follows the most
 * urgent card in its own subtree, and same-subtree siblings put the freshest
 * update first. Returns rows in display order with their nest depth.
 */
function orderTree(rows: SessionTaskRow[], updated: Map<string, number>): SessionTaskRow[] {
  const byId = new Map(rows.map(row => [row.id, row]));
  const children = new Map<string, SessionTaskRow[]>();
  const roots: SessionTaskRow[] = [];
  for (const row of rows) {
    const parent = row.parentId === undefined ? undefined : byId.get(row.parentId);
    if (parent !== undefined && parent.id !== row.id) {
      const list = children.get(parent.id);
      if (list === undefined) children.set(parent.id, [row]);
      else list.push(row);
    } else {
      roots.push(row);
    }
  }
  const rank = new Map<string, number>();
  const fresh = new Map<string, number>();
  const measure = (row: SessionTaskRow, visiting = new Set<string>()): void => {
    if (rank.has(row.id)) return;
    if (visiting.has(row.id)) { rank.set(row.id, statusRank(row.status)); fresh.set(row.id, updated.get(row.id) ?? 0); return; }
    visiting.add(row.id);
    let best = statusRank(row.status);
    let latest = updated.get(row.id) ?? 0;
    for (const kid of children.get(row.id) ?? []) {
      measure(kid, visiting);
      best = Math.min(best, rank.get(kid.id) ?? best);
      latest = Math.max(latest, fresh.get(kid.id) ?? latest);
    }
    visiting.delete(row.id);
    rank.set(row.id, best);
    fresh.set(row.id, latest);
  };
  const compare = (left: SessionTaskRow, right: SessionTaskRow): number =>
    ((rank.get(left.id) ?? statusRank(left.status)) - (rank.get(right.id) ?? statusRank(right.status)))
    || ((fresh.get(right.id) ?? updated.get(right.id) ?? 0) - (fresh.get(left.id) ?? updated.get(left.id) ?? 0))
    || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
  const out: SessionTaskRow[] = [];
  const seen = new Set<string>();
  const visit = (row: SessionTaskRow, depth: number): void => {
    if (seen.has(row.id)) return;
    seen.add(row.id);
    out.push({...row, depth});
    const kids = [...(children.get(row.id) ?? [])].sort(compare);
    for (const kid of kids) visit(kid, Math.min(depth + 1, 16));
  };
  for (const row of roots) measure(row);
  for (const row of roots.sort(compare)) visit(row, 0);
  // A malformed parent cycle has no root: still show every card once.
  const rest = rows.filter(row => !seen.has(row.id)).sort((left, right) => {
    measure(left); measure(right);
    return compare(left, right);
  });
  for (const row of rest) visit(row, 0);
  return out;
}

/**
 * Project one board snapshot into the compact task list for one Conversation.
 *
 * A card is listed only when its `sourceSessionId` is this Session, it is not
 * archived or hidden, and — when its parent is absent from the list — it
 * becomes a root row. `parentId` is kept only when the parent is listed too.
 * @param snapshot - the board's published snapshot (`{tasks}`).
 * @param sessionId - the Conversation whose dispatched task cards are requested.
 * @param options - env test seam for credential redaction.
 * @returns the ordered rows.
 */
export function buildSessionTasks(
  snapshot: unknown, sessionId: string, options: SessionTasksOptions = {},
): SessionTaskList {
  const env = options.env;
  const source = snapshot !== null && typeof snapshot === 'object' ? snapshot as {tasks?: unknown;} : {};
  const rawTasks = Array.isArray(source.tasks) ? source.tasks : [];

  const entries = new Map<string, {
    id: string;
    title: string;
    status: SessionTaskStatus;
    parentId?: string;
    sessionId?: string;
    rankAt?: number;
  }>();
  for (const entry of rawTasks) {
    if (entry === null || typeof entry !== 'object') continue;
    const raw = entry as RawTask;
    const id = rawString(raw.id, SESSION_TASK_LIMITS.id);
    if (id === undefined || entries.has(id)) continue;
    if (raw.hidden === true) continue;
    if (raw.archivedAt !== undefined && raw.archivedAt !== null) continue;
    if (rawString(raw.sourceSessionId, SESSION_TASK_LIMITS.session) !== sessionId) continue;
    const info = executionInfo(raw.executions);
    const rawStatus = normalizeStatus(raw.status);
    // The board returns a cancelled run to 待办; the row surfaces the cancel.
    const status: SessionTaskStatus = rawStatus === 'todo' && info.result === 'cancelled' ? 'cancelled' : rawStatus;
    const parentId = rawString(raw.parentId, SESSION_TASK_LIMITS.id);
    const updatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0;
    entries.set(id, {
      id,
      title: safeText(raw.title, SESSION_TASK_LIMITS.title, env) ?? '未命名任务',
      status,
      ...(parentId === undefined ? {} : {parentId}),
      ...(info.sessionId === undefined ? {} : {sessionId: info.sessionId}),
      rankAt: updatedAt,
    });
  }

  // A parent link is part of the row only when that parent is listed too.
  const rows: SessionTaskRow[] = [];
  const updated = new Map<string, number>();
  for (const entry of entries.values()) {
    const parentListed = entry.parentId !== undefined && entries.has(entry.parentId);
    rows.push({
      id: entry.id,
      title: entry.title,
      status: entry.status,
      depth: 0,
      ...(entry.sessionId === undefined ? {} : {sessionId: entry.sessionId}),
      ...(parentListed ? {parentId: entry.parentId} : {}),
    });
    updated.set(entry.id, entry.rankAt ?? 0);
  }
  return {ok: true, sessionId, tasks: orderTree(rows, updated)};
}
