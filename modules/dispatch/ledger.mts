import {
  chmodSync,
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Task } from '@a2a-js/sdk';
import { isFinished, type ArtifactEvidence, type DispatchRecord, type ExecutionRecord, type RecordOfWork, type WorkerRoute, type WorkLedger, type WorkRequest, type WorkState } from './types.mjs';

const STATES: ReadonlySet<WorkState> = new Set(['submitted', 'working', 'completed', 'failed', 'canceled', 'input_required', 'rejected']);
const CALLBACKS = new Set(['pending', 'delivered', 'deferred']);
const TASK_STATES = new Set([
  'TASK_STATE_UNSPECIFIED',
  'TASK_STATE_SUBMITTED',
  'TASK_STATE_WORKING',
  'TASK_STATE_COMPLETED',
  'TASK_STATE_FAILED',
  'TASK_STATE_CANCELED',
  'TASK_STATE_INPUT_REQUIRED',
  'TASK_STATE_REJECTED',
  'TASK_STATE_AUTH_REQUIRED',
]);

function cloneTask(task: Task): Task {
  return Task.fromJSON(JSON.parse(JSON.stringify(Task.toJSON(task))));
}

function decodeRemoteTask(value: unknown, source: string): Task {
  if (!isObject(value)) fail(`${source}.remoteTask must be an object`);
  const id = requireString(value.id, `${source}.remoteTask.id`, true);
  const status = value.status;
  if (!isObject(status)) fail(`${source}.remoteTask.status must be an object`);
  if (typeof status.state !== 'string' || !TASK_STATES.has(status.state)) {
    fail(`${source}.remoteTask.status.state is not a known task state`);
  }
  let task: Task;
  try {
    task = Task.fromJSON(value);
  } catch (error) {
    fail(`${source}.remoteTask is not a valid A2A task: ${(error as Error).message}`);
  }
  if (task.id !== id || task.status === undefined) fail(`${source}.remoteTask is not a valid A2A task`);
  return task;
}

function toStoredShape(row: RecordOfWork): RecordOfWork {
  if (row.kind === 'dispatch' && row.remoteTask !== undefined) {
    return { ...row, remoteTask: Task.toJSON(row.remoteTask) as Task };
  }
  return row;
}

function sameContent(left: RecordOfWork, right: RecordOfWork): boolean {
  if (left.kind !== right.kind) return false;
  return isDeepStrictEqual(
    { ...left, revision: 0, updatedAt: 0 },
    { ...right, revision: 0, updatedAt: 0 },
  );
}

function fail(message: string): never {
  throw new Error(`work ledger: ${message}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, field: string, nonEmpty = false): string {
  if (typeof value !== 'string' || (nonEmpty && value.length === 0)) fail(`${field} must be a string`);
  return value;
}

function optionalString(value: unknown, field: string): void {
  if (value !== undefined && typeof value !== 'string') fail(`${field} must be a string`);
}

function requireNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${field} must be a finite number`);
  return value;
}

function requireBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') fail(`${field} must be a boolean`);
  return value;
}

function requireState(value: unknown, field: string): WorkState {
  if (typeof value !== 'string' || !STATES.has(value as WorkState)) fail(`${field} is not a known work state`);
  return value as WorkState;
}

function requireCallback(value: unknown, field: string): 'pending' | 'delivered' | 'deferred' {
  if (typeof value !== 'string' || !CALLBACKS.has(value)) fail(`${field} is not a known callback state`);
  return value as 'pending' | 'delivered' | 'deferred';
}

function validateWork(value: unknown, field: string): WorkRequest {
  if (!isObject(value)) fail(`${field} must be an object`);
  const prompt = requireString(value.prompt, `${field}.prompt`);
  const cwd = requireString(value.cwd, `${field}.cwd`);
  const worker = requireString(value.worker, `${field}.worker`, true);
  if (!Array.isArray(value.artifacts) || value.artifacts.some(item => typeof item !== 'string')) fail(`${field}.artifacts must be a string array`);
  return { prompt, cwd, worker, artifacts: [...value.artifacts as string[]] };
}

