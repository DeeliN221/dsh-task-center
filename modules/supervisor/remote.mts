import { spawn } from 'node:child_process';
import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { dirname, posix } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { executionEfficiency, normalizeNativeMetrics, selectRequestEvents, type EfficiencyEvent, type ExecutionEfficiency, type NativeMetrics } from './efficiency.mjs';
import { describeFindings, sanitizeForDispatch, type SensitiveFinding } from './token-guard.mjs';
import type { ExecutionOutcome } from '../../vendor/task-board/lib/types/core/tasks.js';

/**
 * A device exactly as settings declare it: nothing is trusted until
 * {@link validMachine} has checked it, so every field stays optional here.
 */
export interface RemoteMachineSettings {
  id?: string;
  label?: string;
  sshHost?: string;
  port?: number;
  dshHome?: string;
  workspaceRoots?: string[];
  transport?: string;
  wslDistribution?: string;
  readOnly?: boolean;
}

/** A validated device: the fields the caller sends are guaranteed present. */
export interface RemoteMachine {
  id: string;
  label?: string;
  sshHost: string;
  port: number;
  dshHome: string;
  workspaceRoots: string[];
  transport?: 'ssh' | 'wsl';
  wslDistribution?: string;
  readOnly?: boolean;
}

/** Supervisor settings the remote bridge reads; every knob is optional. */
export interface RemoteSettings {
  remoteMachines?: RemoteMachineSettings[];
  remoteTimeoutMs?: number;
  remotePingTimeoutMs?: number;
  remoteListTimeoutMs?: number;
  remoteProbeBackoffMs?: number[];
  remoteWaitMs?: number;
  remoteStatePath?: string;
  sshBinary?: string;
}

/** The settings the interactive SSH budget is resolved from. */
export interface RemoteBudgetSettings {
  remoteTimeoutMs?: number;
  remotePingTimeoutMs?: number;
  remoteListTimeoutMs?: number;
}

/** The settings the probe cooldown ladder is resolved from. */
export interface RemoteProbeSettings {
  remoteProbeBackoffMs?: readonly number[];
}

/** The three layered SSH budgets, in milliseconds. */
export interface RemoteBudgets {
  actionMs: number;
  pingMs: number;
  listMs: number;
}

/** One budget's default and its clamp window. */
interface RemoteBudgetSpec {
  default: number;
  min: number;
  max: number;
}

/** A resolved cooldown ladder; the shipped policy when nothing is configured. */
export interface ProbeBackoffLadder {
  readonly stepsMs: readonly number[];
}

/** Runs one remote helper request over SSH; injected by tests. */
export type RemoteRunner = (binary: string, args: string[], input: string, timeoutMs: number) => Promise<string>;

/** Test seams: the SSH process runner and the clock the ladder advances against. */
export interface RemoteBridgeDependencies {
  execute?: RemoteRunner;
  now?: () => number;
}

/** A remote call's failure code and message, as the tool surface reports them. */
export interface RemoteCallError {
  code: string;
  message: string | undefined;
}

/** A thrown value before the fallback code is applied; anything may be thrown. */
interface ThrownError {
  code?: string;
  message?: string;
}

/** A device's probe cooldown after consecutive SSH failures. */
export interface RemoteCooldown {
  failures: number;
  cooldownMs: number;
  retryAt: string;
  remainingMs: number;
}

/** One probe attempt's verdict; a failure carries the code the panel replays. */
export type RemotePingVerdict =
  | {ok: true; durationMs: number; at: string; protocol?: number; helperLatencyMs?: number; cooled?: boolean; cooldown?: RemoteCooldown}
  | {ok: false; durationMs: number; at: string; error: RemoteCallError; cooled?: boolean; cooldown?: RemoteCooldown};

/** A session row the remote helper enumerates; only the fields the panel samples. */
export interface RemoteSessionRow {
  sessionId?: string;
  cwd?: string;
  title?: string;
  running?: boolean;
  origin?: string;
  parentSession?: string;
  projections?: {asOfSeq?: number; values?: Record<string, unknown>};
}

/** One device row as `supervisor_remote` list publishes it. */
export interface DeviceSnapshot {
  id: string;
  deviceId: string;
  label: string;
  workspaceRoots: string[];
  online: boolean;
  status: 'online' | 'offline' | 'auth-failed';
  authFailed: boolean;
  sessionsAvailable: boolean;
  sessionCount: number;
  lastSuccessfulListAt: string | null;
  sessions: RemoteSessionRow[];
  observedAt: string;
  ping: RemotePingVerdict;
  error?: RemoteCallError;
  listError?: (RemoteCallError & {at: string}) | null;
  sessionsStale?: boolean;
  probeCooldown?: RemoteCooldown;
}

/** Delivery state of one prompt against the remote DSH instance. */
export type RemoteDeliveryState = 'sending' | 'accepted' | 'unknown';

/** The status a remote task publishes in place of the board's own columns. */
export type RemoteTaskStatus = 'queued' | 'blocked' | 'running' | 'done' | 'cancelled' | 'failed';

/** One attempt recorded on a remote task. */
export interface RemoteExecutionRecord {
  id: string;
  requestId: string;
  sessionId: string;
  initiatedBy: string;
  startedAt: number;
  /** Settled instant: a native turn end is a ms epoch, an abandonment an ISO string. */
  endedAt?: number | string;
  result?: ExecutionOutcome;
  summary?: {text: string};
  reason?: string;
}

