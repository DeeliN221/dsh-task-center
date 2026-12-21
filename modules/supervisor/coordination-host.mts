import type {ArtifactVerificationRequest, CoordinationRemoteAdapter, CoordinationSnapshot, CoordinationState,
  DeviceObservation, FenceRequest, RemoteExecutionRecord, RemoteLiveState, RemoteSession, RemoteStatusEnvelope, RemoteTaskRecord} from './coordination.mjs';

/**
 * Task-center adapters for the ported coordination core.
 *
 * Everything here is a boundary: the board snapshot, the native session gateway
 * and the remote bridge all hand over untyped values, so each one is named by the
 * minimal shape this module actually reads and re-checked field by field on use.
 */

const copy = <T,>(value: T): T => structuredClone(value);
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const shortText = (value: unknown, max = 200): string | undefined => typeof value === 'string' ? value.slice(0, max) : undefined;
const finite = (value: unknown): value is number => Number.isFinite(value);
const count = (value: unknown): value is number => Number.isInteger(value);
/** A bridge timestamp is either an epoch number or an ISO string; anything else stays NaN. */
const timestamp = (value: unknown): number => finite(value) ? value : typeof value === 'string' ? Date.parse(value) : NaN;
/** Narrow an optional array without widening its elements to `any` the way Array.isArray does. */
const isList = <T,>(value: readonly T[] | undefined): value is T[] => Array.isArray(value);
/** An optional list, or an empty one: the element type stays visible to `.map`/`.some`. */
const listOf = <T,>(value: readonly T[] | undefined): T[] => isList(value) ? value : [];
const STATES = ['pending', 'running', 'unknown', 'failed', 'awaiting_acceptance', 'accepted'];
const MAX_SUMMARY_CLAIMS = 50;
const MAX_SUMMARY_SCOPES = 20;
const MAX_READY = 50;
const MAX_LOCAL_SESSIONS = 2000;

/** A ready task as the summary publishes it: identity, order weight, unblocked count. */
export interface SummaryReadyRow {id: string | undefined; priority: number | undefined; downstream: number | undefined}
/** One claimed scope as the summary publishes it: bounded text only. */
export interface SummaryWriteClaim {
  taskId: string | undefined;
  state: CoordinationState;
  claim: 'execution' | 'reservation';
  scopes: {resource: string | undefined; path: string | undefined}[];
}
/** One paused task as the summary publishes it: bounded identity and correction. */
export interface SummarySupervisionHold {
  taskId: string | undefined;
  reason: string | undefined;
  at: number | undefined;
  to: string | null;
  correction: string | undefined;
}
/** The bounded panel projection of the coordination ledger. */
export interface CoordinationSummary {
  enabled: boolean;
  status: 'disabled' | 'unknown' | 'ready';
  statePath: string | undefined;
  error: string | undefined;
  counts: Record<string, number>;
  ready: SummaryReadyRow[];
  writeClaims: SummaryWriteClaim[];
  supervision: {paused: number; holds: SummarySupervisionHold[]};
  autoExecution: false;
  dispatchesExecution: false;
  observationFreshness: string;
}

/**
 * Read-only projection of the coordination snapshot. The task-center state and
 * panel payloads keep their existing keys; this projection is the only new one
 * and it is bounded, so a large ledger cannot bloat every poll.
 */
