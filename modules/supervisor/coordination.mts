import { mkdir, open, readFile, rename, unlink, rmdir, realpath, lstat, type FileHandle } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, basename, resolve, isAbsolute, relative, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

/**
 * Ledger contract.
 *
 * Everything a tool caller supplies is declared as an unvalidated *input* and is
 * narrowed by the guards below before it reaches a task; everything the host
 * observes (device samples, remote envelopes, adapter receipts) is declared as
 * the protocol shape it must satisfy and is re-checked field by field on use.
 */

/** Ledger states a registered task can hold. */
const states = ['pending', 'running', 'unknown', 'failed', 'awaiting_acceptance', 'accepted'] as const;
export type CoordinationState = (typeof states)[number];

/** Terminal results the observation maps onto a ledger state. */
const terminalResults = ['succeeded', 'failed', 'cancelled'];

/** A Node filesystem error carrying the errno code the guards branch on. */
type FsError = Error & {code?: string};

/**
 * `text` also widens: the length/emptiness guards below are the only admission a
 * caller-supplied string ever gets, so they are declared as predicates.
 */
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 2000;
const ids = (value: unknown): value is string[] => Array.isArray(value) && value.every(text) && new Set(value).size === value.length;
/** A finite number: only after this guard does a sample get compared or stored. */
const finite = (value: unknown): value is number => Number.isFinite(value);
/** A non-negative integer counter from a host sample. */
const count = (value: unknown): value is number => Number.isInteger(value);
/** An empty array, used where the native queue is `null` on a cold session. */
const emptyArray = (value: unknown): boolean => Array.isArray(value) && value.length === 0;
/** A sequence number: safe integers only, exactly the gate the native cut uses. */
const seq = (value: unknown): value is number => Number.isSafeInteger(value);
/** Membership in a literal list, tolerant of an absent value. */
const oneOf = (value: unknown, allowed: readonly string[]): boolean => typeof value === 'string' && allowed.includes(value);
const clone = <T,>(value: T): T => structuredClone(value);

/** A host sample: it carries its own provenance label and observation time. */
interface Sample {source?: string | null; observedAt?: number | null}
/** Device slots: `active`/`limit` stay null when the sample cannot know them. */
interface LoadSample extends Sample {active?: number | null; limit?: number | null}
/** A shared account observation: it must agree across devices, never be summed. */
interface AccountSample extends Sample {id?: string; active?: number | null; limit?: number | null; remaining?: number | null}
/** The billing route a device would take; only a verified subscription is usable. */
interface RouteSample extends Sample {billing?: string; models?: string[]; fallbackVerified?: boolean}

/** One host-injected device sample. Nothing here is ever supplied by a tool caller. */
export interface DeviceObservation {
  id: string;
  online?: boolean;
  source?: string;
  observedAt?: number | null;
  capabilities?: string[];
  load: LoadSample;
  account?: AccountSample | null;
  route?: RouteSample | null;
}

/** The subset of a sample the guards above proved: freshness and capacity numbers. */
interface VerifiedSample {
  id: string;
  observedAt: number;
  capabilities: string[];
  load: {source: string; observedAt: number; active: number; limit: number};
  account: {id: string; source: string; observedAt: number; active: number; limit: number; remaining: number};
  route: {source: string; observedAt: number; billing: string; models: string[]; fallbackVerified: true};
}

/** An advisory candidate: a device that passed every check right now. */
interface DeviceCandidate {
  device: string;
  accountGroup: string;
  availableDeviceSlots: number;
  sharedAccountSlots: number;
  observedAt: number;
  models: string[];
}

/** A device whose evidence is incomplete: admission, not this advice, stays authoritative. */
interface ConditionalDevice {
  device: string;
  requiresAdmission: true;
  blockingEvidence: string[];
  knownActive: number | null;
}

/** A device this task cannot use, with the concrete reasons. */
interface RejectedDevice {device: string; reasons: string[]}

export interface DeviceRecommendation {
  candidates: DeviceCandidate[];
  conditional: ConditionalDevice[];
  rejected: RejectedDevice[];
  advisoryOnly: true;
  sharedCapacity: string;
}

/** A shared write scope: the resource label is descriptive, the path is what excludes. */
interface WriteScope {resource: string; path: string}
/** A registered acceptance artifact; a criterion needs an independent review first. */
interface TaskArtifact {path: string; sha256?: string; criterion?: string}
/** A locked artifact identity: the path and the digest acceptance compares. */
interface ArtifactIdentity {path: string; sha256: string}
/** One artifact check performed by a trusted verifier, with the size it hashed. */
interface ArtifactCheck extends ArtifactIdentity {size: number}

/** Immutable requirements of one registered task; a different spec for one id is refused. */
export interface TaskSpec {
  id: string;
  title: string;
  ownerSessionId?: string;
  dependencies: string[];
  priority: number;
  capabilities: string[];
  allowedDevices: string[];
  authorizedModels: string[];
  writeScopes: WriteScope[];
  artifacts: TaskArtifact[];
}

/** A durable checkpoint: the cursor must move forward and the summary is bounded text. */
interface Checkpoint {cursor: number; summary: string; artifacts: string[]; recordedAt: number}

/** The existing execution a task is bound to; it is never re-created here. */
export interface ExecutionIdentity {
  device: string;
  sessionId: string;
  requestId: string;
  executionId: string;
  source?: {kind?: string; parentSessionId?: string; mode?: string};
}

/** A predeclared write reservation, made before any execution exists. */
interface WriteReservation {id: string; reservedAt: number}

/** What the original session was authorized with; unknown stays an explicit refusal. */
interface ExecutionAuthorization {
  status: 'unknown' | 'model_observed_fallback_unknown';
  reason?: string;
  model?: string;
  source?: string;
  observedAt?: number;
}

/** A trusted teardown receipt; without it a write claim is never released. */
interface WriteRelease extends FenceReceipt {executionKey: string; releasedAt: number}

/** An independent review that locks a digest for a criterion-declared artifact. */
interface ArtifactReview {artifacts: ArtifactIdentity[]; evidence: string; reviewerSessionId: string; reviewedAt: number}

/** How acceptance was proven: actual local bytes, or a trusted remote verifier. */
interface AcceptanceRecord {
  verifiedAt: number;
  method?: string;
  evidence?: unknown;
  execution?: ExecutionIdentity;
  checks?: ArtifactCheck[];
}

/** Why the supervisor paused a task. */
const supervisionReasons = ['scope-conflict', 'stalled', 'direction-drift'] as const;
export type SupervisionReason = typeof supervisionReasons[number];

/** The position a paused task reports, captured from its last worker checkpoint. */
export interface SupervisionCheckpoint {cursor: number; summary: string; artifacts: string[]; recordedAt: number}

