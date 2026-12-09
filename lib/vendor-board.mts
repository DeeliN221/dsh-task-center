/**
 * Adapter between `dsh-task-center` and the vendored task-board host.
 *
 * The board's host half (`vendor/task-board`) is mounted from this plugin's own
 * `apply`, so `dsh-task-center` provides the single `taskBoard` service the
 * supervisor and the notification worker read. The vendored code is used
 * verbatim: this module only resolves the deployment home, keeps the mount
 * single-instance, and reuses a board that another row already published
 * (the rollback situation, where `@linxin666/dsh-client-ui-task-board` is still
 * installed next to this plugin).
 */

import {join} from 'node:path';
import {homedir} from 'node:os';
import {apply as boardApply, Config as BoardConfig} from '../vendor/task-board/lib/index.js';

/** Platform default: the same `~/.dsh` layout DSH itself uses when `DSH_HOME` is unset. */
export const DEFAULT_DSH_HOME = join(homedir(), '.dsh');

/**
 * The board's own config fields. Reused verbatim so the loader validates — and
 * the settings card edits — exactly the same schema the standalone board row
 * used to carry.
 */
export const boardFields = BoardConfig.dict;

/** The board fields this adapter forwards; the row keeps the rest of its own config. */
export type BoardMountConfig = Record<string, unknown>;

/** A service that can be removed again: the disposer every mount returns. */
export type MountDisposer = () => void;

/**
 * The published board service, by the contract the supervisor, the notification
 * worker and this adapter's routes read. Duck-typed on purpose: the board stays
 * a separate package and its version is the vendored one.
 */
export interface BoardService {
  snapshot(): unknown;
  subscribe(listener: () => void): MountDisposer | void;
  registerExtension(extension: unknown): MountDisposer | void;
}

/**
 * The cordis context face this adapter reads. The vendored host types its own
 * context as a live cordis `Context`; only these members are relied on here, so
 * the applier is cast at the one call site that needs the richer type.
 */
export interface BoardHostContext {
  taskBoard?: unknown;
  get?(name: string): unknown;
  logger?(name: string): {warn?(message: string): void};
  effect?(callback: () => () => void): unknown;
}

/**
 * Resolve the DSH home directory.
 *
 * `DSH_HOME` wins, the production default follows, and an explicit patch
 * config value (`dshHome`) wins over both so a site can relocate every
 * derived path.
 * @param env - process environment (test seam).
 * @param override - the plugin config's `dshHome`.
 * @returns the absolute DSH home path.
 */
export function resolveDshHome(env: NodeJS.ProcessEnv = process.env, override?: unknown): string {
  if (typeof override === 'string' && override.trim() !== '') return override.trim();
  const raw = env?.DSH_HOME;
  return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : DEFAULT_DSH_HOME;
}

/** The board's ledger directory: `<DSH_HOME>/task-board`, as the vendored host opens it. */
export function resolveBoardDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(resolveDshHome(env), 'task-board');
}

/**
 * Whether a value is the board's published service, by the contract the
 * supervisor and the notification worker use. Services are duck-typed because
 * the board stays a separate package (and its version is the vendored one).
 * @param value - candidate service.
 * @returns true for a live `taskBoard` service.
 */
export function isBoardService(value: unknown): value is BoardService {
  return value !== null && typeof value === 'object'
    && typeof (value as BoardService).registerExtension === 'function'
    && typeof (value as BoardService).snapshot === 'function'
    && typeof (value as BoardService).subscribe === 'function';
}

/** Read the board service already mounted in this context, if any. */
function currentBoard(ctx: BoardHostContext | undefined): BoardService | undefined {
  try {
    const published = ctx?.taskBoard;
    if (isBoardService(published)) return published;
  } catch { /* an unmounted cordis service throws on property access */ }
  try {
    const viaGet = ctx?.get?.('taskBoard');
    if (isBoardService(viaGet)) return viaGet;
  } catch { /* providers that do not serve this name */ }
  return undefined;
}

/** The message of an unknown thrown value, as the log lines say it. */
function errorMessage(error: unknown): string {
  return String((error as {message?: unknown} | null | undefined)?.message ?? error);
}

function warn(ctx: BoardHostContext | undefined, message: string): void {
  try {
    const logger = ctx?.logger?.('dsh-task-center');
    if (typeof logger?.warn === 'function') return logger.warn(message);
  } catch { /* logging must never break the mount */ }
  try { console.warn(`[dsh-task-center] ${message}`); } catch { /* ignore */ }
}