export function summarizeCoordination(snapshot: CoordinationSnapshot | null,
  {statePath, error, enabled = true}: {statePath?: string; error?: string; enabled?: boolean} = {}): CoordinationSummary {
  const tasks = snapshot && Array.isArray(snapshot.tasks) ? snapshot.tasks : [];
  const counts: Record<string, number> = Object.fromEntries([...STATES, 'total'].map((state): [string, number] => [state, 0]));
  counts.total = tasks.length;
  for (const task of tasks) if (STATES.includes(task?.state)) counts[task.state] += 1;
  const writeClaims = tasks.filter(task => (task?.execution || task?.writeReservation) && !task?.writeRelease && Array.isArray(task?.writeScopes) && task.writeScopes.length)
    .slice(0, MAX_SUMMARY_CLAIMS).map((task): SummaryWriteClaim => ({taskId: shortText(task.id), state: task.state,
      claim: task.execution ? 'execution' : 'reservation',
      scopes: task.writeScopes.slice(0, MAX_SUMMARY_SCOPES).map(scope => ({resource: shortText(scope?.resource, 120), path: shortText(scope?.path, 300)}))}));
  const ready = (snapshot && Array.isArray(snapshot.ready) ? snapshot.ready : []).slice(0, MAX_READY)
    .map((row): SummaryReadyRow => ({id: shortText(row?.id), priority: row?.priority, downstream: row?.downstream}));
  const held = tasks.filter(task => task?.supervision?.hold);
  const supervision = {paused: held.length, holds: held.slice(0, MAX_READY).map((task): SummarySupervisionHold => {
    const hold = task.supervision!.hold!;
    return {taskId: shortText(task.id), reason: shortText(hold.reason, 40), at: hold.handoff?.at, to: hold.handoff?.to ?? null, correction: shortText(hold.correction, 300)};
  })};
  return {enabled, status: enabled === false ? 'disabled' : error ? 'unknown' : 'ready',
    statePath: shortText(statePath, 300), error: shortText(error, 500), counts, ready, writeClaims, supervision,
    autoExecution: false, dispatchesExecution: false, observationFreshness: 'historical; reconcile for a fresh sample'};
}

/** A remote device row as the bridge reports it; only these fields are read. */
export interface RemoteDeviceRow {
  deviceId?: string;
  id?: string;
  device?: string;
  online?: unknown;
  observedAt?: unknown;
  sessions?: readonly unknown[];
}

/** Host-injected device samples: device name, liveness and the optional per-device capabilities. */
export interface DeviceProjectionOptions {
  localDevice?: string;
  localOnline?: boolean;
  localObservedAt?: number | null;
  localSessions?: readonly unknown[];
  remoteState?: readonly RemoteDeviceRow[];
  capabilities?: Record<string, string[]>;
}

/**
 * Host-injected device samples only. Callers never declare capacity, accounts or
 * routes, so every missing observation stays an explicit refusal.
 */
export function projectDevices({localDevice, localOnline = false, localObservedAt = null, localSessions = [],
  remoteState = [], capabilities = {}}: DeviceProjectionOptions = {}): DeviceObservation[] {
  const project = (id: string | undefined, online: boolean, observedAt: number | null, sessions: readonly unknown[]): DeviceObservation => ({id: id ?? '', online, observedAt,
    source: 'task-center:official-session-list', capabilities: id !== undefined && Array.isArray(capabilities?.[id]) ? [...capabilities[id]] : [],
    load: {source: 'official-session-list', observedAt,
      active: online ? (Array.isArray(sessions) ? sessions : []).filter(row => (row as {running?: unknown})?.running === true).length : null, limit: null},
    account: null, route: null});
  const local = project(localDevice, localOnline === true && Number.isFinite(localObservedAt),
    Number.isFinite(localObservedAt) ? localObservedAt : null, localSessions);
  const remote = (Array.isArray(remoteState) ? remoteState : []).map(row => {
    const observed = timestamp(row?.observedAt);
    return project(row?.deviceId || row?.id, row?.online === true && Number.isFinite(observed),
      Number.isFinite(observed) ? observed : null, row?.sessions ?? []);
  }).filter(row => nonempty(row.id));
  return [local, ...remote];
}