/** The position the digital supervisor can roll the task back to. */
export interface SupervisionRollback {cursor: number; summary: string | null; artifacts: string[]; recordedAt: number | null; execution: ExecutionIdentity | null}

/** A durable pause placed on one task by supervision. */
export interface SupervisionHold {
  state: 'paused';
  reason: SupervisionReason;
  detail: string;
  relatedTaskIds: string[];
  checkpoint: SupervisionCheckpoint;
  rollback: SupervisionRollback;
  correction: string;
  handoff: {to: string | null; at: number};
}

/** Supervision history kept beside the active hold. */
export interface SupervisionRecord {hold?: SupervisionHold; resumedAt?: number; history?: SupervisionHold[]}

/** One detected problem, before or after the task is paused. */
export interface SupervisionFinding {
  taskId: string;
  reason: SupervisionReason;
  detail: string;
  relatedTaskIds: string[];
}

/** The conclusion and required correction handed to the digital supervisor. */
export interface SupervisionConclusion {
  taskId: string;
  to: string | null;
  reason: SupervisionReason;
  correction: string;
  at: number;
  checkpoint: SupervisionCheckpoint;
  rollback: SupervisionRollback;
}

/** A supervision round's complete outcome. */
export interface SupervisionReport {
  at: number;
  findings: SupervisionFinding[];
  paused: string[];
  alreadyPaused: string[];
  conclusions: SupervisionConclusion[];
}

/** Caller-supplied supervision hints; only explicit drift reports are caller supplied. */
export interface SupervisionInput {
  stallMs?: number;
  drift?: Array<{taskId?: string; detail?: string}>;
}

/** The bounded public projection of one observation round. */
interface ObservationRecord {
  state: CoordinationState;
  delivery?: string;
  sessionRunning?: boolean | null;
  quiescent: boolean;
  result?: string;
}

/** One registered coordination task, as persisted in the ledger. */
export interface CoordinationTask extends TaskSpec {
  spec: TaskSpec;
  state: CoordinationState;
  createdAt: number;
  checkpoints: Checkpoint[];
  execution?: ExecutionIdentity;
  authorization?: ExecutionAuthorization;
  boundAt?: number;
  cursor?: number;
  writeReservation?: WriteReservation;
  writeRelease?: WriteRelease;
  artifactReview?: ArtifactReview;
  acceptance?: AcceptanceRecord;
  observation?: ObservationRecord;
  observationError?: string;
  observedAt?: number;
  lastChangedAt?: number;
  supervision?: SupervisionRecord;
}

/** A ready task carries the number of downstream tasks its acceptance would unblock. */
export interface ReadyRow extends CoordinationTask {downstream: number}

/** A scope currently claimed by an execution or a reservation. */
export interface WriteClaim {taskId: string; scopes: WriteScope[]; state: CoordinationState}

export interface CoordinationSnapshot {
  version: number;
  tasks: CoordinationTask[];
  ready: ReadyRow[];
  observationFreshness: string;
  writeClaims: WriteClaim[];
  autoExecution: false;
}

/** A caller-supplied write scope, unvalidated. */
interface WriteScopeInput {resource?: unknown; path?: unknown}
/** A caller-supplied artifact declaration, unvalidated. */
interface ArtifactInput {path?: unknown; sha256?: string; criterion?: string}

/** A registration payload; every field is re-validated by `validateTask`. */
export interface TaskRegistrationInput {
  id?: string;
  title?: string;
  ownerSessionId?: string;
  dependencies?: string[];
  priority?: number;
  capabilities?: string[];
  allowedDevices?: string[];
  authorizedModels?: string[];
  writeScopes?: WriteScopeInput[];
  artifacts?: ArtifactInput[];
}

/** A caller-supplied execution identity, unvalidated. */
interface ExecutionInput {
  device?: string;
  sessionId?: string;
  requestId?: string;
  executionId?: string;
  source?: {kind?: string; parentSessionId?: string; mode?: string};
}

/** A checkpoint request; `cursor`/`summary`/`artifacts` are re-validated on apply. */
export interface CheckpointInput {cursor: number; summary: string; artifacts: string[]}

/** The independent review payload `reviewArtifacts` requires. */
export interface ArtifactReviewInput {reviewerSessionId?: string; evidence?: string; artifacts?: ArtifactIdentity[]}

interface RegisterOperation {action: 'register'; spec: TaskRegistrationInput}
interface ReserveWritesOperation {action: 'reserveWrites'; id: string}
interface BindOperation {action: 'bind'; id: string; execution: ExecutionInput; authorization?: ExecutionAuthorization}
interface CheckpointOperation {action: 'checkpoint'; id: string; checkpoint: CheckpointInput}

/** One explicit batch step; each is validated before any of them is applied. */
export type BatchOperation = RegisterOperation | ReserveWritesOperation | BindOperation | CheckpointOperation;

/** A trusted teardown adapter receipt, validated field by field before use. */
export interface FenceReceipt {
  method?: string;
  evidence?: unknown;
  execution?: ExecutionIdentity;
  fencedAt?: number;
}

/** What a trusted teardown adapter is asked to fence. */
export interface FenceRequest {taskId: string; execution: ExecutionIdentity; writeScopes: WriteScope[]}

/** A trusted artifact verifier receipt, validated field by field before use. */
export interface ArtifactVerifierReceipt {
  method?: string;
  evidence?: unknown;
  execution?: ExecutionIdentity;
  checks?: ArtifactCheck[];
}

/** What a trusted artifact verifier is asked to hash; only registered identities. */
export interface ArtifactVerificationRequest {taskId: string; execution?: ExecutionIdentity; artifacts: ArtifactIdentity[]}

/** The session/request envelopes the observation adapter must answer with. */
export interface RemoteLiveState {
  active?: boolean;
  running?: boolean;
  cursor?: number;
  queue?: unknown[] | null;
  pendingInput?: unknown[];
}
export interface ModelProjections {
  kind?: string;
  asOfSeq?: number;
  values?: {modelSelection?: {next?: {provider?: string; model?: string}}};
}
export interface RemoteSession {
  sessionId?: string;
  running?: boolean;
  state?: RemoteLiveState;
  projections?: ModelProjections;
}
export interface RemoteStatusEnvelope {
  session?: RemoteSession;
  state?: RemoteLiveState;
  observation?: {stale?: boolean; unknown?: boolean; status?: string};
  /** Where the sample came from and when it was taken; an adapter names its own source. */
  source?: string;
  observedAt?: number;
}
export interface RemoteExecutionRecord {id?: string; endedAt?: number; result?: string; endSeq?: number}
export interface RemoteTaskRecord {
  deviceId?: string;
  sessionId?: string;
  requestId?: string;
  delivery?: string;
  waitCursor?: number;
  observationError?: unknown;
  executions?: RemoteExecutionRecord[];
}

