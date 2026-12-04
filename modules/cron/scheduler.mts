// dsh-cron — pure-Node scheduler for `$DSH_HOME/cron/jobs.json`.
//
// One tick every 20 s (configurable) reads the jobs file, matches each enabled
// job against the wall clock of its own IANA zone, and spawns the command with
// no shell, no overlap and no catch-up. Everything it knows lives on disk:
//
//   <dir>/jobs.json          operator-owned job list (read-only for the tick)
//   <dir>/state.json         lastFired / nextRunAt / lastRun per job (atomic write)
//   <dir>/runs.jsonl         one summary line per finished run
//   <dir>/runs/<id>-<ts>.log one full stdout/stderr capture per run
//   <dir>/locks/<id>.lock    O_EXCL run lock shared with the `--once` CLI
//
// The module is deliberately importable both from the host plugin (index.js)
// and from the command line:
//
//   node lib/scheduler.mjs --list
//   node lib/scheduler.mjs --once --job <id>
//   node lib/scheduler.mjs --list --dir /tmp/cron-test --now 2026-11-10T17:49:31+08:00

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  cronMatches,
  formatInZone,
  localParts,
  minuteKey,
  nextRunForSchedule,
  resolveSchedule,
  systemTimeZone,
  validateTimeZone,
} from './cron.mjs';
import type { CronScheduleDescriptor, ResolvedSchedule } from './cron.mjs';
import type { ChildProcessByStdio } from 'node:child_process';
import type { Stats } from 'node:fs';
import type { Readable } from 'node:stream';

export const DEFAULT_POLL_MS = 20_000;
const STATE_VERSION = 1;
const LOCK_STALE_MS = 60 * 60 * 1000;
const STDOUT_TAIL_CHARS = 4_000;
const LOG_CAP_CHARS = 1024 * 1024;
const RUNS_ROTATE_BYTES = 8 * 1024 * 1024;
const RUNS_TAIL_BYTES = 512 * 1024;
const RUNS_PAGE = 30;

/** Logger sink the service calls with free-form parts (host logger or test sponge). */
export type CronLogger = (...parts: unknown[]) => void;

/** One normalized job, derived from a jobs.json row on every load. */
export interface NormalizedJob {
  id: string;
  title: string;
  enabled: boolean;
  command: string[];
  cwd: string | undefined;
  env: Record<string, string>;
  timeoutSeconds: number;
  maxRuns: number | null;
  catchUp: boolean;
  notify: unknown;
  sourceId: unknown;
  sourceProfile: unknown;
  schedule: ResolvedSchedule | null;
  scheduleKey: string | null;
  error: string | null;
  /** Display form of the schedule (expression, HH:MM or the raw one-shot value). */
  cron: string;
  /** Zone the schedule is interpreted in, also the display zone of the job. */
  timeZone: string;
}

/** Last run receipt persisted in state.json. */
export interface LastRunRecord {
  at: number;
  finishedAt: number;
  exit: number | null;
  durationMs: number;
  triggeredBy: string;
  timedOut?: boolean;
  error?: string;
}

/** Persisted per-job state (state.json); every field is written on demand. */
export interface JobStateEntry {
  lastFiredAt?: number;
  nextRunAt?: number | null;
  lastMinuteKey?: string;
  lastRun?: LastRunRecord | null;
  runCount?: number;
  lastEnabled?: boolean;
  lastMode?: 'cron' | 'at' | null;
  endedAt?: number | null;
  endedReason?: string | null;
  scheduleKey?: string | null;
}

/** One runs.jsonl line. */
export interface RunRecord {
  id: string;
  jobId: string;
  startedAt: number;
  finishedAt: number;
  exit: number | null;
  signal: string | null;
  timedOut: boolean;
  durationMs: number;
  triggeredBy: string;
  command: string[];
  spawnError?: string;
  stdoutTail: string;
  stderrTail: string;
  logPath: string | null;
}

/** Result of one child process: how it ended plus the captured tails. */
interface SpawnResult {
  exit: number | null;
  signal: string | null;
  timedOut: boolean;
  spawned: boolean;
  stdout: string;
  stderr: string;
  spawnError?: string;
}

/** Receipt of one execute()/runOnce() call. */
export interface JobExecutionReceipt {
  /** `true` only when a child was actually launched. */
  started?: boolean;
  ok?: boolean;
  reason?: string;
  error?: string;
  record?: RunRecord;
}

/** Uniform result of the HTTP-facing mutations. */
export interface ServiceResult {
  ok: boolean;
  error?: string;
  enabled?: boolean;
  started?: boolean;
  running?: boolean;
  job?: unknown;
  jobId?: unknown;
  nextRunAt?: number | null;
}

/** Job view published by snapshot(). */
export interface CronJobView {
  id: string;
  title: string;
  cron: string;
  timeZone: string;
  enabled: boolean;
  configuredEnabled: boolean;
  managedBy: 'dsh-task-center' | null;
  running: boolean;
  command: string[];
  cwd: string;
  env: Record<string, string>;
  timeoutSeconds: number;
  mode: 'cron' | 'once';
  at: number | null;
  nextRunAt: number | null;
  lastRun: LastRunRecord | null;
  lastFiredAt: number | null;
  runCount: number;
  maxRuns: number | null;
  exhausted: boolean;
  endedAt: number | null;
  endedReason: string | null;
  error: string | null;
  sourceId: unknown;
  sourceProfile: unknown;
}

/** Payload of GET /plugins/dsh-cron/state. */
export interface CronSnapshot {
  jobs: CronJobView[];
  runs: RunRecord[];
  generatedAt: string;
  warnings: string[];
}

/** One row of the CLI `--list` table. */
export interface NextRunRow {
  id: string;
  title: string;
  enabled: boolean;
  expression: string;
  timeZone: string;
  error: string | null;
  nextRunAt: number | null;
  lastRun: LastRunRecord | null;
  runCount: number;
  maxRuns: number | null;
  exhausted: boolean;
  endedReason: string | null;
}

/** Where the scheduler keeps its files (the daemon block may relocate three of them). */
export interface CronPaths {
  dir: string;
  jobs: string;
  state: string;
  runs: string;
  runsDir: string;
  locksDir: string;
}

/** Options of one scheduler instance. */
export interface CronServiceOptions {
  dir?: string;
  pollMs?: number | null;
  logger?: CronLogger | null;
  timeZone?: string;
  managedNotifications?: boolean;
}

/** The service the host plugin and the CLI share. */
export interface CronService {
  validate(candidate: unknown): ServiceResult;
  create(job: unknown): ServiceResult;
  update(id: string, patch: unknown): ServiceResult;
  delete(id: string): ServiceResult;
  dir: string;
  paths: CronPaths;
  getDaemon(): Record<string, unknown> | null;
  getPollMs(): number;
  getDefaultTimeZone(): string;
  init(): void;
  start(): void;
  close(): Promise<void>;
  tick(now?: number): void;
  snapshot(now?: number): CronSnapshot;
  setEnabled(id: string, enabled: boolean): ServiceResult;
  trigger(id: string): ServiceResult;
  runOnce(id: string): Promise<JobExecutionReceipt>;
  listNextRuns(afterMs?: number): NextRunRow[];
  readRuns(limit?: number): RunRecord[];
  getJobCount(): number;
}