/** A dispatch the supervisor owns; persisted verbatim as the remote task ledger. */
export interface RemoteTask {
  id: string;
  title: string;
  prompt: string;
  status: RemoteTaskStatus;
  deviceId: string;
  sessionId: string;
  supervisorSessionId: string;
  requestId: string;
  createdAt: number;
  updatedAt: number;
  baselineSeq: number;
  delivery: RemoteDeliveryState;
  executions: RemoteExecutionRecord[];
  redactions?: SensitiveFinding[];
  waitUnsupported?: boolean;
  waitCursor?: number;
  lastObservedAt?: number;
  lastStaleReconcileAt?: number;
  lastWaitReason?: string;
  nativeProjection?: {values: NativeMetrics};
  nativeProjectionObservedAt?: string | null;
  efficiency?: ExecutionEfficiency;
  observationError?: RemoteCallError;
}

/** A create request's ledger entry, keyed by request id so a replay never duplicates. */
interface RemoteCreationState {
  requestId: string;
  deviceId: string;
  cwd: string;
  supervisorSessionId: string;
  sessionId: string;
  delivery: RemoteDeliveryState;
  createdAt: number;
  updatedAt: number;
  resolvedCwd?: string;
  observationError?: RemoteCallError;
}

/** The persisted remote bridge ledger. */
interface RemoteState {
  version: number;
  tasks: RemoteTask[];
  creations: RemoteCreationState[];
}

/** What a session enumeration last reported for one device, kept while a list fails. */
interface RemoteListSnapshot {
  sessions: RemoteSessionRow[];
  sessionCount: number;
  lastSuccessfulListAt: string;
}

/** A probe failure the cooldown ladder replays while the device cools down. */
interface ProbeCooldownState {
  failures: number;
  cooldownMs: number;
  retryAt: number;
  failure: RemotePingVerdict;
}

/** Options a caller may pin on a create request. */
export interface RemoteCreationOptions {
  supervisorSessionId?: string;
  requestId?: string;
}

/** A create request's answer: the session identity plus whether it was a replay. */
export interface RemoteCreationResult {
  accepted: boolean;
  requestId: string;
  deviceId: string;
  sessionId: string;
  cwd?: string;
  delivery: RemoteDeliveryState;
  duplicate?: boolean;
}

/** Options a caller may pin on a prompt request. */
export interface RemotePromptOptions {
  supervisorSessionId?: string;
  requestId?: string;
  mode?: string;
}

/** A prompt's answer: the helper payload plus the ledger identity it opened. */
export type RemotePromptResult = Record<string, unknown> & {
  accepted?: boolean;
  requestId?: string;
  taskId?: string;
  deviceId?: string;
  sessionId?: string;
  duplicate?: boolean;
  delivery?: RemoteDeliveryState;
  redactions?: SensitiveFinding[];
};

/** Bounded wait knobs; the outer SSH budget is layered above them. */
export interface RemoteWaitOptions {
  afterSeq?: number;
  maxMessages?: number;
  timeoutMs?: number;
}

/** Bounded history paging knobs. */
export interface RemoteHistoryOptions {
  maxMessages?: number;
  beforeSeq?: number;
}

/** A bounded history page the helper returns. */
export interface RemoteHistoryPage {
  records: EfficiencyEvent[];
  hasMore?: boolean;
}

/** A settled request window: the durable turn its own user message opened. */
export interface SettledRequest {
  startedSeq: number | null;
  endedSeq?: number;
  endedAt?: number;
  result?: ExecutionOutcome;
  summary?: string;
  reason?: unknown;
}