function validateRoute(value: unknown): WorkerRoute {
  if (!isObject(value)) fail('route must be an object');
  const id = requireString(value.id, 'route.id', true);
  const description = requireString(value.description, 'route.description');
  const provider = requireString(value.provider, 'route.provider', true);
  const model = requireString(value.model, 'route.model', true);
  optionalString(value.reasoningEffort, 'route.reasoningEffort');
  optionalString(value.agentPreset, 'route.agentPreset');
  return {
    id, description, provider, model,
    ...(value.reasoningEffort === undefined ? {} : { reasoningEffort: value.reasoningEffort as string }),
    ...(value.agentPreset === undefined ? {} : { agentPreset: value.agentPreset as string }),
  };
}

function validateArtifacts(value: unknown): ArtifactEvidence[] {
  if (!Array.isArray(value)) fail('artifacts must be an array');
  return value.map((item, index) => {
    if (!isObject(item)) fail(`artifacts[${index}] must be an object`);
    const path = requireString(item.path, `artifacts[${index}].path`);
    if (item.bytes !== undefined) {
      if (typeof item.bytes !== 'number' || !Number.isFinite(item.bytes) || item.bytes < 0) fail(`artifacts[${index}].bytes must be a non-negative number`);
    }
    optionalString(item.sha256, `artifacts[${index}].sha256`);
    optionalString(item.base64, `artifacts[${index}].base64`);
    optionalString(item.error, `artifacts[${index}].error`);
    return {
      path,
      ...(item.bytes === undefined ? {} : { bytes: item.bytes as number }),
      ...(item.sha256 === undefined ? {} : { sha256: item.sha256 as string }),
      ...(item.base64 === undefined ? {} : { base64: item.base64 as string }),
      ...(item.error === undefined ? {} : { error: item.error as string }),
    };
  });
}

function validateRecord(value: unknown, source: string): RecordOfWork {
  if (!isObject(value)) fail(`${source} is not a JSON object`);
  const id = requireString(value.id, `${source}.id`, true);
  const kind = value.kind;
  if (kind !== 'execution' && kind !== 'dispatch') fail(`${source}.kind must be execution or dispatch`);
  const work = validateWork(value.work, `${source}.work`);
  const messageId = requireString(value.messageId, `${source}.messageId`, true);
  const state = requireState(value.state, `${source}.state`);
  const cancelRequested = requireBoolean(value.cancelRequested, `${source}.cancelRequested`);
  optionalString(value.observationError, `${source}.observationError`);
  const createdAt = requireNumber(value.createdAt, `${source}.createdAt`);
  const updatedAt = requireNumber(value.updatedAt, `${source}.updatedAt`);
  if (typeof value.revision !== 'number' || !Number.isInteger(value.revision) || value.revision < 1) fail(`${source}.revision must be a positive integer`);
  const revision = value.revision;
  const observationError = value.observationError as string | undefined;
  if (kind === 'execution') {
    const principal = requireString(value.principal, `${source}.principal`, true);
    const contextId = requireString(value.contextId, `${source}.contextId`);
    const sessionId = requireString(value.sessionId, `${source}.sessionId`, true);
    const requestId = requireString(value.requestId, `${source}.requestId`, true);
    optionalString(value.executionSessionId, `${source}.executionSessionId`);
    const route = validateRoute(value.route);
    const admitted = requireBoolean(value.admitted, `${source}.admitted`);
    const artifacts = validateArtifacts(value.artifacts);
    optionalString(value.summary, `${source}.summary`);
    optionalString(value.reason, `${source}.reason`);
    return {
      kind, id, principal, messageId, contextId, work, sessionId,
      ...(value.executionSessionId === undefined ? {} : { executionSessionId: value.executionSessionId as string }),
      requestId, route, state, admitted, cancelRequested,
      ...(value.summary === undefined ? {} : { summary: value.summary as string }),
      ...(value.reason === undefined ? {} : { reason: value.reason as string }),
      ...(observationError === undefined ? {} : { observationError }),
      artifacts, createdAt, updatedAt, revision,
    };
  }
  const ownerSessionId = requireString(value.ownerSessionId, `${source}.ownerSessionId`, true);
  const device = requireString(value.device, `${source}.device`, true);
  optionalString(value.remoteTaskId, `${source}.remoteTaskId`);
  if (value.sendStarted !== undefined) requireBoolean(value.sendStarted, `${source}.sendStarted`);
  if (value.remoteTask !== undefined && !isObject(value.remoteTask)) fail(`${source}.remoteTask must be an object`);
  const callback = requireCallback(value.callback, `${source}.callback`);
  optionalString(value.callbackError, `${source}.callbackError`);
  return {
    kind, id, ownerSessionId, device, work, messageId,
    ...(value.sendStarted === undefined ? {} : { sendStarted: value.sendStarted as boolean }),
    ...(value.remoteTaskId === undefined ? {} : { remoteTaskId: value.remoteTaskId as string }),
    ...(value.remoteTask === undefined ? {} : { remoteTask: decodeRemoteTask(value.remoteTask, source) }),
    state, ...(observationError === undefined ? {} : { observationError }),
    cancelRequested, callback,
    ...(value.callbackError === undefined ? {} : { callbackError: value.callbackError as string }),
    createdAt, updatedAt, revision,
  };
}