/** Options of one execute() call. */
interface ExecuteOptions {
  reason?: string;
  scheduledMinute?: string;
}

/** A held run lock. */
interface LockHandle {
  path: string;
}

/** Where the scheduler keeps its files when no `--dir` / `DSH_CRON_DIR` is set. */
export function defaultCronDir(): string {
  if (process.env.DSH_CRON_DIR) return process.env.DSH_CRON_DIR;
  const home = process.env.DSH_HOME || path.join(homedir(), '.dsh');
  return path.join(home, 'cron');
}

function safeName(value: unknown): string {
  const cleaned = String(value).replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80);
  return cleaned === '' ? 'job' : cleaned;
}

function isoStamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[:.]/g, '-');
}

/** Non-null object check for untrusted JSON values (arrays pass, like the original guards). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** A finite number check for untrusted JSON values (JSON has no NaN/Infinity literals). */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

// ------------------------------------------------------------------ run locks
// Locks outlive a crashed container: the mtime-only stale rule could keep a job
// skipped for an hour after a restart. A v2 lock therefore records the holder's
// PID *and* that process's kernel start time (`/proc/<pid>/stat` field 22), so a
// recycled PID in a fresh boot never matches. At scheduler startup every lock is
// re-validated: a lock whose recorded holder is not the same live process is an
// orphan of the previous instance and is removed immediately; a lock whose
// holder is provably alive is kept untouched. Legacy (v1) and unparsable locks
// can only be leftovers of the previous instance at startup, so they are
// recovered there too.
const LOCK_VERSION = 2;
const PROCESS_INSTANCE_ID = randomUUID();

function readProcStartTime(pid: unknown): string | null {
  if (!Number.isInteger(pid) || (pid as number) <= 0) return null;
  try {
    const text = fs.readFileSync(`/proc/${String(pid)}/stat`, 'utf8');
    const close = text.lastIndexOf(')');
    if (close === -1) return null;
    // Field 3 (state) starts after "pid (comm) "; starttime is overall field 22
    // => index 19 of the post-comm fields.
    const fields = text.slice(close + 2).trim().split(/\s+/);
    return fields[19] ?? null;
  } catch {
    return null;
  }
}

const PROCESS_START_TIME = readProcStartTime(process.pid);

function lockHolderAlive(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const holder = payload as { pid?: number; startTime?: unknown };
  if (!Number.isInteger(holder.pid) || (holder.pid as number) <= 0) return false;
  const recorded = holder.startTime === undefined ? null : String(holder.startTime);
  const current = readProcStartTime(holder.pid);
  if (current !== null) {
    if (recorded === null) return holder.pid === process.pid; // hand-made v2 lock: only trust our own PID
    return recorded === current;
  }
  // No /proc on this host (non-Linux dev machine): fall back to PID existence.
  try {
    process.kill(holder.pid as number, 0);
    return true;
  } catch (error) {
    return (error as { code?: unknown } | null | undefined)?.code === 'EPERM';
  }
}

function occurrenceKey(job: NormalizedJob, now: number): string {
  // `at` is a single instant: dedupe on the occurrence itself, not on the wall
  // clock minute of the tick, otherwise a non-zero-seconds `at` fires once in
  // its first minute and again in the following one (the 60 s due window spans
  // both). Cron schedules keep the documented per-minute dedupe.
  if (job.schedule !== null && job.schedule.kind === 'at') return `at:${job.schedule.atMs}`;
  // Every caller filters a null schedule before computing the key, so only a
  // cron descriptor can reach this line.
  return minuteKey(now, (job.schedule as CronScheduleDescriptor).timeZone);
}

function atOccurrenceAlreadyFired(entry: JobStateEntry, schedule: { atMs: number }): boolean {
  const atMs = schedule.atMs;
  const fired = typeof entry.lastFiredAt === 'number' ? entry.lastFiredAt : null;
  return fired !== null && fired >= atMs && fired - atMs < 60_000;
}

function tailText(text: unknown, limit: number): string {
  const value = typeof text === 'string' ? text : '';
  return value.length <= limit ? value : value.slice(-limit);
}

function normalizeCommand(raw: Record<string, unknown>): string[] {
  if (Array.isArray(raw.command)) {
    return raw.command.every(part => typeof part === 'string' && !part.includes('\0')) ? [...raw.command] : [];
  }
  // Strings are never evaluated: all launches use an explicit argv array.
  return [];
}

function normalizeEnv(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || value === null) continue;
    env[String(key)] = String(value);
  }
  return env;
}

function normalizeJob(raw: unknown, index: number, defaultTimeZone: string): NormalizedJob {
  const source: Record<string, unknown> = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const id = typeof source.id === 'string' && source.id.trim() !== '' ? source.id.trim() : `job-${index + 1}`;
  const job: NormalizedJob = {
    id,
    title: typeof source.title === 'string' ? source.title : '',
    enabled: source.enabled !== false,
    command: normalizeCommand(source),
    cwd: typeof source.cwd === 'string' && source.cwd !== '' ? source.cwd : undefined,
    env: normalizeEnv(source.env),
    timeoutSeconds: isFiniteNumber(source.timeoutSeconds) && source.timeoutSeconds > 0
      ? source.timeoutSeconds
      : 600,
    // Optional Hermes-style run budget: after this many *scheduled* runs the
    // job is finished (the config stays, enabled is treated as exhausted).
    // Manual --once / HTTP run never consumes budget.
    maxRuns: Number.isInteger(Number(source.maxRuns)) && Number(source.maxRuns) > 0
      ? Number(source.maxRuns)
      : null,
    // catchUp is accepted and deliberately ignored: a missed minute is skipped.
    catchUp: source.catchUp === true,
    notify: source.notify,
    sourceId: source.sourceId,
    sourceProfile: source.sourceProfile,
    schedule: null,
    scheduleKey: null,
    error: null,
    cron: '',
    timeZone: defaultTimeZone,
  };
  if (job.command.length === 0) {
    job.error = 'command must be a non-empty argv array';
  } else {
    try {
      const schedule = resolveSchedule(source, defaultTimeZone);
      job.schedule = schedule;
      job.scheduleKey = schedule.scheduleKey;
    } catch (error) {
      job.error = error && (error as { message?: unknown }).message ? String((error as { message?: unknown }).message) : String(error);
    }
  }
  job.cron = job.schedule
    ? job.schedule.expression
    : (typeof source.cron === 'string' ? source.cron : (typeof source.time === 'string' ? source.time : (source.at !== undefined ? String(source.at) : '')));
  job.timeZone = job.schedule
    ? job.schedule.timeZone
    : (typeof source.timeZone === 'string' && source.timeZone.trim() !== '' ? source.timeZone.trim() : defaultTimeZone);
  return job;
}