/**
 * Mount the board's host half on this plugin's context.
 *
 * The vendored apply carries its own single-instance guard keyed by its own
 * package name, so a second consumer of the same process cannot double-mount
 * the host regardless of which row mounts it. This adapter adds nothing on top
 * of that; it only (a) reuses an already published service instead of racing
 * the guard, and (b) notes a home directory the board does not follow.
 *
 * The board resolves its data directory from `process.env.DSH_HOME` at mount
 * time and has no config field for it, so a `dshHome` patch override moves the
 * supervisor/cron/notification paths but NOT the ledger: the ledger keeps
 * following `DSH_HOME` (falling back to this package's default home).
 * @param ctx - the plugin context.
 * @param config - the plugin's config (board fields are read from the top level).
 * @param resolveScheduledPrompt - optional provider of up-to-date instructions for a timer-triggered card.
 * @returns the published service, or undefined when the mount was refused.
 */
export function mountBoardHost(
  ctx: BoardHostContext, config: BoardMountConfig = {}, resolveScheduledPrompt?: (taskId: string) => Promise<string | undefined>,
): BoardService | undefined {
  const existing = currentBoard(ctx);
  if (existing !== undefined) return existing;
  if (!String(process.env.DSH_HOME ?? '').trim()) {
    warn(ctx, 'DSH_HOME is unset; the task board keeps its ledger in the platform home (~/.dsh/task-board) while this plugin derives its own paths from the default deployment home');
  }
  // The vendored entry types its context and config as its own resolved
  // shapes; this adapter forwards the same live objects it received.
  boardApply(ctx as unknown as Parameters<typeof boardApply>[0], config as unknown as Parameters<typeof boardApply>[1], resolveScheduledPrompt);
  return currentBoard(ctx);
}

// The unified plugin is one row, but the loader creates a reloading row before
// it tears the previous one down (settings write, plugin-manager enable/install,
// HMR). The Host web server throws on a duplicate route path, so a second live
// copy of this apply would fail the boot instead of being harmless. The guard
// below is this plugin's own single-instance registry — the vendored board keeps
// its own, untouched — and it replays a refused mount once the holder releases
// the name, so a reload never loses the plugin.
const MOUNTED = Symbol.for('dsh-task-center.mounted');
const WAITERS = Symbol.for('dsh-task-center.mounted.waiters');
const INSTANCE = 'dsh-task-center';

/** A mount that waits for the live instance to dispose, then runs. */
interface PendingMount {
  run(): unknown;
}

function mountedInstances(): Set<string> {
  const registry = globalThis as unknown as Record<symbol, unknown>;
  const existing = registry[MOUNTED];
  if (existing instanceof Set) return existing as Set<string>;
  const created = new Set<string>();
  registry[MOUNTED] = created;
  return created;
}

function instanceWaiters(): Map<string, PendingMount[]> {
  const registry = globalThis as unknown as Record<symbol, unknown>;
  const existing = registry[WAITERS];
  if (existing instanceof Map) return existing as Map<string, PendingMount[]>;
  const created = new Map<string, PendingMount[]>();
  registry[WAITERS] = created;
  return created;
}

/**
 * Run `start` at most once per process.
 *
 * Mirrors the vendored board's guard so both halves of a reload behave the
 * same: a refused mount waits for the live one to dispose and is replayed then,
 * unless its own fiber disposes first.
 * @param ctx - the plugin context owning the mount lifetime.
 * @param start - the plugin's activation.
 * @returns whatever `start` resolves to, or undefined when the mount is queued.
 */
export function singleInstance<T>(ctx: BoardHostContext | undefined, start: () => T): T | undefined {
  const mounted = mountedInstances();
  if (mounted.has(INSTANCE)) {
    const waiters = instanceWaiters();
    const queue = waiters.get(INSTANCE) ?? [];
    let alive = true;
    const pending: PendingMount = {run: () => { if (alive) return start(); return undefined; }};
    ctx?.effect?.(() => () => {
      alive = false;
      const index = queue.indexOf(pending);
      if (index >= 0) queue.splice(index, 1);
    });
    queue.push(pending);
    waiters.set(INSTANCE, queue);
    return undefined;
  }
  mounted.add(INSTANCE);
  ctx?.effect?.(() => () => {
    mounted.delete(INSTANCE);
    const waiters = instanceWaiters();
    const queue = waiters.get(INSTANCE);
    if (queue === undefined) return;
    waiters.delete(INSTANCE);
    for (const waiter of queue.splice(0)) queueMicrotask(() => {
      Promise.resolve(waiter.run()).catch(error => {
        warn(ctx, `queued mount failed: ${errorMessage(error)}`);
      });
    });
  });
  return start();
}
