/**
 * Reading the TaskNotes vault: which notes are tasks, which ones the user handed
 * off, and which ones are merely due soon.
 *
 * Nothing here writes: import/write-back live in `bridge.mts`. The scan reads
 * the TaskNotes settings to learn its folders and tag, so a user who moved the
 * tasks folder in TaskNotes keeps a working bridge without editing DSH config.
 *
 * @module tasknotes/scan
 */
import {createHash} from 'node:crypto';
import {readFile, readdir, stat} from 'node:fs/promises';
import {join, relative, sep} from 'node:path';
import {isPathInside, parseNote, readBoolean, readList, readText} from './protocol.mjs';

/** Defaults matching a fresh TaskNotes install. */
export const DEFAULT_TASKS_FOLDER = '90-System/TaskNotes/Tasks';
export const DEFAULT_ARCHIVE_FOLDER = '40-Archive/Tasks';
export const DEFAULT_TASK_TAG = 'task';

/** The folders and tag a vault's TaskNotes plugin uses. */
export interface VaultLayout {
  /** Absolute vault root. */
  vaultPath: string;
  /** Vault-relative tasks folder. */
  tasksFolder: string;
  /** Vault-relative archive folder. */
  archiveFolder: string;
  /** Lower-case task tag. */
  taskTag: string;
}

/** One task note, as the bridge sees it. */
export interface TaskNote {
  /** Frontmatter `id` (UUID), else `path:<relative path>`. */
  key: string;
  /** Vault-relative path, POSIX separators. */
  path: string;
  /** File name without `.md`. */
  title: string;
  /** TaskNotes status (`todo`, `done`, ...). */
  status: string;
  priority: string;
  scheduled: string;
  /** The user's hand-off checkbox. */
  dsh: boolean;
  /** Optional execution overrides read from the note (bridge passes them through). */
  dshWorkspace: string;
  dshModel: string;
  dshPermission: string;
  /** Bridge-written keys. */
  dshCard: string;
  dshState: string;
  dshSession: string;
  dshUpdated: string;
  /** Note bytes read for this snapshot. */
  sha256: string;
  mtimeMs: number;
}

/** Scan inputs. */
export interface ScanOptions {
  vaultPath: string;
  tasksFolder?: string;
  archiveFolder?: string;
  taskTag?: string;
  /** How many days ahead a due candidate may be; default 7. */
  candidateDays?: number;
  /** Clock seam. */
  now?: number;
}

