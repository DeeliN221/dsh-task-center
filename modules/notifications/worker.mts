import {spawn} from 'node:child_process';
import type {SpawnOptionsWithStdioTuple, StdioNull, StdioPipe} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const script = fileURLToPath(new URL('./dsh_card_notify.py', import.meta.url));
const redact = (value: unknown): string => String(value || '').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').slice(-2000);

/** Row config the managed card notifier needs; the three paths are mandatory because the child reads them. */
export interface NotificationWorkerConfig {
  /** Absolute path of the Python notifier script's receipt/state file. */
  statePath: string;
  /** JSON file describing which task ids route to which push topic. */
  routesFile: string;
  /** Session root the notifier reads delivery receipts from. */
  sessionRoot: string;
  /** Pass interval; clamped to at least one second. */
  pollMs?: number;
  /** Per-pass child timeout; clamped to at least 100 ms. */
  timeoutMs?: number;
  /** `false` disables every pass (the host config may still keep the worker mounted). */
  enabled?: boolean;
  /** Forward `--dry-run` to the child. */
  dryRun?: boolean;
  /** Interpreter binary; defaults to `python3`. */
  pythonBinary?: string;
}

/** Receipt of the last finished pass, published to the panel. */
export interface NotificationWorkerReceipt {
  startedAt: number | null;
  finishedAt: number | null;
  exit: number | null;
  error: string | null;
}

/** What one pass resolves to: a skipped marker or the updated receipt. */
export type NotificationTickResult = ({skipped: true} | {skipped?: false}) & Partial<NotificationWorkerReceipt>;

/** One pending row of the notifier's state file (fields stay opaque: the child owns their meaning). */
interface NotificationPendingRow {
  id?: unknown;
  taskId?: unknown;
  executionId?: unknown;
  topic?: unknown;
  attempts?: number;
  inFlight?: unknown;
  lastError?: unknown;
}

/** The subset of the child's state file this worker reads. */
interface NotificationStateFile {
  seen?: ArrayLike<unknown> | null;
  pending?: unknown;
  delivered?: Record<string, unknown> | null;
  pendingSince?: unknown;
}

/** The panel-facing snapshot of one worker instance. */
export interface NotificationWorkerSnapshot extends NotificationWorkerReceipt {
  enabled: boolean;
  running: boolean;
  dryRun: boolean;
  pollMs: number;
  statePath: string;
  routesFile: string;
  stateError: string | null;
  counts: {seen: number; pending: number; delivered: number; uncertain: number};
  pendingSince: unknown;
  pending: Array<{id: unknown; taskId: unknown; executionId: unknown; topic: unknown;
    attempts: number; uncertain: boolean; lastError: string | null}>;
}

/** The child process surface this worker drives (pipes only, like the production spawn). */
interface SpawnedChild {
  pid?: number;
  stdin: NodeJS.WritableStream;
  stderr: NodeJS.ReadableStream;
  once(event: 'error', listener: (error: Error) => void): unknown;
  once(event: 'close', listener: (code: number | null) => void): unknown;
  kill(signal?: NodeJS.Signals): unknown;
}

/**
 * Child factory seam for tests: the production value is `node:child_process.spawn`
 * with the exact stdio tuple the worker passes (`stdin` pipe, `stdout` ignored, `stderr` pipe).
 */
type SpawnProcess = (command: string, args: string[], options: SpawnOptionsWithStdioTuple<StdioPipe, StdioNull, StdioPipe>) => SpawnedChild;

/** Host surface the worker reads: config plus the board snapshot source and the logger sink. */
export interface NotificationWorkerOptions {
  config: NotificationWorkerConfig;
  getBoard: () => unknown;
  logger?: (message: string) => void;
  spawnProcess?: SpawnProcess;
}