/** The remote bridge surface the observation reads. Nothing here prompts or cancels. */
export interface CoordinationRemoteAdapter {
  status(device: string, sessionId: string): Promise<RemoteStatusEnvelope>;
  observe?(device: string, sessionId: string): Promise<RemoteStatusEnvelope>;
  tasks(device?: string): Promise<RemoteTaskRecord[]>;
}

export interface CoordinationOptions {
  statePath?: string;
  artifactRoots?: readonly unknown[];
  deviceProvider?: () => DeviceObservation[] | Promise<DeviceObservation[]>;
  remote?: CoordinationRemoteAdapter;
  now?: () => number;
  maxAgeMs?: number;
  fenceExecution?: (request: FenceRequest) => FenceReceipt | false | null | undefined | Promise<FenceReceipt | false | null | undefined>;
  artifactVerifier?: (request: ArtifactVerificationRequest) => ArtifactVerifierReceipt | null | undefined | Promise<ArtifactVerifierReceipt | null | undefined>;
}

/** The ported coordination core. It never prompts, cancels, retries or creates an execution. */
export interface CoordinationApi {
  snapshot(): Promise<CoordinationSnapshot>;
  batch(operations: BatchOperation[]): Promise<CoordinationTask[]>;
  reserveWrites(id: string): Promise<CoordinationTask>;
  reserveMany(ids: string[]): Promise<CoordinationTask[]>;
  register(spec: TaskRegistrationInput): Promise<CoordinationTask>;
  registerMany(specs: TaskRegistrationInput[]): Promise<CoordinationTask[]>;
  bind(id: string, execution: ExecutionInput): Promise<CoordinationTask>;
  bindMany(entries: {id: string; execution: ExecutionInput}[]): Promise<CoordinationTask[]>;
  checkpoint(id: string, checkpoint: CheckpointInput): Promise<CoordinationTask>;
  checkpointMany(entries: {id: string; checkpoint: CheckpointInput}[]): Promise<CoordinationTask[]>;
  recommend(id: string): Promise<DeviceRecommendation>;
  reconcile(id: string): Promise<CoordinationTask & {sampledAt?: number}>;
  reviewArtifacts(id: string, review: ArtifactReviewInput): Promise<CoordinationTask>;
  accept(id: string): Promise<CoordinationTask>;
  releaseWrites(id: string): Promise<CoordinationTask>;
  supervise(input?: SupervisionInput): Promise<SupervisionReport>;
  resume(id: string): Promise<CoordinationTask>;
  close(): Promise<void>;
}

/** The ledger document on disk: re-validated on every load, never reset silently. */
interface PersistedState {version: number; tasks: CoordinationTask[]}
/** The read-only view `get`/`ready` need from a state document or a snapshot. */
interface LedgerView {tasks: CoordinationTask[]}

// Resource labels are descriptive, never a caller-controlled way to bypass a path conflict.
const overlap = (a: WriteScope, b: WriteScope): boolean => a.path === b.path || a.path.startsWith(b.path + '/') || b.path.startsWith(a.path + '/');
const insidePath = (path: string, parent: string): boolean => path === parent || path.startsWith(parent + '/');
const DEFAULT_STALL_MS = 30 * 60 * 1000;
const MAX_SUPERVISION_HOLDS = 50;
const MAX_DRIFT_REPORTS = 64;
function artifactPath(value: string): string | undefined {
  if (!isAbsolute(value) || value.includes('\0') || resolve(value) === '/') return undefined;
  return resolve(value);
}
const digest = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const executionKey = (execution: ExecutionIdentity): string => JSON.stringify([execution.device, execution.sessionId, execution.requestId, execution.executionId]);
function boundedPath(path: unknown): string {
  if (!text(path) || !isAbsolute(path) || path.includes('\0') || resolve(path) === '/') throw new Error('A bounded absolute path is required');
  return resolve(path);
}
async function canonicalScopePath(path: string): Promise<string> {
  let ancestor = path;
  const suffix: string[] = [];
  while (true) {
    try { return join(await realpath(ancestor), ...suffix); }
    catch (error) {
      if ((error as FsError).code !== 'ENOENT' || dirname(ancestor) === ancestor) throw error;
      suffix.unshift(basename(ancestor)); ancestor = dirname(ancestor);
    }
  }
}
function validateTask(input: TaskRegistrationInput): TaskSpec {
  if (!text(input.id) || !text(input.title) || !ids(input.dependencies) || !ids(input.capabilities) || !ids(input.allowedDevices) || !input.allowedDevices.length || !ids(input.authorizedModels) || !finite(input.priority)) throw new Error('Task requires id/title, dependencies, priority, capabilities, allowedDevices and authorizedModels');
  if (!Array.isArray(input.writeScopes) || !Array.isArray(input.artifacts) || !input.artifacts.length) throw new Error('Explicit writeScopes and acceptance artifacts are required');
  const writeScopes = input.writeScopes.map((scope: WriteScopeInput): WriteScope => {
    if (!text(scope.resource)) throw new Error('Write scope requires a shared storage resource identity');
    return {resource: scope.resource, path: boundedPath(scope.path)};
  });
  const artifacts = input.artifacts.map((artifact: ArtifactInput): TaskArtifact => {
    if (artifact.sha256 !== undefined && !/^[a-f0-9]{64}$/.test(artifact.sha256)) throw new Error('Invalid declared SHA-256');
    if (!artifact.sha256 && !text(artifact.criterion)) throw new Error('Artifact requires a predeclared SHA-256 or a review criterion');
    return {path: boundedPath(artifact.path), ...(artifact.sha256 ? {sha256: artifact.sha256} : {criterion: artifact.criterion})};
  });
  return {id: input.id, title: input.title, ...(input.ownerSessionId ? {ownerSessionId: input.ownerSessionId} : {}), dependencies: [...input.dependencies], priority: input.priority,
    capabilities: [...input.capabilities], allowedDevices: [...input.allowedDevices], authorizedModels: [...input.authorizedModels], writeScopes, artifacts};
}