function fileName(id: string): string {
  return `${createHash('sha256').update(id).digest('hex')}.json`;
}

function cloneRecord(record: RecordOfWork): RecordOfWork {
  if (record.kind === 'dispatch' && record.remoteTask !== undefined) {
    const { remoteTask, ...rest } = record;
    return { ...structuredClone(rest), remoteTask: cloneTask(remoteTask) };
  }
  return structuredClone(record);
}

function ensureDirectory(dir: string): string {
  let info;
  try {
    info = lstatSync(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (info !== undefined) {
    if (info.isSymbolicLink()) fail(`directory ${dir} must not be a symbolic link`);
    if (!info.isDirectory()) fail(`${dir} is not a directory`);
    chmodSync(dir, 0o700);
    return dir;
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  return dir;
}

function syncDirectory(dir: string): void {
  const fd = openSync(dir, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function persistRecord(dir: string, record: RecordOfWork): void {
  const target = join(dir, fileName(record.id));
  try {
    const info = lstatSync(target);
    if (info.isSymbolicLink()) fail(`record ${record.id} must not be a symbolic link`);
    if (!info.isFile()) fail(`record ${record.id} is not a regular file`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const temp = join(dir, `.${fileName(record.id)}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`);
  let fd: number | undefined;
  try {
    fd = openSync(temp, 'wx', 0o600);
    writeFileSync(fd, JSON.stringify(toStoredShape(record)));
    chmodSync(temp, 0o600);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(temp, target);
  } catch (error) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // The temp file is removed below regardless of descriptor state.
      }
    }
    try {
      unlinkSync(temp);
    } catch {
      // The temp file may not have been created or may already have been removed.
    }
    throw error;
  }
  try {
    syncDirectory(dir);
  } catch (error) {
    // Some filesystems (notably Windows) cannot fsync a directory. The
    // record itself was flushed before rename. Report unexpected I/O faults.
    const code = (error as NodeJS.ErrnoException).code;
    if (!['EINVAL', 'ENOTSUP', 'EPERM', 'EISDIR'].includes(code ?? '')) process.emitWarning(`Dispatch directory sync failed (${code ?? 'unknown'})`);
  }
}

function loadRecords(dir: string): Map<string, RecordOfWork> {
  const records = new Map<string, RecordOfWork>();
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith('.json')) continue;
    const path = join(dir, entry);
    const info = lstatSync(path);
    if (info.isSymbolicLink()) fail(`record file ${entry} must not be a symbolic link`);
    if (!info.isFile()) fail(`record file ${entry} is not a regular file`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      fail(`record file ${entry} is not valid JSON: ${(error as Error).message}`);
    }
    const record = validateRecord(parsed, entry);
    if (fileName(record.id) !== entry) fail(`record file ${entry} does not match record id ${record.id}`);
    if (records.has(record.id)) fail(`duplicate record id ${record.id}`);
    records.set(record.id, record);
  }
  return records;
}

function immutableFields(record: RecordOfWork): string[] {
  return record.kind === 'execution'
    ? ['id', 'kind', 'principal', 'messageId', 'contextId', 'requestId', 'sessionId', 'work', 'route', 'createdAt']
    : ['id', 'kind', 'ownerSessionId', 'device', 'messageId', 'work', 'createdAt'];
}

function assertImmutable(previous: RecordOfWork, next: RecordOfWork): void {
  for (const field of immutableFields(previous)) {
    if (!isDeepStrictEqual(Reflect.get(previous, field), Reflect.get(next, field))) {
      fail(`field ${field} is immutable`);
    }
  }
  if (previous.kind === 'execution' && next.kind === 'execution') {
    if (previous.executionSessionId !== undefined && next.executionSessionId !== previous.executionSessionId) {
      fail('field executionSessionId is immutable once bound');
    }
    if (previous.admitted && !next.admitted) fail('field admitted cannot revert to false');
    if (isFinished(previous.state)) {
      for (const field of ['summary', 'reason', 'artifacts'] as const) {
        if (!isDeepStrictEqual(Reflect.get(previous, field), Reflect.get(next, field))) {
          fail(`field ${field} is immutable once record is terminal`);
        }
      }
    }
  }
  if (previous.cancelRequested && !next.cancelRequested) fail('field cancelRequested cannot revert to false');
  if (previous.kind === 'dispatch' && next.kind === 'dispatch') {
    if (previous.sendStarted && !next.sendStarted) fail('field sendStarted cannot revert to false');
    if (previous.remoteTaskId !== undefined && next.remoteTaskId !== previous.remoteTaskId) {
      fail('field remoteTaskId is immutable once bound');
    }
    if (previous.callback === 'delivered' && next.callback !== 'delivered') {
      fail('field callback cannot revert after delivery');
    }
  }
  if (previous.state === 'working' && next.state === 'submitted') fail('state cannot regress from working to submitted');
  if (isFinished(previous.state) && next.state !== previous.state) {
    fail(`state ${previous.state} is terminal`);
  }
}

/** Open the directory-backed work ledger, loading a new instance from disk on every call. */
export function openWorkLedger(dir: string): WorkLedger {
  const root = resolve(dir);
  ensureDirectory(root);
  const records = loadRecords(root);
  const listeners = new Set<(row: RecordOfWork) => void>();

  const publish = (record: RecordOfWork): void => {
    for (const listener of [...listeners]) {
      try {
        listener(cloneRecord(record));
      } catch {
        // Listener failures are isolated from persisted commits and other listeners.
      }
    }
  };

  const ledger: WorkLedger = {
    get(id) {
      const record = records.get(id);
      return record === undefined ? undefined : cloneRecord(record);
    },
    list() {
      return [...records.values()].map(cloneRecord);
    },
    insert(row) {
      if (!isObject(row) || (row.revision !== 0 && row.revision !== 1)) {
        fail('insert.revision must be 0 or 1');
      }
      const candidate = validateRecord(toStoredShape({ ...row, revision: 1 } as RecordOfWork), 'insert');
      const previous = records.get(candidate.id);
      if (previous !== undefined) {
        if (!sameContent(previous, candidate)) fail(`record ${candidate.id} already exists with different content`);
        return cloneRecord(previous) as typeof row;
      }
      const committed = { ...candidate, revision: 1, updatedAt: Date.now() } as RecordOfWork;
      persistRecord(root, committed);
      records.set(committed.id, committed);
      publish(committed);
      return cloneRecord(committed) as typeof row;
    },
    update(id, change) {
      const previous = records.get(id);
      if (previous === undefined) fail(`record ${id} does not exist`);
      const returned = change(cloneRecord(previous) as never);
      const adjusted = isObject(returned)
        ? ({ ...returned, revision: previous.revision, updatedAt: previous.updatedAt } as RecordOfWork)
        : (returned as RecordOfWork);
      const candidate = validateRecord(toStoredShape(adjusted), `update ${id}`);
      if (candidate.id !== id) fail('update cannot change record id');
      assertImmutable(previous, candidate);
      if (sameContent(previous, candidate)) return cloneRecord(previous) as never;
      const committed = {
        ...candidate,
        revision: previous.revision + 1,
        updatedAt: Math.max(Date.now(), previous.updatedAt + 1),
      } as RecordOfWork;
      persistRecord(root, committed);
      records.set(id, committed);
      publish(committed);
      return cloneRecord(committed) as never;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return ledger;
}

export type { DispatchRecord, ExecutionRecord };