/** One worker per plugin instance; Python's existing flock also fences old cron/reloads. */
export function createNotificationWorker({config, getBoard, logger = () => {}, spawnProcess = spawn}: NotificationWorkerOptions) {
  let closed = false, timer: NodeJS.Timeout | undefined, active: Promise<NotificationTickResult> | undefined,
    child: SpawnedChild | undefined, killTimer: NodeJS.Timeout | undefined, timeoutTimer: NodeJS.Timeout | undefined;
  let last: NotificationWorkerReceipt = {startedAt: null, finishedAt: null, exit: null, error: null};
  const interval = Math.max(1000, Number(config.pollMs) || 3000);
  const timeout = Math.max(100, Number(config.timeoutMs) || 180000);
  function signalChild(signal: NodeJS.Signals) {
    if (!child) return;
    try {
      if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch { try {child.kill(signal);} catch {} }
  }
  function terminate() {
    signalChild('SIGTERM');
    if (!killTimer) killTimer = setTimeout(() => signalChild('SIGKILL'), 1000);
  }
  function tick() {
    if (closed || config.enabled === false) return Promise.resolve<NotificationTickResult>({skipped: true});
    if (active) return active;
    active = (async (): Promise<NotificationTickResult> => {
      last = {...last, startedAt: Date.now(), error: null};
      try {
        const board = await getBoard();
        if (closed) return {skipped: true};
        const payload = JSON.stringify(board);
        return await new Promise<NotificationTickResult>(resolve => {
          let settled = false, stderr = '', timedOut = false;
          const finish = (exit: number | null, error?: string) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeoutTimer); clearTimeout(killTimer); killTimer = undefined;
            child = undefined;
            last = {...last, finishedAt: Date.now(), exit, error: redact(error || (timedOut ? 'notification-worker-timeout' : exit !== 0 ? stderr || 'worker-failed' : '')) || null};
            if (last.error) logger(last.error);
            resolve({...last});
          };
          const args = ['-B', script, '--board-stdin', '--routes', config.routesFile, '--state-file', config.statePath, '--session-root', config.sessionRoot];
          if (config.dryRun === true) args.push('--dry-run');
          child = spawnProcess(config.pythonBinary || 'python3', args, {shell: false, detached: process.platform !== 'win32', stdio: ['pipe', 'ignore', 'pipe']});
          child.stderr.on('data', (data: unknown) => {stderr = (stderr + data).slice(-4000);});
          child.stdin.on('error', () => {});
          child.once('error', error => finish(null, error.message));
          child.once('close', code => finish(code));
          timeoutTimer = setTimeout(() => {timedOut = true; terminate();}, timeout);
          child.stdin.end(payload);
        });
      } catch (error) {
        // `catch` values are `unknown`: the notifier has always surfaced the raw
        // `.message` (including the throw for a non-object rejection), so the
        // access is kept verbatim instead of being reshaped.
        const message = redact((error as {message?: unknown}).message);
        last = {...last, finishedAt: Date.now(), exit: null, error: message};
        logger(message);
        return {...last};
      }
    })().finally(() => {active = undefined;});
    return active;
  }
  async function snapshot(): Promise<NotificationWorkerSnapshot> {
    let state: NotificationStateFile = {}, stateError: string | null = null;
    try {state = JSON.parse(await readFile(config.statePath, 'utf8')) as NotificationStateFile;}
    catch (error) {
      if ((error as {code?: unknown}).code !== 'ENOENT') stateError = redact((error as {message?: unknown}).message);
    }
    const pending = (Array.isArray(state.pending) ? state.pending : []) as NotificationPendingRow[];
    return {enabled: config.enabled !== false, running: !!active, dryRun: config.dryRun === true,
      pollMs: interval, statePath: config.statePath, routesFile: config.routesFile, ...last, stateError,
      counts: {seen: state.seen?.length || 0, pending: pending.length, delivered: Object.keys(state.delivered || {}).length,
        uncertain: pending.filter(row => row.inFlight).length}, pendingSince: state.pendingSince || null,
      pending: pending.map(row => ({id: row.id, taskId: row.taskId, executionId: row.executionId, topic: row.topic,
        attempts: row.attempts || 0, uncertain: !!row.inFlight, lastError: redact(row.lastError) || null}))};
  }
  return {tick, snapshot, start() {
    if (closed || timer || config.enabled === false) return;
    void tick(); timer = setInterval(() => {void tick();}, interval); timer.unref?.();
  }, async close() {
    closed = true; clearInterval(timer); timer = undefined;
    terminate(); await active; clearTimeout(killTimer); clearTimeout(timeoutTimer);
  }};
}