/** Host-injected observations only. No device/model claims from tool callers. */
export function recommendDevices(task: Pick<TaskSpec, 'allowedDevices' | 'capabilities' | 'authorizedModels'>,
  devices: readonly DeviceObservation[], {now = Date.now(), maxAgeMs = 30000}: {now?: number; maxAgeMs?: number} = {}): DeviceRecommendation {
  const candidates: DeviceCandidate[] = [], conditional: ConditionalDevice[] = [], rejected: RejectedDevice[] = [];
  const fresh = <T extends Sample>(row: T | null | undefined): row is T => {
    if (!row || !text(row.source)) return false;
    const observedAt = row.observedAt;
    return finite(observedAt) && observedAt <= now && now - observedAt <= maxAgeMs;
  };
  // A shared account observation must agree across workers; never sum per-device capacity.
  const groups = new Map<string, {signature: string; conflict: boolean}>();
  for (const device of devices) {
    const group = device.account;
    if (!group?.id) continue;
    const signature = JSON.stringify([group.active, group.limit, group.remaining, group.observedAt, group.source]);
    const prior = groups.get(group.id);
    groups.set(group.id, {signature, conflict: !!prior && (prior.conflict || prior.signature !== signature)});
  }
  for (const device of devices) {
    const reasons: string[] = [], capabilities = device.capabilities, account = device.account, route = device.route;
    if (!task.allowedDevices.includes(device.id)) reasons.push('device_not_allowed');
    if (!fresh(device) || device.online !== true) reasons.push('device_unknown_stale_or_offline');
    if (!Array.isArray(capabilities) || task.capabilities.some(value => !capabilities.includes(value))) reasons.push('capability_unverified');
    if (!fresh(device.load) || !count(device.load.active) || device.load.active < 0 || !count(device.load.limit) || device.load.limit <= device.load.active) reasons.push('load_unknown_stale_or_full');
    if (!fresh(account) || !text(account.id) || !count(account.active) || account.active < 0 || !count(account.limit) || account.limit <= account.active || !finite(account.remaining) || account.remaining <= 0 || groups.get(account.id)?.conflict) reasons.push('shared_account_capacity_unverified_or_full');
    if (!fresh(route) || route.billing !== 'subscription' || !Array.isArray(route.models) || !route.models.length || route.models.some(model => !task.authorizedModels.includes(model)) || route.fallbackVerified !== true) reasons.push('model_or_fallback_unauthorized_or_unknown');
    if (reasons.length) {
      rejected.push({device: device.id, reasons});
      const knownRefusal = (fresh(device.load) && count(device.load.active) && count(device.load.limit) && device.load.active >= device.load.limit)
        || (fresh(account) && ((finite(account.remaining) && account.remaining <= 0) || (count(account.active) && count(account.limit) && account.active >= account.limit)))
        || (fresh(route) && ((route.billing && route.billing !== 'subscription') || (Array.isArray(route.models) && route.models.some(model => !task.authorizedModels.includes(model)))));
      if (!knownRefusal && !reasons.some(reason => ['device_not_allowed', 'device_unknown_stale_or_offline', 'capability_unverified'].includes(reason))) {
        conditional.push({device: device.id, requiresAdmission: true, blockingEvidence: reasons,
          knownActive: fresh(device.load) && count(device.load.active) ? device.load.active : null});
      }
    } else {
      // Every reason above was cleared, so the guards proved this sample; the
      // assertion only names what the cleared evidence established.
      const sample = device as VerifiedSample;
      candidates.push({device: sample.id, accountGroup: sample.account.id, availableDeviceSlots: sample.load.limit - sample.load.active,
        sharedAccountSlots: sample.account.limit - sample.account.active, observedAt: Math.min(sample.observedAt, sample.load.observedAt, sample.account.observedAt, sample.route.observedAt), models: sample.route.models});
    }
  }
  candidates.sort((a, b) => b.availableDeviceSlots - a.availableDeviceSlots || b.observedAt - a.observedAt || a.device.localeCompare(b.device));
  conditional.sort((a, b) => (a.knownActive ?? Infinity) - (b.knownActive ?? Infinity) || a.device.localeCompare(b.device));
  return {candidates, conditional, rejected, advisoryOnly: true, sharedCapacity: 'Candidates sharing accountGroup are alternatives, not independent capacity; native admission remains authoritative.'};
}

/**
 * Coordination only: never prompts, cancels, retries, or creates an executor.
 * Atomic mkdir serializes processes; a crash leaves a fail-closed lock that must
 * be cleared by an operator ONLY after verifying the former owner has stopped.
 * Bound write claims release only through a host-injected teardown/fence.
 */