/** The cordis context face this adapter reads: the board's own task snapshot. */
export interface CoordinationHostContext {
  taskBoard?: {snapshot: () => {tasks?: unknown[]} | undefined};
}
/** One board execution row; only its identity and liveness are read here. */
export interface BoardExecution {id?: string; sessionId?: string; running?: unknown; [key: string]: unknown}
/** One board task row with the executions the coordination store relates. */
export interface BoardSnapshotTask {id?: string; executions?: BoardExecution[]}
/** One native session row; the adapter reads identity alone, the rest is passed through. */
export interface NativeSessionRow {sessionId?: string; origin?: string; parentSessionId?: string; [key: string]: unknown}
/** The native list envelope; a missing list is never a passing observation. */
export interface NativeSessionList {items?: NativeSessionRow[]}
/** One persisted remote request row as the bridge reports it. */
export interface RemoteTaskRow {
  deviceId?: string;
  sessionId?: string;
  requestId?: string;
  delivery?: string;
  waitCursor?: number;
  observationError?: unknown;
  executions?: RemoteExecutionRecord[];
}
/** The remote bridge face the adapters read; untyped device payloads stay unknown. */
export interface RemoteBridgeFace {
  status(device: string, sessionId: string): Promise<unknown>;
  observe?(device: string, sessionId: string): Promise<unknown>;
  tasks(): Promise<unknown[]>;
}
/** An execution identity a caller claims already exists; it is verified, never created. */
export interface ExecutionBinding {
  device?: string;
  sessionId?: string;
  requestId?: string;
  executionId?: string;
  source?: unknown;
}
export interface CoordinationHostOptions {
  ctx?: CoordinationHostContext;
  invoke: (method: string, request: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;
  deviceName: string;
  remote?: RemoteBridgeFace;
  now?: () => number;
}
/** The adapters the coordination core is wired with. */
export interface CoordinationHost {
  adapter: CoordinationRemoteAdapter;
  verifyBinding(execution: ExecutionBinding): Promise<void>;
  artifactVerifier(request: ArtifactVerificationRequest): Promise<null>;
  fenceExecution(request?: FenceRequest): Promise<never>;
}

/**
 * Task-center adapters for the ported coordination core.
 *
 * Observation is read-only: a bound execution is never prompted, cancelled,
 * retried or re-created here. Local sessions use the same native session
 * namespace the supervisor already calls; remote sessions reuse the configured
 * remote bridge. Every unsupported capability refuses instead of guessing.
 */
export function createCoordinationHost({ctx, invoke, deviceName, remote, now = Date.now}: CoordinationHostOptions = {} as CoordinationHostOptions): CoordinationHost {
  if (typeof invoke !== 'function' || !nonempty(deviceName)) throw new Error('invoke and deviceName are required');
  const boardTasks = (): BoardSnapshotTask[] => {
    try { const listed = ctx?.taskBoard?.snapshot()?.tasks; return Array.isArray(listed) ? listed as BoardSnapshotTask[] : []; }
    catch { return []; }
  };
  // Board executions identify one existing run: its id is both the message
  // request identity and the execution identity.
  const boardRecords = (): RemoteTaskRecord[] => boardTasks().flatMap(task => (Array.isArray(task?.executions) ? task.executions : [])
    .filter(execution => nonempty(execution?.sessionId) && nonempty(execution?.id))
    .map(execution => ({deviceId: deviceName, sessionId: execution.sessionId, requestId: execution.id,
      delivery: 'accepted', executions: [{...copy(execution), id: execution.id}]})));
  async function localStatus(sessionId: string): Promise<RemoteStatusEnvelope> {
    const listed = await invoke('list', {}) as NativeSessionList | undefined;
    const items = Array.isArray(listed?.items) ? listed.items : [];
    if (items.length > MAX_LOCAL_SESSIONS) throw new Error('Local session list is too large to observe exactly');
    const session = items.find(row => row?.sessionId === sessionId);
    if (!session) throw new Error('Original session is not listed on this device');
    if (session.origin === 'subagent' || nonempty(session.parentSessionId)) throw new Error('Native child sessions are not observable here');
    const [projections, state] = await Promise.all([invoke('projections', {sessionId}), invoke('state', {sessionId})]) as [RemoteSession['projections'], RemoteLiveState | undefined];
    const running = state?.running;
    if (typeof running !== 'boolean') throw new Error('Original session live state unavailable');
    // running comes from the live sample, never from a possibly stale listing.
    return {session: {...copy(session), running, projections, state},
      source: `${deviceName}:session-gateway`, observedAt: now()};
  }
  const adapter: CoordinationRemoteAdapter = {
    async status(device, sessionId) {
      if (device === deviceName) return localStatus(sessionId);
      if (!remote) throw new Error('Remote observation unavailable');
      // The remote helper's envelope is untyped JSON; only `session` is read here.
      const observed = await (remote.observe || remote.status).call(remote, device, sessionId) as {session?: RemoteSession} | undefined;
      // The remote helper reports projections under `state`. That is not a live
      // session state, so it is dropped: quiescence then rests on running alone.
      return {session: copy(observed?.session || {}), source: `remote:${device}`, observedAt: now()};
    },
    async observe(device, sessionId) { return adapter.status(device, sessionId); },
    async tasks(device) {
      if (device === deviceName) return boardRecords();
      if (!remote) return [];
      // The bridge persists JSON; only the fields read below are named.
      const rows = await remote.tasks() as readonly RemoteTaskRow[];
      return listOf(rows).filter(row => row?.deviceId === device).map(row => ({deviceId: row.deviceId,
        sessionId: row.sessionId, requestId: row.requestId, delivery: row.delivery,
        ...(count(row.waitCursor) ? {waitCursor: row.waitCursor} : {}),
        ...(row.observationError ? {observationError: row.observationError} : {}),
        executions: listOf(row.executions).map(execution => copy(execution))}));
    },
  };
  /**
   * A binding must name an execution the host can already see. This refuses a
   * fabricated identity, a replayed one and a native child the port cannot read.
   */
  async function verifyBinding(execution: ExecutionBinding): Promise<void> {
    if (!execution || typeof execution !== 'object') throw new Error('An existing execution identity is required');
    if (execution.source !== undefined) throw new Error('Native subagent executions are not observable in the task-center port; bind the board execution id instead');
    if (execution.device === deviceName) {
      const executionId = execution.executionId, requestId = execution.requestId;
      const found = boardTasks().some(task => (Array.isArray(task?.executions) ? task.executions : [])
        .some(row => row?.sessionId === execution.sessionId && row?.id === executionId && row?.id === requestId));
      if (!found) throw new Error('Board execution requires its exact execution id as both requestId and executionId');
      return;
    }
    if (!remote) throw new Error('Remote execution verification is unavailable on this host');
    const rows = await remote.tasks() as readonly RemoteTaskRow[];
    const record = listOf(rows).find(row => row?.deviceId === execution.device
      && row?.sessionId === execution.sessionId && row?.requestId === execution.requestId);
    if (!record || record.observationError || record.delivery !== 'accepted') throw new Error('Remote request is not an accepted execution');
    if (!listOf(record.executions).some(row => row?.id === execution.executionId)) throw new Error('Remote execution id does not belong to this request');
  }
  return {
    adapter,
    verifyBinding,
    /**
     * Local acceptance verifies actual bytes inside configured roots. Remote
     * devices need an independent on-device check plus reviewArtifacts.
     */
    async artifactVerifier({execution}) {
      if (execution?.device === deviceName) return null;
      throw new Error('Trusted remote artifact verifier is not part of the task-center port; verify on the device and lock the digest with reviewArtifacts');
    },
    /**
     * Native drainChildren teardown and an owned-job registry are not wired into
     * task-center, so no trusted fence exists and write claims are never
     * released automatically, including after unknown or failed executions.
     */
    async fenceExecution() {
      throw new Error('Trusted execution fence is unavailable in the task-center port; write scopes stay claimed');
    },
  };
}