/**
 * Build a scheduler bound to one directory. Nothing starts until `start()`
 * (the long-lived case) or `init()` (the CLI case).
 */
export function createCronService(options: CronServiceOptions = {}): CronService {
  const dir = options.dir || defaultCronDir();
  const clampPoll = (value: unknown): number => Math.min(Math.max(Number(value) || 0, 1_000), 300_000);
  // Explicit plugin/CLI poll wins; otherwise the jobs file's `daemon.tickSeconds`
  // decides (that file is the operator's single source of truth on the NAS).
  const explicitPollMs: number | null = Number(options.pollMs) > 0 ? clampPoll(options.pollMs) : null;
  let daemonPollMs: number | null = null;
  const logger: CronLogger | null = typeof options.logger === 'function' ? options.logger : null;
  let defaultTimeZone: string = options.timeZone || systemTimeZone();
  let daemonView: Record<string, unknown> | null = null;

  const paths: CronPaths = {
    dir,
    jobs: path.join(dir, 'jobs.json'),
    state: path.join(dir, 'state.json'),
    runs: path.join(dir, 'runs.jsonl'),
    runsDir: path.join(dir, 'runs'),
    locksDir: path.join(dir, 'locks'),
  };

  const state: { version: number; updatedAt: number; jobs: Record<string, unknown> } = { version: STATE_VERSION, updatedAt: 0, jobs: {} };
  let rawJobs: Record<string, unknown>[] = [];
  let jobsShape = 'array';
  let rawWrapper: Record<string, unknown> | null = null;
  let jobsMtime = -1;
  let jobs: NormalizedJob[] = [];
  let jobsError: string | null = null;
  let dirty = false;
  let timer: NodeJS.Timeout | null = null;
  let loadedStatePath: string | null = null;
  const running = new Set<string>();
  const activeChildren = new Set<ChildProcessByStdio<null, Readable, Readable>>();
  const executions = new Set<Promise<JobExecutionReceipt>>();
  let closed = false;
  const managedJob = (job: NormalizedJob): boolean => options.managedNotifications === true && (job.id === 'dsh-card-notify' || job.command.some(arg => path.basename(arg) === 'dsh_card_notify.py'));
  const launch = (job: NormalizedJob, opts: ExecuteOptions): Promise<JobExecutionReceipt> => { const pending = execute(job, opts); executions.add(pending); pending.then(() => executions.delete(pending), () => executions.delete(pending)); return pending; };

  function log(...parts: unknown[]): void {
    if (logger === null) return;
    try {
      logger(...parts);
    } catch {
      /* the host logger must not break a tick */
    }
  }

  function ensureDirs(): void {
    fs.mkdirSync(paths.dir, { recursive: true });
    fs.mkdirSync(paths.runsDir, { recursive: true });
    fs.mkdirSync(paths.locksDir, { recursive: true });
  }

  function atomicWrite(file: string, content: string): void {
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, content);
    fs.renameSync(tmp, file);
  }

  function loadState(): void {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(paths.state, 'utf8'));
      if (isRecord(parsed) && parsed.jobs && typeof parsed.jobs === 'object') {
        state.jobs = parsed.jobs as Record<string, unknown>;
      }
    } catch (error) {
      if (error && (error as { code?: unknown }).code !== 'ENOENT') log('[dsh-cron] state.json unreadable, starting fresh:', error && (error as { message?: unknown }).message);
    }
    loadedStatePath = paths.state;
  }

  /**
   * Apply the jobs file's `daemon` block. The NAS operator keeps tick interval,
   * default time zone and the three data paths there, so they are the single
   * source of truth: `stateFile` / `logDir` / `lockDir` from this block win over
   * the defaults derived from the cron directory. Unknown or absent fields keep
   * the defaults, and the block itself is preserved verbatim on enable/disable.
   */
  function applyDaemon(daemon: unknown): void {
    if (!daemon || typeof daemon !== 'object' || Array.isArray(daemon)) {
      daemonView = null;
      return;
    }
    const view = daemon as Record<string, unknown>;
    daemonView = view;
    if (typeof view.timeZone === 'string' && view.timeZone.trim() !== '') {
      try {
        defaultTimeZone = validateTimeZone(view.timeZone);
      } catch (error) {
        log('[dsh-cron] daemon.timeZone ignored:', error && (error as { message?: unknown }).message);
      }
    }
    const tickSeconds = Number(view.tickSeconds);
    if (Number.isFinite(tickSeconds) && tickSeconds > 0) {
      daemonPollMs = Math.min(Math.max(tickSeconds * 1000, 1_000), 300_000);
    }
    const stateFile = typeof view.stateFile === 'string' && view.stateFile.trim() !== '' ? path.resolve(view.stateFile) : null;
    const logDir = typeof view.logDir === 'string' && view.logDir.trim() !== '' ? path.resolve(view.logDir) : null;
    const lockDir = typeof view.lockDir === 'string' && view.lockDir.trim() !== '' ? path.resolve(view.lockDir) : null;
    if (stateFile !== null && paths.state !== stateFile) {
      paths.state = stateFile;
      if (loadedStatePath !== null && loadedStatePath !== paths.state) loadState();
    }
    if (logDir !== null) paths.runsDir = logDir;
    if (lockDir !== null) paths.locksDir = lockDir;
  }

  function stateFor(id: string): JobStateEntry {
    let entry = state.jobs[id];
    if (entry === null || typeof entry !== 'object') {
      entry = {};
      state.jobs[id] = entry;
    }
    return entry as JobStateEntry;
  }

  function saveState(force = false): void {
    if (!force && !dirty) return;
    dirty = false;
    const payload = { version: STATE_VERSION, updatedAt: Date.now(), jobs: state.jobs };
    try {
      atomicWrite(paths.state, `${JSON.stringify(payload, null, 2)}\n`);
    } catch (error) {
      log('[dsh-cron] state.json write failed:', error && (error as { message?: unknown }).message);
    }
  }

  function loadJobs(force = false): NormalizedJob[] {
    let stat: Stats;
    try {
      stat = fs.statSync(paths.jobs);
    } catch (error) {
      if (error && (error as { code?: unknown }).code === 'ENOENT') {
        rawJobs = [];
        jobs = [];
        jobsError = `jobs file not found: ${paths.jobs}`;
        jobsMtime = -1;
        return jobs;
      }
      jobsError = `cannot stat jobs file: ${error && (error as { message?: unknown }).message}`;
      return jobs;
    }
    if (!force && stat.mtimeMs === jobsMtime) return jobs;
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(paths.jobs, 'utf8'));
    } catch (error) {
      jobsError = `jobs.json is not valid JSON: ${error && (error as { message?: unknown }).message}`;
      jobsMtime = stat.mtimeMs;
      jobs = [];
      rawJobs = [];
      return jobs;
    }
    if (Array.isArray(parsed)) {
      rawJobs = parsed;
      jobsShape = 'array';
      rawWrapper = null;
    } else if (isRecord(parsed) && Array.isArray(parsed.jobs)) {
      rawJobs = parsed.jobs;
      jobsShape = 'object';
      rawWrapper = parsed;
    } else {
      jobsError = 'jobs.json must be an array or an object with a "jobs" array';
      jobsMtime = stat.mtimeMs;
      jobs = [];
      rawJobs = [];
      return jobs;
    }
    applyDaemon(jobsShape === 'object' && rawWrapper ? rawWrapper.daemon : null);
    jobsError = null;
    jobs = rawJobs.map((raw, index) => normalizeJob(raw, index, defaultTimeZone));
    const seen = new Set<string>();
    for (const job of jobs) {
      if (seen.has(job.id)) job.error = `duplicate job id ${JSON.stringify(job.id)}`;
      seen.add(job.id);
    }
    jobsMtime = stat.mtimeMs;
    return jobs;
  }

  function saveJobs(): void {
    const payload = jobsShape === 'array' ? rawJobs : { ...(rawWrapper ?? {}), jobs: rawJobs };
    atomicWrite(paths.jobs, `${JSON.stringify(payload, null, 2)}\n`);
    jobsMtime = fs.statSync(paths.jobs).mtimeMs;
    loadJobs(true);
  }

  /**
   * Replay operator intent transitions on one job's persisted run budget:
   *
   *  - `enabled: false -> true` re-arms the budget (an explicit restart);
   *  - a schedule-kind change (cron <-> once) also re-arms it;
   *  - editing `maxRuns` alone never resets the consumed count: raising the
   *    limit resumes the job with its history, lowering it ends it at once.
   *
   * runCount survives restarts because it lives in state.json; manual
   * `--once` / HTTP runs never touch it (they pass reason != 'schedule').
   */
  function runBudgetOf(job: NormalizedJob, entry: JobStateEntry | null, now: number): { runCount: number; exhausted: boolean } {
    const target = entry || stateFor(job.id);
    const mode = job.schedule === null ? null : job.schedule.kind;
    const previousEnabled = target.lastEnabled;
    const previousMode = target.lastMode;
    const modeChanged = previousMode !== undefined && previousMode !== null && mode !== null && previousMode !== mode;
    const reEnabled = previousEnabled === false && job.enabled === true;
    if (reEnabled || modeChanged) {
      target.runCount = 0;
      target.endedAt = null;
      target.endedReason = null;
      dirty = true;
    }
    if (target.lastEnabled !== job.enabled) {
      target.lastEnabled = job.enabled;
      dirty = true;
    }
    if (target.lastMode !== mode) {
      target.lastMode = mode;
      dirty = true;
    }
    const runCount = Number.isInteger(target.runCount) && (target.runCount as number) >= 0 ? (target.runCount as number) : 0;
    if (target.runCount !== runCount) {
      target.runCount = runCount;
      dirty = true;
    }
    const exhausted = job.maxRuns !== null && runCount >= job.maxRuns;
    if (exhausted) {
      if (target.endedReason !== 'max-runs') {
        target.endedReason = 'max-runs';
        target.endedAt = typeof target.endedAt === 'number' ? target.endedAt : now;
        dirty = true;
      }
    } else if (target.endedReason === 'max-runs') {
      target.endedReason = null;
      target.endedAt = null;
      dirty = true;
    }
    return { runCount, exhausted };
  }

  /** Recompute state.nextRunAt for one job when the cached value is missing,
   *  belongs to an older schedule, or has already passed. A finished job
   *  (run budget used up) has no next run. */
  function ensureNextRun(job: NormalizedJob, now: number, entry: JobStateEntry | null, exhausted = false): JobStateEntry {
    const target = entry || stateFor(job.id);
    if (exhausted || job.schedule === null) {
      if (target.nextRunAt !== null) {
        target.nextRunAt = null;
        dirty = true;
      }
      return target;
    }
    const stale = target.scheduleKey !== job.scheduleKey
      || target.nextRunAt === undefined
      || target.nextRunAt === null
      || target.nextRunAt <= now;
    if (stale) {
      const next = nextRunForSchedule(job.schedule, now);
      if (target.nextRunAt !== next || target.scheduleKey !== job.scheduleKey) {
        target.nextRunAt = next;
        target.scheduleKey = job.scheduleKey;
        dirty = true;
      }
    }
    return target;
  }

  function readRuns(limit = RUNS_PAGE): RunRecord[] {
    let stat: Stats;
    try {
      stat = fs.statSync(paths.runs);
    } catch {
      return [];
    }
    const start = Math.max(0, stat.size - RUNS_TAIL_BYTES);
    const length = stat.size - start;
    if (length <= 0) return [];
    const buffer = Buffer.alloc(length);
    let fd;
    try {
      fd = fs.openSync(paths.runs, 'r');
      fs.readSync(fd, buffer, 0, length, start);
    } catch {
      return [];
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch { /* ignore */ }
      }
    }
    let text = buffer.toString('utf8');
    if (start > 0) {
      const newline = text.indexOf('\n');
      text = newline === -1 ? '' : text.slice(newline + 1);
    }
    const lines = text.split('\n').filter((line) => line.trim() !== '');
    const out: RunRecord[] = [];
    for (let index = lines.length - 1; index >= 0 && out.length < limit; index -= 1) {
      try {
        out.push(JSON.parse(lines[index]));
      } catch {
        /* a torn last line from a crash is skipped, not fatal */
      }
    }
    return out;
  }

  function rotateRunsIfNeeded(): void {
    let size;
    try {
      size = fs.statSync(paths.runs).size;
    } catch {
      return;
    }
    if (size <= RUNS_ROTATE_BYTES) return;
    try {
      const keep = Math.min(size, RUNS_TAIL_BYTES);
      const fd = fs.openSync(paths.runs, 'r');
      const buffer = Buffer.alloc(keep);
      try {
        fs.readSync(fd, buffer, 0, keep, size - keep);
      } finally {
        fs.closeSync(fd);
      }
      let text = buffer.toString('utf8');
      const newline = text.indexOf('\n');
      text = newline === -1 ? '' : text.slice(newline + 1);
      atomicWrite(paths.runs, text);
      log('[dsh-cron] runs.jsonl rotated to', keep, 'bytes');
    } catch (error) {
      log('[dsh-cron] runs.jsonl rotation failed:', error && (error as { message?: unknown }).message);
    }
  }

  function appendRun(record: RunRecord): void {
    try {
      rotateRunsIfNeeded();
      fs.appendFileSync(paths.runs, `${JSON.stringify(record)}\n`);
    } catch (error) {
      log('[dsh-cron] runs.jsonl append failed:', error && (error as { message?: unknown }).message);
    }
  }

  function acquireLock(job: NormalizedJob): LockHandle | null {
    ensureDirs();
    const lockPath = path.join(paths.locksDir, `${safeName(job.id)}.lock`);
    const payload = JSON.stringify({
      version: LOCK_VERSION,
      pid: process.pid,
      startTime: PROCESS_START_TIME,
      instanceId: PROCESS_INSTANCE_ID,
      jobId: job.id,
      at: Date.now(),
    });
    const staleAfter = Math.max(LOCK_STALE_MS, Number(job.timeoutSeconds || 600) * 1000 + 120_000);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const fd = fs.openSync(lockPath, 'wx');
        try {
          fs.writeSync(fd, payload);
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
        return { path: lockPath };
      } catch (error) {
        if (error && (error as { code?: unknown }).code !== 'EEXIST') {
          log('[dsh-cron] lock acquisition failed:', error && (error as { message?: unknown }).message);
          return null;
        }
        let existing: unknown = null;
        try {
          existing = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
        } catch {
          /* unreadable: fall through to the legacy mtime rule */
        }
        const held = existing as { version?: unknown; pid?: unknown } | null;
        if (held && held.version === LOCK_VERSION) {
          if (lockHolderAlive(held)) return null; // active holder, never delete
          log(`[dsh-cron] reclaiming orphan lock ${lockPath} (holder pid ${held.pid} is gone)`);
          try {
            fs.unlinkSync(lockPath);
            continue;
          } catch {
            return null;
          }
        }
        try {
          const stat = fs.statSync(lockPath);
          if (Date.now() - stat.mtimeMs > staleAfter) {
            log(`[dsh-cron] reclaiming legacy lock ${lockPath} (mtime older than ${staleAfter} ms)`);
            fs.unlinkSync(lockPath);
            continue;
          }
        } catch {
          /* the holder vanished between open and stat: retry once */
          continue;
        }
        return null;
      }
    }
    return null;
  }

  function releaseLock(lock: LockHandle | null): void {
    if (!lock) return;
    try {
      const payload = JSON.parse(fs.readFileSync(lock.path, 'utf8')) as { instanceId?: unknown; pid?: unknown } | null;
      if (payload && payload.instanceId !== undefined && payload.instanceId !== PROCESS_INSTANCE_ID) return;
      if (payload && payload.pid !== process.pid) return;
    } catch {
      /* unreadable lock: remove it only if it is ours by path convention */
    }
    try {
      fs.unlinkSync(lock.path);
    } catch { /* already gone is fine */ }
  }

  /**
   * Startup sweep: a lock written by a previous scheduler instance (container
   * restart, crash) must not block the job for LOCK_STALE_MS. A lock whose
   * recorded holder still matches a live process (this container's daemon or a
   * concurrent CLI) is kept; everything else is an orphan and is removed.
   */
  function recoverOrphanLocks(): string[] {
    let names: string[];
    try {
      names = fs.readdirSync(paths.locksDir);
    } catch {
      return [];
    }
    const removed: string[] = [];
    for (const name of names) {
      if (!name.endsWith('.lock')) continue;
      const lockPath = path.join(paths.locksDir, name);
      let payload: unknown = null;
      try {
        payload = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      } catch {
        /* unreadable legacy lock: not ours at startup */
      }
      const held = payload as { version?: unknown } | null;
      if (held && held.version === LOCK_VERSION && lockHolderAlive(held)) continue;
      try {
        fs.unlinkSync(lockPath);
        removed.push(name);
      } catch {
        /* another process removed it first */
      }
    }
    if (removed.length > 0) {
      log(`[dsh-cron] recovered ${removed.length} orphan lock(s) from a previous instance: ${removed.join(', ')}`);
    }
    return removed;
  }

  function spawnJob(job: NormalizedJob): Promise<SpawnResult> {
    return new Promise<SpawnResult>((resolve) => {
      const [file, ...args] = job.command;
      let child: ChildProcessByStdio<null, Readable, Readable>;
      try {
        child = spawn(file, args, {
          cwd: job.cwd,
          env: { ...process.env, ...job.env },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (error) {
        resolve({
          exit: null,
          signal: null,
          timedOut: false,
          spawned: false,
          stdout: '',
          stderr: '',
          spawnError: error && (error as { message?: unknown }).message ? String((error as { message?: unknown }).message) : String(error),
        });
        return;
      }
      activeChildren.add(child);
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let settled = false;
      // A child that actually exists has a pid; spawn ENOENT only emits
      // 'error' and never gets one. Budget counting keys on this flag.
      const spawned = typeof child.pid === 'number';
      let timer: NodeJS.Timeout | null = null;
      let killTimer: NodeJS.Timeout | null = null;
      const finish = (payload: SpawnResult): void => {
        if (settled) return;
        settled = true;
        activeChildren.delete(child);
        if (timer !== null) clearTimeout(timer);
        if (killTimer !== null) clearTimeout(killTimer);
        resolve(payload);
      };
      const append = (current: string, chunk: { toString(encoding?: string): string }): string => {
        if (current.length >= LOG_CAP_CHARS) return current;
        return (current + chunk.toString('utf8')).slice(-LOG_CAP_CHARS);
      };
      child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk); });
      child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk); });
      timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill('SIGTERM');
        } catch { /* already gone */ }
        killTimer = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch { /* already gone */ }
        }, 5_000);
        killTimer.unref?.();
      }, Math.max(1, Number(job.timeoutSeconds) || 600) * 1000);
      timer.unref?.();
      child.on('error', (error) => {
        const message = error && error.message ? error.message : String(error);
        finish({
          exit: null,
          signal: null,
          timedOut,
          spawned,
          stdout,
          stderr: `${stderr}${stderr === '' ? '' : '\n'}[spawn error] ${message}`,
          spawnError: message,
        });
      });
      child.on('close', (code, signal) => {
        finish({ exit: typeof code === 'number' ? code : null, signal: signal ?? null, timedOut, spawned, stdout, stderr });
      });
    });
  }

  function writeRunLog(job: NormalizedJob, runId: string, startedAt: number, finishedAt: number, result: SpawnResult): string | null {
    const file = path.join(paths.runsDir, `${safeName(job.id)}-${isoStamp(startedAt)}.log`);
    const header = [
      `# dsh-cron run ${runId}`,
      `job: ${job.title || job.id} (${job.id})`,
      `schedule: ${job.schedule ? job.schedule.expression : '—'}`,
      `timeZone: ${job.schedule ? job.schedule.timeZone : '—'}`,
      `command: ${JSON.stringify(job.command)}`,
      `cwd: ${job.cwd || process.cwd()}`,
      `startedAt: ${new Date(startedAt).toISOString()}`,
      `finishedAt: ${new Date(finishedAt).toISOString()}`,
      `durationMs: ${finishedAt - startedAt}`,
      `exit: ${String(result.exit)}${result.signal ? ` signal=${result.signal}` : ''}${result.timedOut ? ' timedOut=true' : ''}`,
      '',
      '--- stdout ---',
      result.stdout || '',
      '',
      '--- stderr ---',
      result.stderr || '',
      '',
    ];
    try {
      fs.writeFileSync(file, header.join('\n'));
      return file;
    } catch (error) {
      log('[dsh-cron] run log write failed:', error && (error as { message?: unknown }).message);
      return null;
    }
  }

  /** Run one job once, honouring the in-memory and on-disk run locks. */
  async function execute(job: NormalizedJob, runOptions: ExecuteOptions = {}): Promise<JobExecutionReceipt> {
    if (running.has(job.id)) return { started: false, reason: 'already-running' };
    const lock = acquireLock(job);
    if (lock === null) return { started: false, reason: 'locked' };
    running.add(job.id);
    const startedAt = Date.now();
    const runId = `${job.id}-${startedAt.toString(36)}-${randomUUID().slice(0, 8)}`;
    try {
      const result = await spawnJob(job);
      const finishedAt = Date.now();
      const record: RunRecord = {
        id: runId,
        jobId: job.id,
        startedAt,
        finishedAt,
        exit: result.exit,
        signal: result.signal ?? null,
        timedOut: result.timedOut === true,
        durationMs: finishedAt - startedAt,
        triggeredBy: runOptions.reason || 'manual',
        command: job.command,
        ...(result.spawnError ? { spawnError: result.spawnError } : {}),
        stdoutTail: tailText(result.stdout, STDOUT_TAIL_CHARS),
        stderrTail: tailText(result.stderr, STDOUT_TAIL_CHARS),
        logPath: writeRunLog(job, runId, startedAt, finishedAt, result),
      };
      appendRun(record);
      const entry = stateFor(job.id);
      // Budget: only a scheduled fire whose child actually launched counts.
      // A manual --once / HTTP run keeps its own history but spends nothing.
      if (runOptions.reason === 'schedule' && result.spawned === true) {
        const runCount = (Number.isInteger(entry.runCount) ? entry.runCount as number : 0) + 1;
        entry.runCount = runCount;
        if (job.maxRuns !== null && runCount >= job.maxRuns) {
          entry.endedAt = finishedAt;
          entry.endedReason = 'max-runs';
        }
      }
      entry.lastRun = {
        at: startedAt,
        finishedAt,
        exit: record.exit,
        durationMs: record.durationMs,
        timedOut: record.timedOut,
        triggeredBy: record.triggeredBy,
      };
      entry.lastFiredAt = startedAt;
      // Keep state.json self-describing even for a manual run or a fresh
      // --once on a directory the tick has not visited yet.
      if (job.schedule !== null) {
        entry.nextRunAt = nextRunForSchedule(job.schedule, Date.now());
        entry.scheduleKey = job.scheduleKey;
      }
      dirty = true;
      saveState(true);
      log(`[dsh-cron] ${job.id} exit=${String(record.exit)} duration=${record.durationMs}ms via ${record.triggeredBy}`);
      return { started: true, record };
    } catch (error) {
      const message = (error && (error as { message?: unknown }).message ? (error as { message?: unknown }).message : String(error)) as string;
      const entry = stateFor(job.id);
      entry.lastRun = {
        at: startedAt,
        finishedAt: Date.now(),
        exit: null,
        durationMs: 0,
        error: message,
        triggeredBy: runOptions.reason || 'manual',
      };
      dirty = true;
      saveState(true);
      log('[dsh-cron] run failed:', message);
      return { started: false, reason: 'error', error: message };
    } finally {
      running.delete(job.id);
      releaseLock(lock);
    }
  }

  function isDue(job: NormalizedJob, now: number): boolean {
    if (job.schedule === null) return false;
    if (job.schedule.kind === 'at') {
      return now >= job.schedule.atMs && now - job.schedule.atMs < 60_000;
    }
    return cronMatches(job.schedule.parsed, localParts(now, job.schedule.timeZone));
  }

  /** One scheduler pass. Exposed for tests; the interval calls it. */
  function tick(now = Date.now()): void {
    if (closed) return;
    loadJobs(false);
    for (const job of jobs) {
      if (managedJob(job)) continue;
      const entry = stateFor(job.id);
      const budget = runBudgetOf(job, entry, now);
      ensureNextRun(job, now, entry, budget.exhausted);
      if (!job.enabled || job.error || job.schedule === null || budget.exhausted) continue;
      const key = occurrenceKey(job, now);
      if (entry.lastMinuteKey === key) continue;
      // State written by an older version used the wall-clock minute for `at`
      // jobs; within the 60 s due window a fired occurrence still shows up as
      // lastFiredAt, so an upgrade/restart inside that window cannot re-fire it.
      if (job.schedule.kind === 'at' && atOccurrenceAlreadyFired(entry, job.schedule)) continue;
      if (!isDue(job, now)) continue;
      entry.lastMinuteKey = key;
      entry.lastFiredAt = now;
      entry.nextRunAt = nextRunForSchedule(job.schedule, now + 1_000);
      entry.scheduleKey = job.scheduleKey;
      dirty = true;
      void launch(job, { reason: 'schedule', scheduledMinute: key }).catch((error) => {
        log('[dsh-cron] scheduled run crashed:', error && (error as { stack?: unknown }).stack ? (error as { stack?: unknown }).stack : error);
      });
    }
    saveState(false);
  }

  function init(): void {
    ensureDirs();
    loadJobs(true);
    loadState();
    ensureDirs();
    // loadJobs() applied the jobs file's daemon.lockDir, so the sweep must run
    // after it to look at the directory the scheduler will actually use.
    recoverOrphanLocks();
  }

  function start(): void {
    if (closed || timer !== null) return;
    init();
    const runTick = (): void => {
      try {
        tick(Date.now());
      } catch (error) {
        log('[dsh-cron] tick failed:', error && (error as { stack?: unknown }).stack ? (error as { stack?: unknown }).stack : error);
      }
    };
    runTick();
    const intervalMs = explicitPollMs || daemonPollMs || DEFAULT_POLL_MS;
    timer = setInterval(runTick, intervalMs);
    timer.unref?.();
    log(`[dsh-cron] scheduler started: dir=${dir} pollMs=${intervalMs} jobs=${jobs.length}`);
  }

  async function close(): Promise<void> {
    if (closed) return;
    closed = true;
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    for (const child of activeChildren) child.kill('SIGTERM');
    const killTimer = setTimeout(() => { for (const child of activeChildren) child.kill('SIGKILL'); }, 1000);
    killTimer.unref?.();
    await Promise.allSettled([...executions]);
    clearTimeout(killTimer);
    saveState(true);
  }

  /** Read-only view used by GET /plugins/dsh-cron/state. */
  function snapshot(now = Date.now()): CronSnapshot {
    loadJobs(false);
    const jobViews: CronJobView[] = jobs.map((job): CronJobView => {
      const entry = stateFor(job.id);
      const budget = runBudgetOf(job, entry, now);
      ensureNextRun(job, now, entry, budget.exhausted);
      return {
        id: job.id,
        title: job.title,
        cron: job.cron,
        timeZone: job.timeZone,
        enabled: managedJob(job) ? false : job.enabled,
        configuredEnabled: job.enabled,
        managedBy: managedJob(job) ? 'dsh-task-center' : null,
        running: running.has(job.id),
        command: [...job.command], cwd: job.cwd || '', env: {...job.env}, timeoutSeconds: job.timeoutSeconds,
        mode: job.schedule?.kind === 'at' ? 'once' : 'cron', at: job.schedule !== null && job.schedule.kind === 'at' ? job.schedule.atMs : null,
        nextRunAt: entry.nextRunAt ?? null,
        lastRun: entry.lastRun ?? null,
        lastFiredAt: entry.lastFiredAt ?? null,
        runCount: budget.runCount,
        maxRuns: job.maxRuns,
        exhausted: budget.exhausted,
        endedAt: entry.endedAt ?? null,
        endedReason: entry.endedReason ?? null,
        error: job.error,
        sourceId: job.sourceId ?? null,
        sourceProfile: job.sourceProfile ?? null,
      };
    });
    saveState(false);
    return {
      jobs: jobViews,
      runs: readRuns(RUNS_PAGE),
      generatedAt: new Date(now).toISOString(),
      warnings: jobsError === null ? [] : [jobsError],
    };
  }

  /** Flip `enabled` in jobs.json and persist it atomically. */
  function setEnabled(id: string, enabled: boolean): ServiceResult {
    if (closed) return {ok: false, error: 'service-closed'};
    loadJobs(true);
    if (jobsError) return {ok: false, error: jobsError};
    if (jobs.some(job => job.id === id && managedJob(job))) return {ok: false, error: 'managed-notification-worker'};
    const index = rawJobs.findIndex((raw) => raw && typeof raw === 'object' && String(raw.id) === id);
    if (index === -1) return { ok: false, error: 'unknown-job' };
    rawJobs[index] = { ...rawJobs[index], enabled: enabled === true };
    try {
      saveJobs();
    } catch (error) {
      return { ok: false, error: `jobs.json write failed: ${error && (error as { message?: unknown }).message}` };
    }
    return { ok: true, enabled: enabled === true };
  }

  /** Fire one job now, without disturbing its schedule. */
  function trigger(id: string): ServiceResult {
    if (closed) return {ok: false, error: 'service-closed'};
    loadJobs(false);
    const job = jobs.find((candidate) => candidate.id === id);
    if (!job) return { ok: false, error: 'unknown-job' };
    if (managedJob(job)) return {ok: false, error: 'managed-notification-worker'};
    if (job.error) return {ok: false, error: job.error};
    if (running.has(job.id)) return { ok: true, started: false, running: true };
    void launch(job, { reason: 'manual' }).catch((error) => {
      log('[dsh-cron] manual run crashed:', error && (error as { stack?: unknown }).stack ? (error as { stack?: unknown }).stack : error);
    });
    return { ok: true, started: true };
  }

  /** Await one manual run (CLI `--once`). */
  async function runOnce(id: string): Promise<JobExecutionReceipt> {
    if (closed) return {ok: false, error: 'service-closed'};
    loadJobs(true);
    const job = jobs.find((candidate) => candidate.id === id);
    if (!job) return { ok: false, error: `unknown job ${JSON.stringify(id)}` };
    if (managedJob(job)) return {ok: false, error: 'managed-notification-worker'};
    if (job.error) return {ok: false, error: job.error};
    return launch(job, { reason: 'manual' });
  }

  /** Plain next-run list for the CLI; does not mutate persisted state. */
  function listNextRuns(afterMs = Date.now()): NextRunRow[] {
    loadJobs(true);
    return jobs.map((job) => {
      const stored = state.jobs[job.id];
      const entry = (stored && typeof stored === 'object' ? stored : {}) as JobStateEntry;
      const budget = runBudgetOf(job, entry, afterMs);
      return {
        id: job.id,
        title: job.title,
        enabled: job.enabled,
        expression: job.cron,
        timeZone: job.timeZone,
        error: job.error,
        nextRunAt: (job.schedule === null || budget.exhausted) ? null : nextRunForSchedule(job.schedule, afterMs),
        lastRun: entry.lastRun ?? null,
        runCount: budget.runCount,
        maxRuns: job.maxRuns,
        exhausted: budget.exhausted,
        endedReason: entry.endedReason ?? null,
      };
    });
  }

  function validate(candidate: unknown): ServiceResult {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return {ok: false, error: 'job-object-required'};
    // Untrusted body: read every field through one record view and let the checks narrow.
    const draft = candidate as Record<string, unknown>;
    const id = draft.id;
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(String(id || '')) || ['__proto__', 'constructor', 'prototype', '.', '..'].includes(String(id || ''))) return {ok: false, error: 'invalid-job-id'};
    if (!Array.isArray(draft.command) || !draft.command.length || draft.command.some(arg => typeof arg !== 'string' || arg.includes('\0')) || !draft.command[0]) return {ok: false, error: 'command-must-be-argv-array'};
    const executable = path.basename(draft.command[0]);
    if (/^(?:ba|da|z|k|fi)?sh$/.test(executable) && draft.command.slice(1).some(arg => /^-[^-]*c/.test(arg))) return {ok: false, error: 'shell-eval-not-allowed-use-script-path'};
    if (draft.cwd && (typeof draft.cwd !== 'string' || !path.isAbsolute(draft.cwd) || draft.cwd.includes('\0'))) return {ok: false, error: 'cwd-must-be-absolute'};
    const timeoutSeconds = draft.timeoutSeconds;
    if (timeoutSeconds !== undefined && (!Number.isFinite(timeoutSeconds) || (timeoutSeconds as number) <= 0 || (timeoutSeconds as number) > 86400)) return {ok: false, error: 'invalid-timeoutSeconds'};
    const maxRuns = draft.maxRuns;
    if (maxRuns !== undefined && maxRuns !== null && (!Number.isInteger(maxRuns) || (maxRuns as number) < 1)) return {ok: false, error: 'invalid-maxRuns'};
    if (draft.enabled !== undefined && typeof draft.enabled !== 'boolean') return {ok: false, error: 'enabled-must-be-boolean'};
    if (draft.env !== undefined && (!draft.env || typeof draft.env !== 'object' || Array.isArray(draft.env) || Object.entries(draft.env).some(([k,v]) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || typeof v !== 'string' || v.includes('\0')))) return {ok: false, error: 'invalid-env'};
    const job = normalizeJob(candidate, 0, defaultTimeZone);
    if (managedJob(job)) return {ok: false, error: 'managed-notification-worker'};
    if (job.error) return {ok: false, error: job.error};
    return {ok: true, job: structuredClone(candidate), nextRunAt: nextRunForSchedule(job.schedule, Date.now())};
  }

  function mutate(action: 'create' | 'update' | 'delete', id: unknown, value?: unknown): ServiceResult {
    if (closed) return {ok: false, error: 'service-closed'};
    loadJobs(true);
    if (jobsError && !(action === 'create' && !fs.existsSync(paths.jobs))) return {ok: false, error: jobsError};
    const index = rawJobs.findIndex(raw => raw?.id === id);
    if (action === 'create' && index >= 0) return {ok: false, error: 'duplicate-job-id'};
    if (action !== 'create' && index < 0) return {ok: false, error: 'unknown-job'};
    if (running.has(id as string)) return {ok: false, error: 'job-running'};
    if (jobs.some(job => job.id === id && managedJob(job))) return {ok: false, error: 'managed-notification-worker'};
    let candidate: Record<string, unknown> | undefined;
    if (action !== 'delete') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return {ok: false, error: 'job-object-required'};
      const patch = value as Record<string, unknown>;
      if (action === 'update' && patch.id !== undefined && patch.id !== id) return {ok: false, error: 'job-id-immutable'};
      candidate = action === 'create' ? {...patch} : {...rawJobs[index], ...patch, id};
      if (action === 'update') {
        if (Object.hasOwn(patch, 'at') && patch.at !== null) { delete candidate.cron; delete candidate.time; candidate.mode = 'once'; }
        else if (Object.hasOwn(patch, 'cron') && patch.cron) { delete candidate.at; delete candidate.time; candidate.mode = 'cron'; }
        else if (Object.hasOwn(patch, 'time') && patch.time) { delete candidate.at; delete candidate.cron; candidate.mode = 'cron'; }
      }
      const verdict = validate(candidate);
      if (!verdict.ok) return verdict;
    }
    const previous = rawJobs;
    rawJobs = [...rawJobs];
    if (action === 'create') rawJobs.push(candidate as Record<string, unknown>);
    else if (action === 'delete') rawJobs.splice(index, 1);
    else rawJobs[index] = candidate as Record<string, unknown>;
    try { ensureDirs(); saveJobs(); }
    catch (error) {rawJobs = previous; return {ok: false, error: 'jobs-write-failed: ' + String((error as { message?: unknown }).message)};}
    // Keep historical state and run receipts, including after deletion.
    return {ok: true, jobId: id, ...(candidate ? {job: structuredClone(candidate)} : {})};
  }

  return {
    validate,
    create: job => mutate('create', (job as { id?: unknown } | null | undefined)?.id, job),
    update: (id, patch) => mutate('update', id, patch),
    delete: id => mutate('delete', id),
    dir,
    paths,
    getDaemon: () => daemonView,
    getPollMs: () => explicitPollMs || daemonPollMs || DEFAULT_POLL_MS,
    getDefaultTimeZone: () => defaultTimeZone,
    init,
    start,
    close,
    tick,
    snapshot,
    setEnabled,
    trigger,
    runOnce,
    listNextRuns,
    readRuns,
    getJobCount: () => loadJobs(false).length,
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const USAGE = `dsh-cron scheduler

Usage:
  node lib/scheduler.mjs --list [--dir <cron-dir>] [--now <ISO time>]
  node lib/scheduler.mjs --once --job <job-id> [--dir <cron-dir>]

  --list   print every job with its next run time in its own time zone
  --once   run one job once, respecting the run lock (manual test entry point)
  --now    pretend "now" is this instant when computing --list next runs
  --dir    override the cron directory (default: $DSH_CRON_DIR or $DSH_HOME/cron)
  --quiet  do not print the job table header
`;

/** Parsed CLI flags. */
interface CliArgs {
  list: boolean;
  once: boolean;
  job: string | null;
  dir: string | null;
  now: string | null;
  quiet: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { list: false, once: false, job: null, dir: null, now: null, quiet: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--list') args.list = true;
    else if (token === '--once') args.once = true;
    else if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--quiet') args.quiet = true;
    else if (token === '--job') args.job = argv[++index];
    else if (token === '--dir') args.dir = argv[++index];
    else if (token === '--now') args.now = argv[++index];
    else throw new Error(`unknown argument: ${token}`);
  }
  return args;
}

function parseNow(raw: string | null | undefined): number {
  if (raw === null || raw === undefined || raw === '') return Date.now();
  const ms = /^\d{12,}$/.test(raw) ? Number(raw) : Date.parse(raw);
  if (Number.isNaN(ms)) throw new Error(`--now is not a parseable timestamp: ${JSON.stringify(raw)}`);
  return ms;
}

function printList(rows: NextRunRow[], afterMs: number, quiet: boolean, zone: string): void {
  const head = ['JOB ID', 'TITLE', 'STATE', 'RUNS', 'SCHEDULE', 'TIMEZONE', 'NEXT (local)', 'NEXT (UTC)'];
  const table = rows.map((row) => {
    const stateLabel = row.exhausted ? 'ENDED' : (row.enabled ? 'ON' : 'OFF');
    const runsLabel = row.maxRuns === null ? String(row.runCount) + '/-' : `${row.runCount}/${row.maxRuns}`;
    const nextLocal = row.error !== null && row.error !== undefined
      ? `! ${row.error}`
      : (row.exhausted ? 'ended:max-runs' : formatInZone(row.nextRunAt, row.timeZone));
    return [
      row.id,
      row.title || '',
      stateLabel,
      runsLabel,
      row.expression || '?',
      row.timeZone,
      nextLocal,
      row.error ? '' : (row.nextRunAt === null ? '—' : new Date(row.nextRunAt).toISOString()),
    ];
  });
  const widths = head.map((title, index) => Math.max(title.length, ...table.map((line) => line[index].length)));
  const render = (line: string[]): string => line.map((cell, index) => (index === line.length - 1 ? cell : cell.padEnd(widths[index] + 2))).join('');
  if (!quiet) console.log(render(head));
  for (const line of table) console.log(render(line));
  console.log(`\nnow: ${new Date(afterMs).toISOString()}  (${formatInZone(afterMs, zone)} ${zone})  jobs: ${rows.length}`);
}

/**
 * CLI entry point. Returns the process exit code:
 *   0 success, 1 run failed / job missing, 2 usage error.
 */
export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  const args = parseArgs(argv);
  if (args.help || (!args.list && !args.once)) {
    process.stdout.write(USAGE);
    return args.help ? 0 : 2;
  }
  const service = createCronService({ dir: args.dir || defaultCronDir() });
  service.init();
  // --list is read-only: it must not create/patch state.json on a live cron
  // directory, so the scheduler is never closed (close() flushes state).
  if (args.list) {
    const afterMs = parseNow(args.now);
    printList(service.listNextRuns(afterMs), afterMs, args.quiet, service.getDefaultTimeZone());
    return 0;
  }
  if (!args.job) {
    console.error('--once needs --job <job-id>');
    return 2;
  }
  const result = await service.runOnce(args.job);
  if (!result.started) {
    console.error(`not started: ${result.reason || result.error || 'unknown reason'}`);
    service.close();
    return 1;
  }
  // started:true always carries the finished run record.
  const record = result.record as RunRecord;
  console.log(`ran ${record.jobId} id=${record.id} exit=${String(record.exit)} durationMs=${record.durationMs} log=${record.logPath || '—'}`);
  if (record.stdoutTail) console.log(`--- stdout tail ---\n${record.stdoutTail}`);
  if (record.stderrTail) console.error(`--- stderr tail ---\n${record.stderrTail}`);
  service.close();
  return typeof record.exit === 'number' ? record.exit : 1;
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main()
    .then((code) => { process.exitCode = code; })
    .catch((error) => {
      console.error(error && (error as { stack?: unknown }).stack ? (error as { stack?: unknown }).stack : error);
      process.exitCode = 1;
    });
}