/** Scan outputs. */
export interface ScanResult {
  /** Notes the user handed off (`dsh: true`). */
  tasks: TaskNote[];
  /** Due-soon notes that are not handed off; listed only, never imported. */
  candidates: TaskNote[];
  /** Non-fatal problems (skipped files, settings fallbacks). */
  warnings: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function posixPath(path: string): string {
  return path.split(sep).join('/');
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function decode(buffer: Buffer): string | undefined {
  try {
    return new TextDecoder('utf-8', {fatal: true}).decode(buffer);
  } catch {
    return undefined;
  }
}

/** TaskNote statuses that are finished and therefore never candidates. */
const FINISHED_STATUSES = new Set(['done', 'cancelled', 'canceled', 'archived']);

/** A `scheduled` value as epoch ms, when it names a real date. */
function scheduledTime(raw: string): number | undefined {
  const text = raw.trim();
  if (text.length === 0) return undefined;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(text);
  const value = Date.parse(dateOnly ? `${text}T00:00:00` : text);
  return Number.isNaN(value) ? undefined : value;
}

/**
 * The folders and tag a vault's TaskNotes plugin uses.
 *
 * Explicit overrides win; otherwise the plugin's own `data.json` is read so the
 * bridge follows a folder the user moved in TaskNotes.
 * @param vaultPath - absolute vault root.
 * @param overrides - optional explicit folders/tag.
 */
export async function readVaultLayout(vaultPath: string, overrides: {tasksFolder?: string; archiveFolder?: string; taskTag?: string} = {}): Promise<VaultLayout> {
  let tasksFolder = overrides.tasksFolder ?? '';
  let archiveFolder = overrides.archiveFolder ?? '';
  let taskTag = overrides.taskTag ?? '';
  if (tasksFolder.length === 0 || archiveFolder.length === 0 || taskTag.length === 0) {
    const settingsFile = join(vaultPath, '.obsidian', 'plugins', 'tasknotes', 'data.json');
    try {
      const parsed: unknown = JSON.parse(await readFile(settingsFile, 'utf8'));
      if (typeof parsed === 'object' && parsed !== null) {
        const settings = parsed as Record<string, unknown>;
        tasksFolder = tasksFolder || asText(settings.tasksFolder);
        archiveFolder = archiveFolder || asText(settings.archiveFolder);
        taskTag = taskTag || asText(settings.taskTag);
      }
    } catch { /* the settings file is optional; defaults apply */ }
  }
  return {
    vaultPath,
    tasksFolder: tasksFolder.length > 0 ? posixPath(tasksFolder) : DEFAULT_TASKS_FOLDER,
    archiveFolder: archiveFolder.length > 0 ? posixPath(archiveFolder) : DEFAULT_ARCHIVE_FOLDER,
    taskTag: (taskTag.length > 0 ? taskTag : DEFAULT_TASK_TAG).toLowerCase(),
  };
}

/** Every `.md` below `root`, as vault-relative POSIX paths. */
async function walkMarkdown(root: string, base: string, depth = 0): Promise<string[]> {
  if (depth > 8) return [];
  const found: string[] = [];
  let entries;
  try {
    entries = await readdir(root, {withFileTypes: true});
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      found.push(...await walkMarkdown(full, base, depth + 1));
      continue;
    }
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue;
    found.push(posixPath(relative(base, full)));
  }
  return found;
}

/** Parse one note file into a task row, or explain why it is not one. */
async function readTask(vaultPath: string, relativePath: string, taskTag: string): Promise<{note?: TaskNote; warning?: string}> {
  const absolute = join(vaultPath, relativePath);
  let buffer: Buffer;
  let info;
  try {
    info = await stat(absolute);
    buffer = await readFile(absolute);
  } catch (error) {
    return {warning: `${relativePath}: unreadable (${String((error as {code?: unknown}).code ?? 'error')})`};
  }
  const text = decode(buffer);
  if (text === undefined) return {warning: `${relativePath}: not UTF-8 text`};
  if (buffer.subarray(0, 4096).includes(0)) return {warning: `${relativePath}: looks binary`};
  const parsed = parseNote(text);
  if (!parsed.hasFrontmatter) return {warning: `${relativePath}: no frontmatter`};
  const tags = readList(parsed.data, 'tags').map(tag => tag.toLowerCase());
  if (!tags.includes(taskTag)) return {warning: `${relativePath}: tag "${taskTag}" missing`};
  const id = readText(parsed.data, 'id').trim();
  return {
    note: {
      key: id.length > 0 ? id : `path:${relativePath}`,
      path: relativePath,
      title: relativePath.split('/').pop()?.replace(/\.md$/i, '') ?? relativePath,
      status: readText(parsed.data, 'status').trim() || 'todo',
      priority: readText(parsed.data, 'priority').trim(),
      scheduled: readText(parsed.data, 'scheduled').trim(),
      dsh: readBoolean(parsed.data, 'dsh'),
      dshWorkspace: readText(parsed.data, 'dshWorkspace').trim(),
      dshModel: readText(parsed.data, 'dshModel').trim(),
      dshPermission: readText(parsed.data, 'dshPermission').trim(),
      dshCard: readText(parsed.data, 'dshCard').trim(),
      dshState: readText(parsed.data, 'dshState').trim(),
      dshSession: readText(parsed.data, 'dshSession').trim(),
      dshUpdated: readText(parsed.data, 'dshUpdated').trim(),
      sha256: sha256(buffer),
      mtimeMs: info.mtimeMs,
    },
  };
}

/**
 * Read one note by its vault-relative path.
 *
 * The path must resolve inside the tasks folder: a tool may name a note, but it
 * cannot reach outside the vault or into the archive by path.
 * @param vaultPath - absolute vault root.
 * @param relativePath - vault-relative note path.
 * @param overrides - optional folders/tag overrides.
 */
export async function readNote(vaultPath: string, relativePath: string, overrides: {tasksFolder?: string; archiveFolder?: string; taskTag?: string} = {}): Promise<TaskNote> {
  const layout = await readVaultLayout(vaultPath, overrides);
  const tasksRoot = join(vaultPath, layout.tasksFolder);
  const absolute = join(vaultPath, relativePath);
  if (!absolute.startsWith(tasksRoot.endsWith(sep) ? tasksRoot : tasksRoot + sep)) throw new Error('note outside the tasks folder');
  if (!isPathInside(tasksRoot, absolute)) throw new Error('note resolves outside the tasks folder');
  const result = await readTask(vaultPath, posixPath(relative(vaultPath, absolute)), layout.taskTag);
  if (result.note !== undefined) return result.note;
  throw new Error(result.warning ?? 'not a task note');
}

/**
 * Scan the tasks folder.
 *
 * Handed-off notes (`dsh: true`) come back in `tasks`; unfinished notes due
 * within the window come back in `candidates` for display only. Skips and
 * settings problems are collected as warnings instead of failing the scan.
 * @param options - vault path, folder overrides and candidate window.
 */
export async function scanVault(options: ScanOptions): Promise<ScanResult> {
  const layout = await readVaultLayout(options.vaultPath, options);
  const tasksRoot = join(options.vaultPath, layout.tasksFolder);
  const warnings: string[] = [];
  let info;
  try {
    info = await stat(tasksRoot);
  } catch {
    throw new Error(`tasks folder not found: ${layout.tasksFolder}`);
  }
  if (!info.isDirectory()) throw new Error(`tasks folder is not a directory: ${layout.tasksFolder}`);
  const files = await walkMarkdown(tasksRoot, options.vaultPath);
  const tasks: TaskNote[] = [];
  const candidates: TaskNote[] = [];
  const now = options.now ?? Date.now();
  const horizon = now + (options.candidateDays ?? 7) * DAY_MS;
  const windowStart = now - DAY_MS;
  for (const file of files) {
    const result = await readTask(options.vaultPath, file, layout.taskTag);
    if (result.warning !== undefined) { warnings.push(result.warning); continue; }
    const note = result.note;
    if (note === undefined) continue;
    if (note.dsh) { tasks.push(note); continue; }
    if (FINISHED_STATUSES.has(note.status.toLowerCase())) continue;
    const due = scheduledTime(note.scheduled);
    if (due === undefined || due < windowStart || due > horizon) continue;
    candidates.push(note);
  }
  const order = (a: TaskNote, b: TaskNote): number => `${a.scheduled}\u0000${a.title}`.localeCompare(`${b.scheduled}\u0000${b.title}`, 'en');
  tasks.sort(order);
  candidates.sort(order);
  return {tasks, candidates, warnings};
}