/** The remote bridge surface the supervisor tool and coordination host keep. */
export interface RemoteBridge {
  list(): Promise<DeviceSnapshot[]>;
  ping(device: string): Promise<RemotePingVerdict>;
  status(device: string, sessionId: string): Promise<unknown>;
  history(device: string, sessionId: string, options?: RemoteHistoryOptions): Promise<RemoteHistoryPage>;
  create(device: string, cwd: string | undefined, options?: RemoteCreationOptions): Promise<RemoteCreationResult>;
  prompt(device: string, sessionId: string, text: string | undefined, options?: RemotePromptOptions): Promise<RemotePromptResult>;
  wait(device: string, sessionId: string, options?: RemoteWaitOptions): Promise<unknown>;
  cancel(device: string, sessionId: string): Promise<unknown>;
  tasks(): Promise<RemoteTask[]>;
}
export class RemoteBridgeError extends Error {
  /** Stable code the tool surface reports; the message stays human text. */
  declare readonly code: string;
  /** SSH exit status when the failure came from the child process. */
  declare exitCode?: number | null;
  constructor(code: string, message: string) { super(message); this.name = 'RemoteBridgeError'; this.code = code; }
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** A thrown value is Error-shaped at this boundary; the code may still be absent. */
const coded = (error: unknown): ThrownError => error as ThrownError;

/**
 * Layered SSH budgets. The helper owns an inner RPC budget per action, so an
 * outer budget below it silently converts a slow-but-healthy device into a
 * failed call. `session/list` is the expensive one: remote-helper.py allows it
 * 45s, which is why the list budget has 50s as its floor and 60s as its
 * default, independent of the interactive `remoteTimeoutMs` knob.
 */
export const REMOTE_BUDGETS = Object.freeze({
  action: Object.freeze({default: 25000, min: 5000, max: 45000}),
  ping: Object.freeze({default: 7000, min: 6000, max: 8000}),
  list: Object.freeze({default: 60000, min: 50000, max: 180000}),
});

/**
 * A task still queued or blocked after this long has an unknown outcome. Its
 * original history is reconciled slowly instead of keeping a long-lived wait
 * connection open on every panel poll.
 */
export const REMOTE_TASK_STALE_MS = 24 * 60 * 60 * 1000;

/** Minimum interval between history reconciliations for a stale task. */
export const REMOTE_TASK_STALE_RECONCILE_MS = 5 * 60 * 1000;

/**
 * Concurrent task refreshes. The panel polls periodically, so this is also the
 * upper bound on the SSH fan-out one poll can create.
 */
export const REMOTE_REFRESH_CONCURRENCY = 4;

const configuredNumber = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** Resolve the three independent budgets from settings; each is clamped on its own. */
export function resolveRemoteBudgets(settings: RemoteBudgetSettings = {}): RemoteBudgets {
  const budget = (spec: RemoteBudgetSpec, value: unknown): number => clamp(configuredNumber(value) ?? spec.default, spec.min, spec.max);
  return Object.freeze({
    actionMs: budget(REMOTE_BUDGETS.action, settings.remoteTimeoutMs),
    pingMs: budget(REMOTE_BUDGETS.ping, settings.remotePingTimeoutMs),
    listMs: budget(REMOTE_BUDGETS.list, settings.remoteListTimeoutMs),
  });
}

/**
 * Per-device probe backoff.
 *
 * A reachable device reuses the system ControlMaster socket, so its probe is one
 * cheap round trip. A device that cannot be reached never keeps a master: every
 * probe is a fresh SSH handshake, and retrying it on the normal cadence turns
 * one dead device into an unbroken stream of new connections — three devices at
 * once, which is exactly what a remote side may classify as connection flooding.
 * Consecutive probe failures therefore escalate the wait (30s → 60s → 120s →
 * 300s → 600s, then the last step repeats); the first success resets the ladder
 * so a recovered device returns to the normal poll cadence immediately.
 */
export const REMOTE_PROBE_BACKOFF = Object.freeze({
  stepsMs: Object.freeze([30000, 60000, 120000, 300000, 600000]),
  minStepMs: 1000,
  maxStepMs: 600000,
  maxSteps: 8,
});

/**
 * Resolve the cooldown ladder from settings (`remoteProbeBackoffMs`, an array of
 * increasing waits in ms). An absent, empty or entirely out-of-range ladder is
 * the default: a device must never be retried faster than the shipped policy.
 * @param settings - supervisor settings.
 * @returns a frozen ladder used by the probe state machine.
 */
export function resolveProbeBackoff(settings: RemoteProbeSettings = {}): ProbeBackoffLadder {
  const configured: readonly number[] = Array.isArray(settings.remoteProbeBackoffMs) ? settings.remoteProbeBackoffMs : [];
  const steps = configured
    .filter(value => configuredNumber(value) !== undefined && value >= REMOTE_PROBE_BACKOFF.minStepMs && value <= REMOTE_PROBE_BACKOFF.maxStepMs)
    .map(value => Math.round(value))
    .slice(0, REMOTE_PROBE_BACKOFF.maxSteps);
  return steps.length ? Object.freeze({stepsMs: Object.freeze(steps)}) : REMOTE_PROBE_BACKOFF;
}

// Only used to classify an SSH failure; the text is never returned or persisted.
const SSH_AUTH_FAILURE = /permission denied|authentication failed|no such identity|host key verification failed|too many authentication failures/i;

function execute(binary: string, args: string[], input: string, timeoutMs: number): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', size = 0, finished = false, stderrHead = '';
    const finish = (error: RemoteBridgeError | null) => { if (finished) return; finished = true; clearTimeout(timer); error ? reject(error) : resolve(output); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(new RemoteBridgeError('timeout', 'Remote device request timed out')); }, timeoutMs);
    child.stdout.on('data', (data: Buffer) => { size += data.length; if (size > 25 * 1024 * 1024) { child.kill('SIGKILL'); finish(new RemoteBridgeError('response_limit', 'Remote response is too large')); } else output += data; });
    // SSH diagnostics can carry credentials, so keep a bounded head only for
    // classifying auth failures and never include it in an error message.
    child.stderr.on('data', (data: Buffer) => { if (stderrHead.length < 4096) stderrHead += data.toString('utf8'); });
    child.once('error', () => finish(new RemoteBridgeError('unavailable', 'SSH process could not start')));
    child.once('close', (code: number | null) => {
      if (code === 0) return finish(null);
      const authFailure = code === 255 && SSH_AUTH_FAILURE.test(stderrHead);
      const error = new RemoteBridgeError(authFailure ? 'ssh_auth' : 'unavailable', authFailure ? 'SSH authentication failed' : 'SSH connection failed');
      error.exitCode = code;
      finish(error);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

function validMachine(machine: RemoteMachineSettings): Readonly<RemoteMachine> {
  if (!machine || !/^[a-zA-Z0-9_-]{1,64}$/.test(machine.id || '') || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(machine.sshHost || '')) throw new RemoteBridgeError('configuration', 'Device id and SSH alias must be simple names');
  if (typeof machine.port !== 'number' || !Number.isInteger(machine.port) || machine.port < 1 || machine.port > 65535 || typeof machine.dshHome !== 'string' || !machine.dshHome.startsWith('/')) throw new RemoteBridgeError('configuration', 'Device port and absolute DSH home are required');
  if (!Array.isArray(machine.workspaceRoots) || !machine.workspaceRoots.length || machine.workspaceRoots.some(root => typeof root !== 'string' || !root.startsWith('/') || posix.normalize(root) === '/')) throw new RemoteBridgeError('configuration', 'A bounded workspace allowlist is required');
  if (!['ssh', 'wsl'].includes(machine.transport || 'ssh')) throw new RemoteBridgeError('configuration', 'Device transport must be ssh or wsl');
  if (machine.transport === 'wsl' && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(machine.wslDistribution || '')) throw new RemoteBridgeError('configuration', 'WSL distribution must be a simple name');
  // Every field read below was validated above; the frozen copy is the only
  // construction path, so the assertion is the validated shape.
  return Object.freeze({ ...machine }) as Readonly<RemoteMachine>;
}

function creationSessionId(device: string, owner: string, requestId: string): string {
  const digest = createHash('sha256').update(JSON.stringify([device, owner, requestId])).digest('hex');
  return `session-${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

const textParts = (event: EfficiencyEvent | undefined): string => (event?.data?.message?.content || event?.data?.content || []).filter(part => part?.type === 'text').map(part => part.text).join('\n');

/** `turn/end` names its outcome under `data.reason.kind`; anything else stays opaque. */
const reasonKind = (data: EfficiencyEvent['data']): unknown => data ? (data.reason as {kind?: unknown} | undefined)?.kind : undefined;

/** Match completion only after this request's durable user message, never an older turn. */
export function settledRequest(records: EfficiencyEvent[], requestId: string, afterSeq = -1): SettledRequest {
  const events = records.map(record => record.event || record).filter((event): event is EfficiencyEvent & {seq: number} => typeof event.seq === 'number' && event.seq > afterSeq).sort((a, b) => a.seq - b.seq);
  let start = -1, summary = '';
  for (const event of events) {
    if (event.type === 'user/message' && event.data?.source?.rpcId === requestId) start = event.seq;
    if (start < 0) continue;
    if (event.type === 'assistant/message') { const text = textParts(event); if (text) summary = text; }
    if (event.type === 'turn/end') {
      const reason = reasonKind(event.data);
      // The helper always stamps `time`; a record without one is read as "now", as before.
      return { startedSeq: start, endedSeq: event.seq, endedAt: (event.time as number) || Date.now(), result: reason === 'completed' ? 'succeeded' : (['cancelled', 'interrupted', 'aborted'] as readonly unknown[]).includes(reason) ? 'cancelled' : 'failed', summary: summary.slice(0, 6000), reason };
    }
  }
  return { startedSeq: start < 0 ? null : start };
}

export function createRemoteBridge(settings: RemoteSettings = {}, dependencies: RemoteBridgeDependencies = {}): RemoteBridge {
  const machines: Readonly<RemoteMachine>[] = (settings.remoteMachines || []).map(validMachine);
  if (new Set(machines.map(machine => machine.id)).size !== machines.length) throw new RemoteBridgeError('configuration', 'Device ids must be unique');
  const runner: RemoteRunner = dependencies.execute || execute;
  const budgets = resolveRemoteBudgets(settings);
  const timeoutMs = budgets.actionMs;
  const waitMs = Math.min(60000, Math.max(5000, settings.remoteWaitMs || 60000));
  // Last successful enumeration per device: a slow or failed list must mark the
  // snapshot stale instead of erasing the device or claiming it is offline.
  const lastList = new Map<string, RemoteListSnapshot>();
  const backoff = resolveProbeBackoff(settings);
  // Injectable clock: the cooldown ladder is a state machine over time, so tests
  // advance it instead of sleeping.
  const clock: () => number = typeof dependencies.now === 'function' ? dependencies.now : Date.now;
  // Per-device probe state: consecutive failures, the instant the next SSH
  // attempt is allowed, and the failure to replay while cooling down.
  const probeState = new Map<string, ProbeCooldownState>();
  const probeInFlight = new Map<string, Promise<RemotePingVerdict>>();
  const listInFlight = new Map<string, Promise<DeviceSnapshot>>();
  let tasksInFlight: Promise<void> | null = null;
  const statePath = settings.remoteStatePath;
  let state: RemoteState = { version: 1, tasks: [], creations: [] }, loadPromise: Promise<void> | undefined, writeChain: Promise<void> = Promise.resolve();
  const helper = readFile(new URL('./remote-helper.py', import.meta.url), 'utf8');
  const load = (): Promise<void> => loadPromise ??= (async () => {
    if (!statePath) return;
    try {
      // A document written before the creation ledger existed has no `creations`
      // field; it is validated as absent and normalized to an empty ledger.
      const data = JSON.parse(await readFile(statePath, 'utf8')) as Partial<RemoteState>;
      if (data.version !== 1 || !Array.isArray(data.tasks) || data.tasks.some(task => !task?.id || !task.requestId || !Array.isArray(task.executions) || !task.executions.length)) throw new Error('invalid');
      if (data.creations !== undefined && (!Array.isArray(data.creations) || data.creations.some(item => !item?.requestId || !item.sessionId || !item.deviceId || !item.cwd || !item.supervisorSessionId))) throw new Error('invalid');
      state = {...data, version: 1, tasks: data.tasks, creations: data.creations ?? []};
      // A process restart cannot tell whether an in-flight request reached DSH.
      for (const task of state.tasks) if (task.delivery === 'sending') task.delivery = 'unknown';
      for (const item of state.creations) if (item.delivery === 'sending') item.delivery = 'unknown';
    } catch (error) { if (coded(error).code !== 'ENOENT') throw new RemoteBridgeError('state_invalid', 'Remote task state cannot be read'); }
  })();
  const save = async (): Promise<void> => {
    if (!statePath) throw new RemoteBridgeError('configuration', 'remoteStatePath is required before sending a prompt');
    const snapshot = JSON.stringify(state, null, 2) + '\n';
    writeChain = writeChain.catch(() => {}).then(async () => { await mkdir(dirname(statePath), { recursive: true, mode: 0o700 }); const temp = `${statePath}.${randomUUID()}.tmp`; await writeFile(temp, snapshot, { mode: 0o600 }); await rename(temp, statePath); });
    return writeChain;
  };
  const machineOf = (id: string): Readonly<RemoteMachine> => { const machine = machines.find(item => item.id === id); if (!machine) throw new RemoteBridgeError('device_not_allowed', 'Device is not configured'); return machine; };
  async function call<T = unknown>(device: string, action: string, payload: Record<string, unknown> = {}, requestTimeoutMs: number = timeoutMs): Promise<T> {
    const machine = machineOf(device);
    const encoded = Buffer.from(JSON.stringify({ machine, action, ...payload })).toString('base64');
    const input = `import base64,json\nREQUEST=json.loads(base64.b64decode('${encoded}'))\n` + await helper;
    const command = machine.transport === 'wsl' ? `wsl.exe -d ${machine.wslDistribution} --exec python3 -` : 'python3 -';
    const raw = await runner(settings.sshBinary || 'ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ConnectionAttempts=1', machine.sshHost, command], input, requestTimeoutMs);
    let response: {ok?: boolean; error?: {code?: string; message?: string}; value?: T}; try { response = JSON.parse(raw); } catch { throw new RemoteBridgeError('protocol', 'Remote helper returned an invalid response'); }
    if (!response.ok) throw new RemoteBridgeError(response.error?.code || 'remote_error', response.error?.message || 'Remote call failed');
    // The helper's JSON is the external contract; every caller names the fields it
    // reads and the runtime checks below still decide what it may believe.
    return response.value as T;
  }
  const identityOf = (machine: Readonly<RemoteMachine>) => ({id: machine.id, deviceId: machine.id, label: machine.label || machine.id, workspaceRoots: [...machine.workspaceRoots]});
  const isoNow = (): string => new Date().toISOString();
  /**
   * Liveness probe: SSH + authenticated remote DSH loopback only.
   * Deliberately does not enumerate sessions, so it stays inside the 6-8s budget.
   *
   * At most one probe per device is in flight, and a device inside its cooldown
   * is answered from the recorded failure without opening another connection.
   */
  async function probe(machine: Readonly<RemoteMachine>): Promise<RemotePingVerdict> {
    const running = probeInFlight.get(machine.id);
    if (running) return running;
    const cooling = probeState.get(machine.id);
    const askedAt = clock();
    if (cooling && askedAt < cooling.retryAt) return coolingVerdict(cooling, askedAt);
    const pending = probeDevice(machine).finally(() => probeInFlight.delete(machine.id));
    probeInFlight.set(machine.id, pending);
    return pending;
  }
  /**
   * Replay the last failure while the device cools down. The verdict (offline,
   * the recorded error) is unchanged; only the next attempt is deferred, so the
   * panel keeps showing the reason it already had instead of a blank row.
   */
  function coolingVerdict(cooling: ProbeCooldownState, at: number): RemotePingVerdict {
    return {...cooling.failure, cooled: true,
      cooldown: {failures: cooling.failures, cooldownMs: cooling.cooldownMs,
        retryAt: new Date(cooling.retryAt).toISOString(), remainingMs: Math.max(0, cooling.retryAt - at)}};
  }
  /** One SSH attempt: record the failure and move the device down the ladder. */
  async function probeDevice(machine: Readonly<RemoteMachine>): Promise<RemotePingVerdict> {
    const startedAt = clock();
    try {
      const value = await call<{protocol?: number; latencyMs?: number}>(machine.id, 'ping', {}, budgets.pingMs);
      // A single success is proof the device is back: reset to the normal cadence.
      probeState.delete(machine.id);
      return {ok: true, durationMs: clock() - startedAt, at: isoNow(),
        ...(Number.isInteger(value?.protocol) ? {protocol: value.protocol} : {}),
        ...(Number.isInteger(value?.latencyMs) ? {helperLatencyMs: value.latencyMs} : {})};
    } catch (error) {
      const cause = coded(error);
      const failure: RemotePingVerdict = {ok: false, durationMs: clock() - startedAt, at: isoNow(), error: {code: cause.code || 'unavailable', message: cause.message}};
      const failures = (probeState.get(machine.id)?.failures || 0) + 1;
      const steps = backoff.stepsMs;
      const cooldownMs = steps[Math.min(failures - 1, steps.length - 1)];
      const retryAt = clock() + cooldownMs;
      probeState.set(machine.id, {failures, cooldownMs, retryAt, failure});
      // The row carries the cooldown even on the attempt that opened it, so a
      // panel can say when the next probe is allowed without waiting for a replay.
      return {...failure, cooldown: {failures, cooldownMs, retryAt: new Date(retryAt).toISOString(), remainingMs: cooldownMs}};
    }
  }
  /**
   * `online` comes from `ping` alone. A list failure keeps the device online,
   * reports `sessionsAvailable:false` plus a bounded `listError`, and retains
   * the last successful enumeration as explicitly stale data.
   */
  async function listDevice(machine: Readonly<RemoteMachine>): Promise<DeviceSnapshot> {
    // One refresh per device in flight: a second caller shares it instead of
    // opening a duplicate SSH connection to a device that is already slow.
    const running = listInFlight.get(machine.id);
    if (running) return running;
    const pending = listDeviceOnce(machine).finally(() => listInFlight.delete(machine.id));
    listInFlight.set(machine.id, pending);
    return pending;
  }
  async function listDeviceOnce(machine: Readonly<RemoteMachine>): Promise<DeviceSnapshot> {
    const identity = identityOf(machine);
    const observedAt = isoNow();
    const ping = await probe(machine);
    const cached = lastList.get(machine.id) || null;
    if (!ping.ok) {
      const authFailed = ping.error.code === 'authentication' || ping.error.code === 'ssh_auth';
      return {...identity, online: false, status: authFailed ? 'auth-failed' : 'offline', authFailed,
        sessionsAvailable: false, sessionCount: cached?.sessionCount ?? 0,
        lastSuccessfulListAt: cached?.lastSuccessfulListAt ?? null, sessions: [], observedAt, ping, error: ping.error,
        ...(ping.cooldown ? {probeCooldown: ping.cooldown} : {})};
    }
    try {
      const value = await call<{sessions?: RemoteSessionRow[]; observedAt?: string}>(machine.id, 'list', {}, budgets.listMs);
      const sessions = Array.isArray(value?.sessions) ? value.sessions : [];
      const listedAt = typeof value?.observedAt === 'string' ? value.observedAt : isoNow();
      lastList.set(machine.id, {sessions, sessionCount: sessions.length, lastSuccessfulListAt: listedAt});
      return {...identity, online: true, status: 'online', authFailed: false, sessionsAvailable: true,
        sessionCount: sessions.length, lastSuccessfulListAt: listedAt, listError: null, sessionsStale: false,
        sessions, observedAt: listedAt, ping};
    } catch (error) {
      const cause = coded(error);
      const listError = {code: cause.code || 'unavailable', message: cause.message, at: isoNow()};
      return {...identity, online: true, status: 'online', authFailed: false, sessionsAvailable: false,
        sessionCount: cached?.sessionCount ?? 0, lastSuccessfulListAt: cached?.lastSuccessfulListAt ?? null,
        listError, sessionsStale: Boolean(cached), sessions: cached?.sessions ?? [], observedAt, ping};
    }
  }
  async function list(): Promise<DeviceSnapshot[]> { return Promise.all(machines.map(machine => listDevice(machine))); }
  async function history(device: string, sessionId: string, options: RemoteHistoryOptions = {}): Promise<RemoteHistoryPage> { return call(device, 'history', { sessionId, ...options }); }
  const terminalStatus = (status: RemoteTaskStatus): boolean => status === 'done' || status === 'cancelled' || status === 'failed';
  const staleUnknown = (idleSince: number): RemoteCallError => ({
    code: 'status_unknown',
    message: `Remote execution status is unknown: no progress since ${new Date(idleSince).toISOString()}; reconciling the original history`,
  });
  /**
   * Stale queued/blocked tasks no longer have a terminal outcome guessed for
   * them. Their status stays unknown until the exact original history reports
   * an outcome, and reconciliation is throttled to avoid polling SSH forever.
   */
  function staleIdleSince(task: RemoteTask, now: number = clock()): number | null {
    if (task.executions[0].endedAt || task.status === 'running' || terminalStatus(task.status)) return null;
    const idleSince = Math.max(task.updatedAt || 0, task.createdAt || 0);
    if (!idleSince || now - idleSince < REMOTE_TASK_STALE_MS) return null;
    return idleSince;
  }
  async function refreshTask(task: RemoteTask): Promise<void> {
    if (task.executions[0].endedAt || terminalStatus(task.status)) return;
    const now = clock();
    const idleSince = staleIdleSince(task, now);
    if (idleSince !== null) {
      const lastReconcile = task.lastStaleReconcileAt;
      if (typeof lastReconcile === 'number' && now - lastReconcile < REMOTE_TASK_STALE_RECONCILE_MS) {
        task.observationError ??= staleUnknown(idleSince);
        return;
      }
      task.lastStaleReconcileAt = now;
      task.observationError = staleUnknown(idleSince);
    }
    try {
      if (idleSince === null && task.waitUnsupported !== true) {
        try {
          const cursor = typeof task.waitCursor === 'number' && Number.isInteger(task.waitCursor) ? task.waitCursor : task.baselineSeq;
          const waited = await call<{reason?: string; running?: boolean; cursor?: number}>(task.deviceId, 'wait', {
            sessionId: task.sessionId,
            ...(Number.isInteger(cursor) && cursor >= 0 ? { afterSeq: cursor } : {}),
            maxMessages: 200,
            timeoutMs: waitMs,
          }, waitMs + 10000);
          task.lastObservedAt = Date.now();
          task.lastWaitReason = waited?.reason || 'unknown';
          if (Number.isInteger(waited?.cursor)) task.waitCursor = waited.cursor;
          delete task.observationError;
          if (waited?.running === true) {
            task.status = waited?.reason === 'input-required' ? 'blocked' : 'running';
            task.updatedAt = task.lastObservedAt;
            return;
          }
        } catch (error) {
          const cause = coded(error);
          if (cause.code === 'http_error' || cause.code === 'method_unavailable') {
            task.waitUnsupported = true;
          } else {
            throw error;
          }
        }
      }
      let page = await history(task.deviceId, task.sessionId, { maxMessages: 200 });
      let records = [...page.records];
      // Bounded backwards paging is necessary for long turns with many tool events.
      for (let i = 0; i < 5 && page.hasMore && !records.some(record => record.event?.type === 'user/message' && record.event?.data?.source?.rpcId === task.requestId); i++) {
        const beforeSeq = Math.min(...page.records.map(record => record.event?.seq).filter((seq): seq is number => Number.isFinite(seq)));
        if (!Number.isFinite(beforeSeq) || beforeSeq <= task.baselineSeq) break;
        page = await history(task.deviceId, task.sessionId, { maxMessages: 200, beforeSeq }); records.unshift(...page.records);
      }
      const outcome = settledRequest(records, task.requestId, task.baselineSeq);
       const targetEvents = selectRequestEvents(records, task.requestId, task.baselineSeq);
       task.efficiency = executionEfficiency(targetEvents, {projection: task.nativeProjection,
         observedAt: task.nativeProjectionObservedAt, now: Date.now()});
      task.lastObservedAt = Date.now(); delete task.observationError;
      const previousStatus = task.status;
      if (outcome.startedSeq !== null) task.delivery = 'accepted';
      if (outcome.endedAt) { Object.assign(task.executions[0], { endedAt: outcome.endedAt, result: outcome.result, summary: { text: outcome.summary }, reason: outcome.reason }); task.status = outcome.result === 'succeeded' ? 'done' : outcome.result === 'cancelled' ? 'cancelled' : 'failed'; }
      else {
        task.status = outcome.startedSeq !== null ? 'running' : task.delivery === 'unknown' ? 'blocked' : 'queued';
        if (idleSince !== null && outcome.startedSeq === null) task.observationError = staleUnknown(idleSince);
      }
      if (previousStatus !== task.status) task.updatedAt = Date.now();
    } catch (error) { const cause = coded(error); task.observationError = { code: cause.code || 'unavailable', message: cause.message }; }
  }
  return {
    list,
    // An explicit probe goes through the same per-device guard, so a caller
    // cannot bypass a device's cooldown with an extra connection attempt.
    ping: device => probe(machineOf(device)),
    status: (device, sessionId) => call(device, 'status', { sessionId }),
    history,
    async create(device, cwd, options = {}) {
      const machine = machineOf(device); if (machine.readOnly) throw new RemoteBridgeError('read_only', 'This device permits observation only');
      if (typeof cwd !== 'string' || !cwd.startsWith('/') || cwd.includes('\0') || !machine.workspaceRoots.some(root => posix.normalize(cwd) === posix.normalize(root) || posix.normalize(cwd).startsWith(posix.normalize(root).replace(/\/$/, '') + '/'))) throw new RemoteBridgeError('workspace_not_allowed', 'New sessions require an allowlisted absolute workspace');
      if (!options.supervisorSessionId) throw new RemoteBridgeError('supervisor_required', 'A supervisor session is required');
      const supervisorSessionId = options.supervisorSessionId;
      const requestId = options.requestId || `supervisor-create-${randomUUID()}`;
      if (typeof requestId !== 'string' || !requestId || requestId.length > 200) throw new RemoteBridgeError('invalid_request_id', 'Create request id must contain 1 to 200 characters');
      await load();
      const prior = state.creations.find(item => item.requestId === requestId);
      if (prior && (prior.deviceId !== device || prior.cwd !== cwd || prior.supervisorSessionId !== supervisorSessionId)) throw new RemoteBridgeError('request_conflict', 'Request id belongs to another session creation');
      const resultOf = (item: RemoteCreationState): RemoteCreationResult => ({ accepted: item.delivery === 'accepted', requestId, deviceId: device, sessionId: item.sessionId, cwd: item.cwd, delivery: item.delivery });
      if (prior) {
        if (prior.delivery === 'unknown') {
          // A read can reconcile an ambiguous create, but never creates a replacement.
          try {
            const found = await call<{session?: {sessionId?: string; cwd?: string}}>(device, 'status', { sessionId: prior.sessionId, expectedCwd: prior.cwd });
            if (found.session?.sessionId === prior.sessionId) { prior.delivery = 'accepted'; prior.resolvedCwd = found.session.cwd; prior.updatedAt = Date.now(); await save(); }
          } catch (error) { const cause = coded(error); prior.observationError = { code: cause.code || 'unavailable', message: cause.message }; await save(); }
        }
        return { ...resultOf(prior), duplicate: true };
      }
      const createdAt = Date.now();
      const item: RemoteCreationState = { requestId, deviceId: device, cwd, supervisorSessionId, sessionId: creationSessionId(device, supervisorSessionId, requestId), delivery: 'sending', createdAt, updatedAt: createdAt };
      state.creations.push(item); await save();
      try {
        const result = await call<{sessionId?: string; cwd?: string}>(device, 'create', { sessionId: item.sessionId, cwd });
        if (result.sessionId !== item.sessionId) throw new RemoteBridgeError('session_identity', 'Remote DSH returned a different session identity; reconcile before continuing');
        item.delivery = 'accepted'; item.resolvedCwd = result.cwd; item.updatedAt = Date.now(); await save();
        return { ...resultOf(item), cwd: result.cwd };
      } catch (error) { const cause = coded(error); item.delivery = 'unknown'; item.updatedAt = Date.now(); item.observationError = { code: cause.code || 'unavailable', message: cause.message }; await save(); throw error; }
    },
    async prompt(device, sessionId, text, options = {}) {
      const machine = machineOf(device); if (machine.readOnly) throw new RemoteBridgeError('read_only', 'This device permits observation only');
      if (typeof text !== 'string' || !text.trim() || text.length > 20000) throw new RemoteBridgeError('invalid_prompt', 'Prompt must contain 1 to 20000 characters');
      // Credentials already loaded in this process are masked before the text is
      // persisted or sent; an unresolved placeholder is refused instead.
      const guarded = sanitizeForDispatch(text.trim());
      if (guarded.blocked) throw new RemoteBridgeError('placeholder_in_prompt', `Prompt contains an unresolved template placeholder (${describeFindings(guarded.findings)}); substitute the real content first`);
      const safeText = guarded.redacted;
      if (!safeText) throw new RemoteBridgeError('invalid_prompt', 'Prompt must contain 1 to 20000 characters');
      if (!options.supervisorSessionId) throw new RemoteBridgeError('supervisor_required', 'A supervisor session is required for automatic completion feedback');
      const supervisorSessionId = options.supervisorSessionId;
      await load();
      const requestId = options.requestId || `supervisor-${randomUUID()}`;
      if (typeof requestId !== 'string' || !requestId || requestId.length > 200) throw new RemoteBridgeError('invalid_request_id', 'Prompt request id must contain 1 to 200 characters');
      if (!['queue', 'steer'].includes(options.mode || 'queue')) throw new RemoteBridgeError('invalid_mode', 'Prompt mode must be queue or steer');
      const priorResult = (): RemotePromptResult | null => {
        const prior = state.tasks.find(task => task.requestId === requestId);
        if (!prior) return null;
        if (prior.deviceId !== device || prior.sessionId !== sessionId || prior.prompt !== safeText || prior.supervisorSessionId !== supervisorSessionId) throw new RemoteBridgeError('request_conflict', 'Request id belongs to another instruction');
        return { accepted: prior.delivery === 'accepted', requestId, taskId: prior.id, duplicate: true, delivery: prior.delivery };
      };
      const prior = priorResult(); if (prior) return prior;
      const before = await call<{session?: {projections?: {asOfSeq?: number}}}>(device, 'status', { sessionId });
      const concurrent = priorResult(); if (concurrent) return concurrent;
      const createdAt = Date.now();
      const native = normalizeNativeMetrics(before.session?.projections, new Date(createdAt).toISOString(), createdAt);
       const task: RemoteTask = { id: `remote:${device}:${requestId}`,  title: safeText.split('\n')[0].slice(0, 90), prompt: safeText, ...(guarded.findings.length ? {redactions: guarded.findings} : {}), status: 'queued', deviceId: device, sessionId, supervisorSessionId: supervisorSessionId, requestId, createdAt, updatedAt: createdAt, baselineSeq: before.session?.projections?.asOfSeq ?? -1, nativeProjection: {values: native.metrics}, nativeProjectionObservedAt: native.observedAt, delivery: 'sending', executions: [{ id: requestId, requestId, sessionId, initiatedBy: supervisorSessionId, startedAt: createdAt }] };
      state.tasks.push(task); await save();
      try { const result = await call<Record<string, unknown>>(device, 'prompt', { sessionId, text: safeText, requestId, mode: options.mode || 'queue' }); task.delivery = 'accepted'; await save(); return { ...result, taskId: task.id, deviceId: device, sessionId, ...(guarded.findings.length ? {redactions: guarded.findings} : {}) }; }
      catch (error) { const cause = coded(error); task.delivery = 'unknown'; task.status = 'blocked'; task.updatedAt = Date.now(); task.observationError = { code: cause.code || 'unavailable', message: cause.message }; await save(); throw error; }
    },
    wait: (device, sessionId, options = {}) => call(device, 'wait', {
      sessionId, afterSeq: options.afterSeq, maxMessages: options.maxMessages,
      timeoutMs: Math.min(60000, Math.max(1000, options.timeoutMs || waitMs)),
    }, Math.max(timeoutMs, Math.min(70000, (options.timeoutMs || waitMs) + 10000))),
    async cancel(device, sessionId) { machineOf(device); return call(device, 'cancel', { sessionId }); },
    async tasks(): Promise<RemoteTask[]> {
      // Overlapping panel polls used to multiply the per-task SSH fan-out, so a
      // refresh already in flight is shared instead of started again; the fan-out
      // itself is pooled to REMOTE_REFRESH_CONCURRENCY.
      tasksInFlight ??= (async () => {
        await load();
        const active = state.tasks.filter(task => !task.executions[0].endedAt);
        const queue = [...active];
        const worker = async () => { while (queue.length) { const next = queue.shift(); if (next) await refreshTask(next); } };
        await Promise.all(Array.from({length: Math.min(REMOTE_REFRESH_CONCURRENCY, queue.length)}, worker));
        if (active.length) await save();
      })().finally(() => { tasksInFlight = null; });
      await tasksInFlight;
      return structuredClone(state.tasks);
    },
  };
}