export async function createCoordination({statePath, artifactRoots = [], deviceProvider = async () => [], remote,
  now = Date.now, maxAgeMs = 30000, fenceExecution, artifactVerifier}: CoordinationOptions = {}): Promise<CoordinationApi> {
  const storePath = statePath ?? '';
  if (!isAbsolute(storePath)) throw new Error('Absolute coordination statePath is required');
  const roots = await Promise.all(artifactRoots.map(async input => {
    const configured = boundedPath(input), path = await realpath(configured), identity = await lstat(path);
    if (!identity.isDirectory()) throw new Error('Artifact verification root must be a directory');
    return {configured, path, dev: identity.dev, ino: identity.ino};
  }));
  /**
 * Re-resolve the path that an open handle still points at.
 *
 * Linux exposes it through /proc/self/fd; other platforms have no equivalent,
 * so there the same identity check is answered by comparing the handle's
 * inode/device with the current lstat() of the path. Either way the caller
 * learns whether the opened file is still the file that now sits at `path`.
 * @param handle - the open FileHandle.
 * @param path - the canonical path the handle was opened from.
 * @returns true when the handle and the path still identify one file.
 */
  async function handleStillResolvesTo(handle: FileHandle, path: string): Promise<boolean> {
    if (process.platform === 'linux') {
      try {
        return (await realpath(`/proc/self/fd/${handle.fd}`)) === path;
      } catch {
        return false;
      }
    }
    try {
      const [opened, current] = [await handle.stat(), await lstat(path)];
      return opened.ino === current.ino && opened.dev === current.dev;
    } catch {
      return false;
    }
  }

  async function verifyRoots(): Promise<string[]> {
    return Promise.all(roots.map(async root => {
      const current = await realpath(root.configured), identity = await lstat(current);
      if (current !== root.path || identity.dev !== root.dev || identity.ino !== root.ino || !identity.isDirectory()) throw new Error('Artifact verification root identity changed');
      return root.path;
    }));
  }
  await mkdir(dirname(storePath), {recursive: true, mode: 0o700});
  const lockPath = `${storePath}.lock`;
  let queue: Promise<unknown> = Promise.resolve(), closed = false;
  async function loadState(): Promise<PersistedState> {
    // The persisted document is named by `PersistedState` and re-validated field
    // by field on the next line; the parse itself stays unchecked.
    let state: PersistedState;
    try { state = JSON.parse(await readFile(storePath, 'utf8')); }
    catch (error) { if ((error as FsError).code !== 'ENOENT') throw error; state = {version: 1, tasks: []}; }
    if (state.version !== 1 || !Array.isArray(state.tasks) || state.tasks.some(task => !states.includes(task.state))) throw new Error('Invalid coordination state; refusing reset');
    return state;
  }
  async function transaction<T>(operation: (state: PersistedState) => T | Promise<T>): Promise<T> {
    if (closed) throw new Error('Coordination is closed');
    try { await mkdir(lockPath, {mode: 0o700}); }
    catch (error) { if ((error as FsError).code === 'EEXIST') throw new Error('Coordination is exclusively locked; verify old owner stopped before operator recovery'); throw error; }
    let temp: string | undefined;
    try {
      const owner = await open(`${lockPath}/owner.json`, 'wx', 0o600);
      try { await owner.writeFile(JSON.stringify({pid: process.pid, startedAt: now()})); await owner.sync(); } finally { await owner.close(); }
      const state = await loadState();
      const previous = JSON.stringify(state);
      const result = await operation(state);
      if (JSON.stringify(state) === previous) return clone(result);
      temp = `${storePath}.${randomUUID()}.tmp`;
      const handle = await open(temp, 'wx', 0o600);
      try { await handle.writeFile(JSON.stringify(state) + '\n'); await handle.sync(); } finally { await handle.close(); }
      await rename(temp, storePath); temp = undefined;
      const dir = await open(dirname(storePath), 'r'); try { await dir.sync(); } finally { await dir.close(); }
      return clone(result);
    } finally {
      if (temp) await unlink(temp).catch(() => {});
      await unlink(`${lockPath}/owner.json`).catch(error => { if ((error as FsError).code !== 'ENOENT') throw error; });
      await rmdir(lockPath);
    }
  }
  const run = <T,>(operation: (state: PersistedState) => T | Promise<T>): Promise<T> => {
    const next = queue.then(() => transaction(operation));
    queue = next.catch(() => {});
    return next;
  };
  const get = (state: LedgerView, id: string): CoordinationTask => { const task = state.tasks.find(row => row.id === id); if (!task) throw new Error('Unknown coordination task'); return task; };
  const ready = (state: LedgerView): ReadyRow[] => {
    const downstream = (id: string): number => {
      const seen = new Set<string>();
      const visit = (key: string): void => { for (const row of state.tasks) if (row.state !== 'accepted' && row.dependencies.includes(key) && !seen.has(row.id)) { seen.add(row.id); visit(row.id); } };
      visit(id); return seen.size;
    };
    return state.tasks.filter(task => task.state === 'pending' && task.dependencies.every(id => get(state, id).state === 'accepted'))
      .map(task => ({...task, downstream: downstream(task.id)})).sort((a, b) => b.priority - a.priority || b.downstream - a.downstream || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  };
  const mutable = (task: CoordinationTask): void => { if (task.writeRelease) throw new Error('Released execution is permanently retired'); if (task.supervision?.hold) throw new Error('Task is paused for supervision; resume after the digital supervisor corrects it'); };
  async function authorizationFor(execution: ExecutionInput | undefined): Promise<ExecutionAuthorization> {
    let authorization: ExecutionAuthorization = {status: 'unknown', reason: 'Original session model and fallback not verified'};
    if (remote?.status && execution?.device && execution?.sessionId) {
      try {
        const observed = await remote.status(execution.device, execution.sessionId);
        if (observed?.session?.sessionId === execution.sessionId && observed.observation?.stale !== true
          && observed.observation?.unknown !== true && observed.observation?.status !== 'unknown') {
          const projections = observed.session.projections, next = projections?.values?.modelSelection?.next;
          const model = projections?.kind === 'sequenced' && finite(projections.asOfSeq) && projections.asOfSeq >= 0
            && next && text(next.provider) && text(next.model) ? `${next.provider}/${next.model}` : undefined;
          if (typeof model === 'string') authorization = {status: 'model_observed_fallback_unknown', model, source: 'original-session-projections', observedAt: now()};
        }
      } catch { /* Missing evidence stays unknown. */ }
    }
    return authorization;
  }
  function supervisionHold(task: CoordinationTask, findings: SupervisionFinding[], at: number): SupervisionHold {
    const last = task.checkpoints.at(-1);
    const prior = task.checkpoints.at(-2);
    const reason = findings.some(row => row.reason === 'scope-conflict') ? 'scope-conflict'
      : findings.some(row => row.reason === 'direction-drift') ? 'direction-drift' : 'stalled';
    const detail = [...new Set(findings.map(row => row.detail))].join('；').slice(0, 1000);
    const relatedTaskIds = [...new Set(findings.flatMap(row => row.relatedTaskIds))].filter(id => id !== task.id);
    const checkpoint: SupervisionCheckpoint = {cursor: task.cursor ?? last?.cursor ?? 0, summary: last?.summary ?? `绑定基线：${task.title}`, artifacts: last ? [...last.artifacts] : [], recordedAt: at};
    // Roll back to the previous recorded position; before the first checkpoint the bound execution baseline is the only known-good point.
    const rollback: SupervisionRollback = prior
      ? {cursor: prior.cursor, summary: prior.summary, artifacts: [...prior.artifacts], recordedAt: prior.recordedAt, execution: task.execution ? clone(task.execution) : null}
      : {cursor: 0, summary: null, artifacts: [], recordedAt: task.boundAt ?? null, execution: task.execution ? clone(task.execution) : null};
    const correction = `[任务主管] 任务「${task.title}」已暂停：${detail}。请核对目标、写入范围与分工，给出改正项后再恢复（resume）。`;
    return {state: 'paused', reason, detail, relatedTaskIds, checkpoint, rollback, correction, handoff: {to: task.ownerSessionId ?? null, at}};
  }
  async function applyOperation(state: PersistedState, operation: BatchOperation): Promise<CoordinationTask> {
    if (operation.action === 'register') {
      const spec = validateTask(operation.spec);
      for (const scope of spec.writeScopes) scope.path = await canonicalScopePath(scope.path);
      const prior = state.tasks.find(task => task.id === spec.id);
      if (prior) { mutable(prior); if (JSON.stringify(prior.spec) !== JSON.stringify(spec)) throw new Error('Task ID belongs to different immutable requirements'); return prior; }
      if (spec.dependencies.includes(spec.id) || spec.dependencies.some(id => !state.tasks.some(task => task.id === id))) throw new Error('Dependencies must already exist and cannot reference self');
      const task: CoordinationTask = {...spec, spec, state: 'pending', createdAt: now(), checkpoints: []}; state.tasks.push(task); return task;
    }
    const task = get(state, operation.id); mutable(task);
    const scopeOccupied = (): boolean => state.tasks.some(other => other.id !== task.id && (other.execution || other.writeReservation) && !other.writeRelease
      && other.writeScopes.some(a => task.writeScopes.some(b => overlap(a, b))));
    if (operation.action === 'reserveWrites') {
      if (task.writeReservation) return task;
      if (task.execution || !ready(state).some(row => row.id === task.id)) throw new Error('Write reservation requires a ready unbound task');
      if (scopeOccupied()) throw new Error('Persistent exclusive write scope is occupied');
      task.writeReservation = {id: randomUUID(), reservedAt: now()}; return task;
    }
    if (operation.action === 'bind') {
      const {authorization} = operation, supplied = operation.execution;
      if (!text(supplied?.device) || !text(supplied.sessionId) || !text(supplied.requestId) || !text(supplied.executionId)) throw new Error('Existing execution requires device, sessionId, stable requestId and executionId');
      const execution: ExecutionIdentity = {device: supplied.device, sessionId: supplied.sessionId, requestId: supplied.requestId, executionId: supplied.executionId,
        ...(supplied.source ? {source: clone(supplied.source)} : {})};
      if (state.tasks.some(other => other.writeRelease && other.execution?.device === execution.device && other.execution?.sessionId === execution.sessionId
        && (other.execution?.requestId === execution.requestId || other.execution?.executionId === execution.executionId))) throw new Error('Released execution is permanently retired');
      if (task.execution) {
        if (JSON.stringify(task.execution) === JSON.stringify(execution)) return task;
        throw new Error('Execution already bound; write takeover and duplicate execution are forbidden. Query original session or use an isolated task scope.');
      }
      if (!ready(state).some(row => row.id === task.id) || !task.allowedDevices.includes(execution.device)) throw new Error('Task is not ready or device not allowed');
      if (scopeOccupied()) throw new Error('Persistent exclusive write scope is occupied (including unknown or accepted executions)');
      if (task.authorizedModels.length && (!authorization?.model || !task.authorizedModels.includes(authorization.model))) throw new Error('Original session model is unknown or outside authorizedModels');
      task.execution = clone(execution); task.authorization = authorization; task.state = 'unknown'; task.boundAt = now(); return task;
    }
    if (operation.action === 'checkpoint') {
      const checkpoint = operation.checkpoint;
      if (!task.execution || task.state === 'accepted') throw new Error('Checkpoint requires a bound unaccepted execution');
      if (!Number.isInteger(checkpoint?.cursor) || checkpoint.cursor < 0 || checkpoint.cursor < (task.cursor ?? -1) || !text(checkpoint.summary) || !ids(checkpoint.artifacts)) throw new Error('Checkpoint requires monotonic cursor, summary and artifact references');
      task.cursor = checkpoint.cursor; task.checkpoints.push({...clone(checkpoint), recordedAt: now()}); return task;
    }
    throw new Error('Unsupported batch operation');
  }
  async function observeOriginal(baseline: CoordinationTask): Promise<CoordinationTask> {
    if (!baseline.execution) throw new Error('No bound original execution');
    if (baseline.writeRelease || baseline.state === 'accepted') return clone(baseline);
      const execution = baseline.execution;
      let status: RemoteStatusEnvelope | undefined, record: RemoteTaskRecord | undefined, outcome: RemoteExecutionRecord | undefined;
      let observationError: string | undefined;
      try {
        if (!remote?.status || !remote?.tasks) throw new Error('Original session observation adapter unavailable');
        // Read-only existing bridge recovery happens outside the cross-process lock.
        status = await (remote.observe || remote.status).call(remote, execution.device, execution.sessionId);
        const records = await remote.tasks(execution.device);
        record = records.find(row => row.deviceId === execution.device && row.sessionId === execution.sessionId && row.requestId === execution.requestId);
        outcome = record?.executions?.find(row => row.id === execution.executionId);
        if (status?.session?.sessionId !== execution.sessionId || status.observation?.stale === true || status.observation?.unknown === true || status.observation?.status === 'unknown' || !record || record.observationError) throw new Error('Original session/request cannot be verified');
      } catch (error) { observationError = String((error as Error).message).slice(0, 500); }
    const native = execution.source?.kind === 'native-subagent', liveState = status?.state ?? status?.session?.state;
    if (status?.state && status?.session?.state && JSON.stringify(status.state) !== JSON.stringify(status.session.state)) observationError = 'Conflicting native state envelopes';
    let quiescent = status?.session?.running === false;
    if (native || liveState !== undefined) {
      const validState = liveState && typeof liveState.active === 'boolean' && liveState.running === false
        && seq(liveState.cursor) && liveState.cursor >= 0
        && emptyArray(liveState.pendingInput);
      const terminal = outcome?.endedAt && oneOf(outcome.result, terminalResults);
      // Both sequence numbers have to be present for the cut; a missing pair never cuts.
      const endSeq = outcome?.endSeq, cursor = liveState?.cursor;
      const exactCut = !native || (seq(endSeq) && finite(cursor) && endSeq <= cursor);
      // A cold session has no readable Agent queue. It is idle only under the
      // explicit policy: no live Agent, no pending input and exact terminal proof.
      const cold = validState && liveState?.active === false && liveState?.queue === null && terminal && exactCut;
      const live = validState && liveState?.active === true && emptyArray(liveState?.queue) && exactCut;
      quiescent = quiescent && !!(cold || live);
    }
    const task = clone(baseline);
        const previous = JSON.stringify(task);
        task.state = 'unknown';
        if (observationError) task.observationError = observationError;
        else {
          const running = status?.session?.running;
          if (outcome?.endedAt && oneOf(outcome.result, ['succeeded']) && quiescent) task.state = 'awaiting_acceptance';
          else if (outcome?.endedAt && oneOf(outcome.result, ['failed', 'cancelled']) && quiescent) task.state = 'failed';
          else if (record?.delivery === 'accepted' && running === true) task.state = 'running';
          const waitCursor = record?.waitCursor;
          if (count(waitCursor)) task.cursor = Math.max(task.cursor ?? -1, waitCursor);
          task.observation = {state: task.state, delivery: record?.delivery, sessionRunning: running, quiescent, result: outcome?.result};
          delete task.observationError;
        }
        // Preserve the last *changed* observation time; identical polls need no state publication.
        if (JSON.stringify(task) !== previous) { task.observedAt = now(); task.lastChangedAt = task.observedAt; }
    return task;
  }
  const publishObservation = (baseline: CoordinationTask, observed: CoordinationTask): Promise<CoordinationTask> => run(state => {
    const task = get(state, baseline.id);
    if (JSON.stringify(task) !== JSON.stringify(baseline)) throw new Error('Coordination changed during observation; reconcile again without replaying execution');
    Object.assign(task, observed);
    if (!observed.observationError) delete task.observationError;
    return task;
  });
  const api: CoordinationApi = {
    snapshot: async () => {
      if (closed) throw new Error('Coordination is closed');
      await queue;
      const state = await loadState();
      return clone({version: state.version, tasks: state.tasks, ready: ready(state), observationFreshness: 'historical; reconcile for a fresh sample', writeClaims: state.tasks.filter(task => (task.execution || task.writeReservation) && !task.writeRelease && task.writeScopes.length).map(task => ({taskId: task.id, scopes: task.writeScopes, state: task.state})), autoExecution: false});
    },
    batch: async operations => {
      if (!Array.isArray(operations) || !operations.length || operations.length > 1000) throw new Error('Batch requires 1..1000 explicit operations');
      // Freeze input before any asynchronous observation. Caller cannot alter validated identities.
      const prepared = clone(operations);
      for (const operation of prepared) {
        if (!['register', 'reserveWrites', 'bind', 'checkpoint'].includes(operation?.action)) throw new Error('Unsupported batch operation');
        if (operation.action === 'bind') operation.authorization = await authorizationFor(operation.execution);
      }
      return run(async state => {
        const results: CoordinationTask[] = [];
        for (const operation of prepared) results.push(clone(await applyOperation(state, operation)));
        return results;
      });
    },
    reserveWrites: async id => (await api.batch([{action: 'reserveWrites', id}]))[0],
    reserveMany: taskIds => api.batch(taskIds.map((id): BatchOperation => ({action: 'reserveWrites', id}))),
    register: async spec => (await api.batch([{action: 'register', spec}]))[0],
    registerMany: specs => api.batch(specs.map((spec): BatchOperation => ({action: 'register', spec}))),
    bind: async (id, execution) => (await api.batch([{action: 'bind', id, execution}]))[0],
    bindMany: entries => api.batch(entries.map((entry): BatchOperation => ({action: 'bind', id: entry.id, execution: entry.execution}))),
    checkpoint: async (id, checkpoint) => (await api.batch([{action: 'checkpoint', id, checkpoint}]))[0],
    checkpointMany: entries => api.batch(entries.map((entry): BatchOperation => ({action: 'checkpoint', id: entry.id, checkpoint: entry.checkpoint}))),
    recommend: async id => {
      const task = get(await api.snapshot(), id);
      return recommendDevices(task, await deviceProvider(), {now: now(), maxAgeMs});
    },
    reconcile: async id => {
      const baseline = get(await api.snapshot(), id);
      if (baseline.writeRelease || baseline.state === 'accepted') return baseline;
      const observed = await observeOriginal(baseline), sampledAt = now();
      const saved = await publishObservation(baseline, observed);
      return {...saved, observedAt: sampledAt, sampledAt};
    },
    reviewArtifacts: (id, review) => run(state => {
      const task = get(state, id); mutable(task);
      if (task.state !== 'awaiting_acceptance') throw new Error('Artifacts must await acceptance before review');
      if (!text(review?.reviewerSessionId) || review.reviewerSessionId === task.execution?.sessionId || !text(review.evidence)) throw new Error('Review requires an independent supervisor session and concrete review evidence');
      if (!Array.isArray(review.artifacts) || review.artifacts.length !== task.artifacts.length) throw new Error('Review must cover every registered artifact');
      const artifacts = task.artifacts.map((artifact: TaskArtifact): ArtifactIdentity => {
        const checked = review.artifacts?.find(row => row.path === artifact.path);
        if (!checked || !/^[a-f0-9]{64}$/.test(checked.sha256 || '') || (artifact.sha256 && checked.sha256 !== artifact.sha256)) throw new Error('Reviewed digest must match immutable registered paths and any predeclared digest');
        return {path: artifact.path, sha256: checked.sha256};
      });
      task.artifactReview = {artifacts, evidence: review.evidence, reviewerSessionId: review.reviewerSessionId, reviewedAt: now()};
      return task;
    }),
    accept: async id => {
      // Recheck the original session immediately before reading artifacts, outside the lock.
      const original = get(await api.snapshot(), id);
      const baseline = await observeOriginal(original);
      if (baseline.state === 'accepted') return baseline;
      if (baseline.state !== 'awaiting_acceptance') {
        await publishObservation(original, baseline);
        throw new Error('Original execution must settle and session must be idle before artifact acceptance');
      }
      const expected = baseline.artifacts.map((declared: TaskArtifact): ArtifactIdentity => {
        const artifact = declared.sha256 ? declared : baseline.artifactReview?.artifacts.find(row => row.path === declared.path);
        if (!artifact?.sha256) throw new Error('Artifact criterion requires independent review and a locked expected digest before actual file acceptance');
        return {path: artifact.path, sha256: artifact.sha256};
      });
      const receipt = artifactVerifier ? await artifactVerifier(clone({taskId: id, execution: baseline.execution, artifacts: expected})) : null;
      return run(async state => {
      const task = get(state, id);
      if (task.supervision?.hold) throw new Error('Task is paused for supervision; resume after the digital supervisor corrects it');
      if (JSON.stringify(task) !== JSON.stringify(original)) throw new Error('Coordination changed before acceptance; review the original execution again');
      Object.assign(task, baseline);
      delete task.observationError;
      const checks: ArtifactCheck[] = [];
      if (receipt != null) {
        if (receipt.method !== 'trusted-remote-sha256' || !text(receipt.evidence) || JSON.stringify(receipt.execution) !== JSON.stringify(task.execution)
          || !Array.isArray(receipt.checks) || receipt.checks.length !== expected.length
          || expected.some(artifact => !receipt.checks?.some((check: ArtifactCheck) => check.path === artifact.path && check.sha256 === artifact.sha256 && Number.isSafeInteger(check.size) && check.size >= 0 && check.size <= 64 * 1024 * 1024))) throw new Error('Invalid trusted artifact verifier receipt');
        task.state = 'accepted'; task.acceptance = {verifiedAt: now(), ...clone(receipt)}; return task;
      }
      for (const declared of task.artifacts) {
        const artifact = declared.sha256 ? declared : task.artifactReview?.artifacts.find(row => row.path === declared.path);
        if (!artifact?.sha256) throw new Error('Artifact criterion requires independent review and a locked expected digest before actual file acceptance');
        const path = await realpath(artifact.path);
        const allowed = await verifyRoots();
        if (!allowed.some(root => path === root || (!relative(root, path).startsWith('..') && !isAbsolute(relative(root, path))))) throw new Error('Artifact is outside trusted local verification roots; remote artifacts need a verifier adapter');
        const identity = await lstat(path);
        const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
        try {
          const before = await handle.stat();
          if (!(await handleStillResolvesTo(handle, path)) || before.ino !== identity.ino || before.dev !== identity.dev) throw new Error('Artifact identity changed during open');
          if (!before.isFile() || before.size > 64 * 1024 * 1024) throw new Error('Artifact must be a regular file of at most 64 MiB');
          const sha256 = digest(await handle.readFile()), after = await handle.stat();
          if (!(await handleStillResolvesTo(handle, path)) || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs || sha256 !== artifact.sha256) throw new Error('Artifact changed or failed declared SHA-256 acceptance');
          await verifyRoots();
          checks.push({path, sha256, size: after.size});
        } finally { await handle.close(); }
      }
      task.state = 'accepted'; task.acceptance = {verifiedAt: now(), method: 'actual-file-sha256', checks}; return task;
      });
    },
    releaseWrites: async id => {
      const baseline = get(await api.snapshot(), id);
      if (baseline.supervision?.hold) throw new Error('Task is paused for supervision; resume after the digital supervisor corrects it');
      if (baseline.writeRelease) return baseline;
      const execution = baseline.execution;
      if (!execution || !['accepted', 'failed'].includes(baseline.state)) throw new Error('Write release requires a terminal accepted or failed execution; unknown retains claims');
      if (typeof fenceExecution !== 'function') throw new Error('Trusted execution fence adapter unavailable');
      const receipt = await fenceExecution(clone({taskId: id, execution, writeScopes: baseline.writeScopes}));
      if (!receipt || !oneOf(receipt.method, ['native-drain', 'os-fence']) || !text(receipt.evidence)
        || !finite(receipt.fencedAt) || receipt.fencedAt > now() || receipt.fencedAt < (baseline.boundAt ?? -Infinity)
        || JSON.stringify(receipt.execution) !== JSON.stringify(execution)) throw new Error('Trusted execution fence receipt required');
      return run(state => {
        const task = get(state, id);
        if (JSON.stringify(task) !== JSON.stringify(baseline)) throw new Error('Coordination changed during fencing; retry release against current execution');
        // The CAS above proved the task still carries the baseline execution.
        task.writeRelease = {...clone(receipt), executionKey: executionKey(execution), releasedAt: now()}; return task;
      });
    },
    supervise: async input => {
      const stallMs = input?.stallMs ?? DEFAULT_STALL_MS;
      if (!Number.isSafeInteger(stallMs) || stallMs <= 0) throw new Error('stallMs must be a positive integer');
      if (input?.drift !== undefined && (!Array.isArray(input.drift) || input.drift.length > MAX_DRIFT_REPORTS)) throw new Error('drift must be a bounded list of task reports');
      const driftReports = (input?.drift ?? []).map(row => {
        if (!text(row?.taskId) || !text(row?.detail)) throw new Error('Each drift report requires taskId and detail');
        return {taskId: row.taskId as string, detail: row.detail as string};
      });
      return run(state => {
        const at = now();
        const active = state.tasks.filter(task => (task.execution || task.writeReservation) && !task.writeRelease);
        const findings: SupervisionFinding[] = [];
        const add = (taskId: string, reason: SupervisionReason, detail: string, relatedTaskIds: string[] = []): void => {
          if (!findings.some(row => row.taskId === taskId && row.reason === reason && row.detail === detail)) {
            findings.push({taskId, reason, detail, relatedTaskIds});
          }
        };
        for (let i = 0; i < active.length; i++) for (let j = i + 1; j < active.length; j++) {
          const first = active[i], second = active[j];
          if (!first?.writeScopes.length || !second?.writeScopes.length) continue;
          const conflicts = first.writeScopes.filter(scope => second.writeScopes.some(other => overlap(scope, other)));
          if (!conflicts.length) continue;
          const paths = [...new Set(conflicts.map(scope => scope.path))].join('、');
          add(first.id, 'scope-conflict', `写入范围 ${paths} 同时被 ${first.id} 与 ${second.id} 占用`, [second.id]);
          add(second.id, 'scope-conflict', `写入范围 ${paths} 同时被 ${second.id} 与 ${first.id} 占用`, [first.id]);
        }
        for (const task of active) {
          const last = task.checkpoints.at(-1);
          if (!last) continue;
          for (const artifact of last.artifacts) {
            const path = artifactPath(artifact);
            if (!path) continue;
            if (task.writeScopes.some(scope => insidePath(path, scope.path)) || task.artifacts.some(artifactRow => artifactRow.path === path)) continue;
            const other = active.find(row => row.id !== task.id && row.writeScopes.some(scope => insidePath(path, scope.path)));
            if (other) add(task.id, 'scope-conflict', `检查点产物 ${path} 落入 ${other.id} 的写入范围`, [other.id]);
            else add(task.id, 'direction-drift', `检查点产物 ${path} 超出 ${task.id} 的写入范围与验收产物`, []);
          }
        }
        for (const report of driftReports) {
          const task = state.tasks.find(row => row.id === report.taskId);
          if (!task) throw new Error('Unknown coordination task');
          if (!active.some(row => row.id === report.taskId)) throw new Error('Drift report requires an active task');
          add(task.id, 'direction-drift', `主管报告方向偏离：${report.detail}`, []);
        }
        for (const task of active) {
          if (task.state !== 'running' || !task.execution) continue;
          const progressAt = task.checkpoints.at(-1)?.recordedAt ?? task.boundAt ?? task.createdAt;
          if (at - progressAt >= stallMs) add(task.id, 'stalled', `自绑定或上次检查点（${new Date(progressAt).toISOString()}）起超过 ${stallMs}ms 没有新的检查点`, []);
        }
        const paused: string[] = [], alreadyPaused: string[] = [], conclusions: SupervisionConclusion[] = [];
        const byTask = new Map<string, SupervisionFinding[]>();
        for (const finding of findings) byTask.set(finding.taskId, [...(byTask.get(finding.taskId) ?? []), finding]);
        for (const [taskId, rows] of byTask) {
          const task = get(state, taskId);
          if (task.supervision?.hold) { if (!alreadyPaused.includes(taskId)) alreadyPaused.push(taskId); continue; }
          if (task.writeRelease || task.state === 'accepted' || task.state === 'failed') continue;
          const hold = supervisionHold(task, rows, at);
          task.supervision = {history: task.supervision?.history ?? [], hold};
          task.lastChangedAt = at;
          paused.push(taskId);
          conclusions.push({taskId, to: hold.handoff.to, reason: hold.reason, correction: hold.correction, at: hold.handoff.at, checkpoint: clone(hold.checkpoint), rollback: clone(hold.rollback)});
        }
        return clone({at, findings, paused, alreadyPaused, conclusions});
      });
    },
    resume: async id => run(state => {
      const task = get(state, id);
      if (!task.supervision?.hold) return task;
      const history = [...(task.supervision.history ?? []), task.supervision.hold].slice(-10);
      task.supervision = {history, resumedAt: now()};
      task.lastChangedAt = now();
      return task;
    }),
    async close() { await queue; closed = true; },
  };
  await run(state => { for (const task of state.tasks) if (task.state === 'running') { task.state = 'unknown'; task.observationError = 'Coordinator restarted; reconcile original execution before trusting liveness'; } return null; });
  return api;
}
