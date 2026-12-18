import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  AgentCard,
  Message,
  Role,
  Task,
  TaskState,
  type AgentCard as AgentCardType,
  type Artifact,
  type CancelTaskRequest,
  type GetTaskRequest,
  type ListTasksRequest,
  type ListTasksResponse,
  type SendMessageRequest,
  type StreamResponse as StreamResponseType,
  type SubscribeToTaskRequest,
  type TaskArtifactUpdateEvent,
  type TaskStatusUpdateEvent,
} from '@a2a-js/sdk';
import {
  type A2ARequestHandler,
  JsonRpcTransportHandler,
  ServerCallContext,
  validateVersion,
} from '@a2a-js/sdk/server';
import {
  A2AError,
  JsonRpcRequestMalformedError,
  JsonRpcTaskNotFoundError,
  JsonRpcTransportError,
  JsonRpcUnsupportedOperationError,
  JsonRpcVersionNotSupportedError,
} from '@a2a-js/sdk/errors';
import { formatSSEErrorEvent, formatSSEEvent, SSE_HEADERS } from '@a2a-js/sdk';
import {
  ClientFactory,
  DefaultAgentCardResolver,
  JsonRpcTransportFactory,
} from '@a2a-js/sdk/client';
import { WorkInputError } from './execution.mjs';
import { isFinished, type ArtifactEvidence, type ExecutionRecord, type ExecutionService, type PeerClient, type WorkRequest, type WorkerRoute } from './types.mjs';

const MAX_BODY_BYTES = 256 * 1024;
const MAX_INLINE_BYTES = 256 * 1024;
const MAX_ARTIFACTS = 16;
const MAX_PAGE_SIZE = 20;
const MAX_HISTORY_LENGTH = 100;
const CARD_PATH = '/.well-known/agent-card.json';
const JSONRPC_VERSION = '2.0';

type JsonRecord = Record<string, unknown>;
type NodeHandler = (req: IncomingMessage, res: ServerResponse) => void;

interface A2AHandlerOptions {
  service: ExecutionService;
  name: string;
  endpoint: string;
  workers: WorkerRoute[];
  defaultCwd: string;
  defaultWorker: string;
  authenticate: (authorization: string | undefined) => string | undefined;
  signal: AbortSignal;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rpcError(code: number, message: string): JsonRpcTransportError {
  return new JsonRpcTransportError({
    jsonrpc: JSONRPC_VERSION,
    id: null,
    error: { code, message },
  });
}

function safeRpcError(error: unknown): { code: number; message: string; data?: unknown } {
  if (error instanceof A2AError) return JsonRpcTransportHandler.mapToJSONRPCError(error);
  return { code: -32603, message: 'Internal error' };
}

function malformed(message = 'Invalid request.'): never {
  throw new JsonRpcRequestMalformedError({ message });
}

function principalOf(context: ServerCallContext): string {
  const principal = context.state.get('dsh.principal');
  if (typeof principal !== 'string' || principal.length === 0) malformed();
  return principal;
}

function signalOf(context: ServerCallContext): AbortSignal {
  const signal = context.state.get('dsh.signal');
  if (!(signal instanceof AbortSignal)) throw rpcError(-32603, 'Internal error');
  return signal;
}

function stateOf(record: ExecutionRecord): TaskState {
  switch (record.state) {
    case 'submitted': return TaskState.TASK_STATE_SUBMITTED;
    case 'working': return TaskState.TASK_STATE_WORKING;
    case 'completed': return TaskState.TASK_STATE_COMPLETED;
    case 'failed': return TaskState.TASK_STATE_FAILED;
    case 'canceled': return TaskState.TASK_STATE_CANCELED;
    case 'input_required': return TaskState.TASK_STATE_INPUT_REQUIRED;
    case 'rejected': return TaskState.TASK_STATE_REJECTED;
    default: return TaskState.TASK_STATE_UNSPECIFIED;
  }
}

function stateName(state: TaskState): string {
  switch (state) {
    case TaskState.TASK_STATE_SUBMITTED: return 'TASK_STATE_SUBMITTED';
    case TaskState.TASK_STATE_WORKING: return 'TASK_STATE_WORKING';
    case TaskState.TASK_STATE_COMPLETED: return 'TASK_STATE_COMPLETED';
    case TaskState.TASK_STATE_FAILED: return 'TASK_STATE_FAILED';
    case TaskState.TASK_STATE_CANCELED: return 'TASK_STATE_CANCELED';
    case TaskState.TASK_STATE_INPUT_REQUIRED: return 'TASK_STATE_INPUT_REQUIRED';
    case TaskState.TASK_STATE_REJECTED: return 'TASK_STATE_REJECTED';
    case TaskState.TASK_STATE_AUTH_REQUIRED: return 'TASK_STATE_AUTH_REQUIRED';
    case TaskState.TASK_STATE_UNSPECIFIED: return 'TASK_STATE_UNSPECIFIED';
    default: return 'TASK_STATE_UNSPECIFIED';
  }
}

function displayStatus(record: ExecutionRecord): string {
  if (record.summary !== undefined) return record.summary;
  switch (record.state) {
    case 'submitted': return 'Task accepted.';
    case 'working': return 'Task is in progress.';
    case 'completed': return 'Task completed.';
    case 'failed': return 'Task failed.';
    case 'canceled': return 'Task canceled.';
    case 'input_required': return 'Task requires additional input.';
    case 'rejected': return 'Task was not accepted.';
    default: return 'Task status unavailable.';
  }
}

function safeArtifactPart(evidence: ArtifactEvidence, remaining: { bytes: number }): JsonRecord {
  const metadata: JsonRecord = {};
  if (typeof evidence.bytes === 'number' && Number.isSafeInteger(evidence.bytes) && evidence.bytes >= 0) {
    metadata.bytes = evidence.bytes;
  }
  if (typeof evidence.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(evidence.sha256)) {
    metadata.sha256 = evidence.sha256.toLowerCase();
  }
  if (evidence.error !== undefined) metadata.error = 'Could not read declared artifact.';

  if (typeof evidence.base64 === 'string' && evidence.base64.length <= Math.ceil(MAX_INLINE_BYTES * 4 / 3) + 4) {
    const bytes = Buffer.from(evidence.base64, 'base64');
    const canonical = bytes.toString('base64') === evidence.base64;
    if (canonical && bytes.length <= remaining.bytes
      && (evidence.bytes === undefined || evidence.bytes === bytes.length)) {
      remaining.bytes -= bytes.length;
      return { raw: evidence.base64, mediaType: 'application/octet-stream', metadata };
    }
  }

  const descriptor: JsonRecord = {};
  if (typeof evidence.bytes === 'number' && Number.isSafeInteger(evidence.bytes) && evidence.bytes >= 0) descriptor.bytes = evidence.bytes;
  if (typeof evidence.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(evidence.sha256)) descriptor.sha256 = evidence.sha256.toLowerCase();
  if (evidence.error !== undefined) descriptor.error = 'Could not read declared artifact.';
  return {
    data: descriptor,
    mediaType: 'application/json',
    metadata,
  };
}

/** Convert an owned execution into the stable public A2A Task representation. */
export function taskOf(record: ExecutionRecord): Task {
  const statusMessage = Message.fromJSON({
    messageId: `status-${record.id}-${record.revision}`,
    taskId: record.id,
    contextId: record.contextId,
    role: 'ROLE_AGENT',
    parts: [{ text: displayStatus(record), mediaType: 'text/plain' }],
  });
  const userMessage = Message.fromJSON({
    messageId: record.messageId,
    taskId: record.id,
    contextId: record.contextId,
    role: 'ROLE_USER',
    parts: [{ text: record.work.prompt, mediaType: 'text/plain' }],
  });
  const remaining = { bytes: MAX_INLINE_BYTES };
  const artifacts: JsonRecord[] = record.artifacts.slice(0, MAX_ARTIFACTS).map((evidence, index) => ({
    artifactId: `declared-file-${index + 1}`,
    name: evidence.path,
    description: 'Declared output file.',
    parts: [safeArtifactPart(evidence, remaining)],
    metadata: {
      path: evidence.path,
      ...safeArtifactPartMetadata(evidence),
    },
  }));
  return Task.fromJSON({
    id: record.id,
    contextId: record.contextId,
    status: {
      state: stateName(stateOf(record)),
      message: Message.toJSON(statusMessage),
      timestamp: new Date(record.updatedAt).toISOString(),
    },
    artifacts,
    history: [Message.toJSON(userMessage)],
    metadata: {
      dsh: {
        sessionId: record.executionSessionId ?? record.sessionId,
        requestId: record.requestId,
        revision: record.revision,
        acceptance: record.state === 'completed' ? 'awaiting_acceptance' : 'pending',
        observationError: record.observationError ?? '',
        reason: record.reason ?? '',
        accepted: record.admitted,
        admitted: record.admitted,
      },
    },
  });
}

function safeArtifactPartMetadata(evidence: ArtifactEvidence): JsonRecord {
  const metadata: JsonRecord = {};
  if (typeof evidence.bytes === 'number' && Number.isSafeInteger(evidence.bytes) && evidence.bytes >= 0) metadata.bytes = evidence.bytes;
  if (typeof evidence.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(evidence.sha256)) metadata.sha256 = evidence.sha256.toLowerCase();
  if (evidence.error !== undefined) metadata.error = 'Could not read declared artifact.';
  return metadata;
}

function taskStatusUpdate(record: ExecutionRecord): TaskStatusUpdateEvent {
  const task = taskOf(record);
  return {
    taskId: record.id,
    contextId: record.contextId,
    status: task.status,
    metadata: task.metadata,
  };
}

function artifactUpdate(record: ExecutionRecord, artifact: Artifact): TaskArtifactUpdateEvent {
  return {
    taskId: record.id,
    contextId: record.contextId,
    artifact,
    append: false,
    lastChunk: true,
    metadata: taskOf(record).metadata,
  };
}

function getRecord(service: ExecutionService, principal: string, id: string): ExecutionRecord {
  if (id.length === 0 || id.length > 512) malformed();
  let record: ExecutionRecord | undefined;
  try {
    record = service.get(principal, id);
  } catch {
    throw rpcError(-32603, 'Internal error');
  }
  if (record === undefined || record.principal !== principal) {
    throw new JsonRpcTaskNotFoundError({ message: 'Task not found.' });
  }
  return record;
}

function workFromRequest(request: SendMessageRequest, options: A2AHandlerOptions): WorkRequest {
  const message = request.message;
  if (!message || message.role !== Role.ROLE_USER || message.messageId.length === 0 || message.messageId.length > 512) malformed();
  if (message.taskId) throw new JsonRpcUnsupportedOperationError({ message: 'Task follow-up messages are not supported.' });
  if (message.parts.length === 0 || message.parts.some(part => part.content?.$case !== 'text')) malformed('Only text messages are supported.');
  const prompt = message.parts.map(part => part.content?.$case === 'text' ? part.content.value : '').join('\n');

  const metadata = isRecord(request.metadata) ? request.metadata : {};
  const dsh = metadata.dsh === undefined ? {} : metadata.dsh;
  if (!isRecord(dsh)) malformed('Invalid DSH work metadata.');
  const cwd = dsh.cwd === undefined ? options.defaultCwd : dsh.cwd;
  const worker = dsh.worker === undefined ? options.defaultWorker : dsh.worker;
  const artifacts = dsh.artifacts === undefined ? [] : dsh.artifacts;
  if (typeof cwd !== 'string' || cwd.length === 0 || typeof worker !== 'string' || worker.length === 0
    || !Array.isArray(artifacts) || artifacts.length > MAX_ARTIFACTS) {
    malformed('Invalid DSH work metadata.');
  }
  const paths: string[] = [];
  for (const path of artifacts) {
    if (typeof path !== 'string') malformed('Invalid DSH work metadata.');
    paths.push(path);
  }
  return { prompt, cwd, worker, artifacts: paths };
}

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException('The operation was aborted.', 'AbortError');
}

async function nextOrAbort<T>(iterator: AsyncIterator<T>, signal: AbortSignal): Promise<IteratorResult<T>> {
  signal.throwIfAborted();
  return promiseOrAbort(iterator.next(), signal);
}

async function promiseOrAbort<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(abortError(signal));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([pending, aborted]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

async function* subsequentUpdates(
  service: ExecutionService,
  principal: string,
  initial: ExecutionRecord,
  signal: AbortSignal,
): AsyncGenerator<ExecutionRecord> {
  signal.throwIfAborted();
  let iterator: AsyncIterator<ExecutionRecord>;
  try {
    iterator = service.subscribe(principal, initial.id, signal)[Symbol.asyncIterator]();
  } catch {
    throw rpcError(-32603, 'Internal error');
  }
  let revision = initial.revision;
  let latest = initial;
  try {
    let pending = iterator.next();
    const current = getRecord(service, principal, initial.id);
    if (current.revision > revision) {
      revision = current.revision;
      latest = current;
      yield current;
      if (isFinished(current.state)) return;
    }
    while (!isFinished(latest.state)) {
      const next = await promiseOrAbort(pending, signal);
      if (next.done) return;
      const row = next.value;
      if (row.id !== initial.id || row.principal !== principal || row.revision <= revision) {
        pending = iterator.next();
        continue;
      }
      revision = row.revision;
      latest = row;
      yield row;
      if (isFinished(row.state)) return;
      pending = iterator.next();
    }
  } finally {
    await iterator.return?.();
  }
}

async function waitForCompletion(
  service: ExecutionService,
  principal: string,
  record: ExecutionRecord,
  signal: AbortSignal,
): Promise<ExecutionRecord> {
  if (isFinished(record.state)) return record;
  let latest = record;
  for await (const update of subsequentUpdates(service, principal, record, signal)) {
    latest = update;
    if (isFinished(update.state)) return update;
  }
  const finalRecord = getRecord(service, principal, record.id);
  return finalRecord.revision >= latest.revision ? finalRecord : latest;
}

async function* taskEvents(
  service: ExecutionService,
  principal: string,
  initial: ExecutionRecord,
  signal: AbortSignal,
): AsyncGenerator<StreamResponseType, void, undefined> {
  let previous = initial;
  yield { payload: { $case: 'task', value: taskOf(initial) } };
  if (isFinished(initial.state)) return;
  for await (const current of subsequentUpdates(service, principal, initial, signal)) {
    if (current.revision <= previous.revision) continue;
    if (current.state !== previous.state || current.summary !== previous.summary || current.updatedAt !== previous.updatedAt) {
      yield { payload: { $case: 'statusUpdate', value: taskStatusUpdate(current) } };
    }
    const priorArtifacts = taskOf(previous).artifacts;
    const currentArtifacts = taskOf(current).artifacts;
    const priorById = new Map(priorArtifacts.map(artifact => [artifact.artifactId, JSON.stringify(artifact)]));
    for (const artifact of currentArtifacts) {
      if (priorById.get(artifact.artifactId) !== JSON.stringify(artifact)) {
        yield { payload: { $case: 'artifactUpdate', value: artifactUpdate(current, artifact) } };
      }
    }
    previous = current;
    if (isFinished(current.state)) return;
  }
}

function makeCard(name: string, endpoint: string, workers: WorkerRoute[]): AgentCardType {
  return AgentCard.fromJSON({
    name,
    description: `${name} execution service.`,
    supportedInterfaces: [{ url: endpoint, protocolBinding: 'JSONRPC', protocolVersion: '1.0' }],
    version: '1.0.0',
    capabilities: { streaming: true, pushNotifications: false },
    securitySchemes: {
      httpBearer: {
        httpAuthSecurityScheme: { scheme: 'Bearer', bearerFormat: '', description: 'Bearer token authentication.' },
      },
    },
    securityRequirements: [{ schemes: { httpBearer: { list: [] } } }],
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain', 'application/octet-stream'],
    skills: workers.map(worker => ({
      id: worker.id,
      name: worker.id,
      description: worker.description,
      tags: [worker.provider, worker.model],
      examples: [],
      inputModes: ['text/plain'],
      outputModes: ['text/plain', 'application/octet-stream'],
    })),
  });
}

function contextFor(principal: string, signal: AbortSignal, headers: IncomingMessage['headers']): ServerCallContext {
  return new ServerCallContext({
    requestedVersion: '1.0',
    user: {
      get isAuthenticated() { return true; },
      userName: principal,
    },
    state: new Map<string, unknown>([
      ['dsh.principal', principal],
      ['dsh.signal', signal],
      ['headers', headers],
    ]),
  });
}

function makeRequestSignal(req: IncomingMessage, res: ServerResponse, globalSignal: AbortSignal): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const abort = () => {
    if (!controller.signal.aborted) controller.abort(new DOMException('The connection closed.', 'AbortError'));
  };
  const onResponseClose = () => {
    if (!res.writableEnded) abort();
  };
  req.once('aborted', abort);
  res.once('close', onResponseClose);
  const onGlobalAbort = () => { abort(); if (!res.writableEnded) res.destroy(); };
  globalSignal.addEventListener('abort', onGlobalAbort, { once: true });
  if (globalSignal.aborted) onGlobalAbort();
  return {
    signal: controller.signal,
    cleanup() {
      req.removeListener('aborted', abort);
      res.removeListener('close', onResponseClose);
      globalSignal.removeEventListener('abort', onGlobalAbort);
    },
  };
}

async function readBody(req: IncomingMessage, signal: AbortSignal): Promise<string> {
  const length = req.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)) {
    throw new BodyLimitError();
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    signal.throwIfAborted();
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_BODY_BYTES) throw new BodyLimitError();
    chunks.push(buffer);
  }
  signal.throwIfAborted();
  return Buffer.concat(chunks).toString('utf8');
}

class BodyLimitError extends Error {}

async function writeChunk(res: ServerResponse, chunk: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (res.destroyed || res.writableEnded) throw new DOMException('The connection closed.', 'AbortError');
  if (res.write(chunk)) return;
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      res.removeListener('drain', onDrain);
      res.removeListener('close', onClose);
      signal.removeEventListener('abort', onAbort);
    };
    const onDrain = () => { cleanup(); resolve(); };
    const onClose = () => { cleanup(); reject(new DOMException('The connection closed.', 'AbortError')); };
    const onAbort = () => { cleanup(); reject(abortError(signal)); };
    res.once('drain', onDrain);
    res.once('close', onClose);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

async function writeJson(res: ServerResponse, payload: unknown, signal: AbortSignal, status = 200): Promise<void> {
  if (res.headersSent) return;
  const json = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(json));
  await writeChunk(res, json, signal);
  res.end();
}

function rpcEnvelope(id: unknown, error: unknown): JsonRecord {
  return {
    jsonrpc: JSONRPC_VERSION,
    id: typeof id === 'string' || (typeof id === 'number' && Number.isInteger(id)) || id === null ? id : null,
    error: safeRpcError(error),
  };
}

function asyncIterable<T>(value: unknown): value is AsyncIterable<T> {
  return typeof value === 'object' && value !== null && Symbol.asyncIterator in value;
}

async function writeStream(
  res: ServerResponse,
  source: AsyncIterable<unknown>,
  signal: AbortSignal,
): Promise<void> {
  res.statusCode = 200;
  for (const [name, value] of Object.entries(SSE_HEADERS)) res.setHeader(name, value);
  res.flushHeaders();
  const iterator = source[Symbol.asyncIterator]();
  const heartbeat = setInterval(() => {
    if (!signal.aborted && !res.destroyed && !res.writableEnded && !res.write(': heartbeat\n\n')) res.destroy();
  }, 20000);
  heartbeat.unref();
  try {
    while (true) {
      const next = await nextOrAbort(iterator, signal);
      if (next.done) break;
      await writeChunk(res, formatSSEEvent(next.value), signal);
    }
  } catch (error) {
    if (!signal.aborted && !res.destroyed && !res.writableEnded) {
      await writeChunk(res, formatSSEErrorEvent(safeRpcError(error)), signal).catch(() => undefined);
    }
  } finally {
    clearInterval(heartbeat);
    await iterator.return?.();
    if (!res.writableEnded && !res.destroyed) res.end();
  }
}

function tokenOffset(token: string): number {
  if (token.length > 64) malformed('Invalid page token.');
  if (token.length === 0) return 0;
  let decoded: string;
  try {
    decoded = Buffer.from(token, 'base64url').toString('utf8');
  } catch {
    malformed('Invalid page token.');
  }
  if (Buffer.from(decoded, 'utf8').toString('base64url') !== token || !/^v1:(0|[1-9]\d{0,9})$/.test(decoded)) {
    malformed('Invalid page token.');
  }
  const offset = Number(decoded.slice(3));
  if (!Number.isSafeInteger(offset)) malformed('Invalid page token.');
  return offset;
}

function pageToken(offset: number): string {
  return Buffer.from(`v1:${offset}`, 'utf8').toString('base64url');
}

function sliceHistory(task: Task, historyLength: number | undefined): Task {
  if (historyLength === 0) return { ...task, history: [] };
  if (historyLength !== undefined && task.history.length > historyLength) {
    return { ...task, history: task.history.slice(-historyLength) };
  }
  return task;
}

function taskStateFilter(status: TaskState): ((record: ExecutionRecord) => boolean) | undefined {
  if (status === TaskState.TASK_STATE_UNSPECIFIED) return undefined;
  return record => stateOf(record) === status;
}

function validateEndpoint(endpoint: string): string {
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new TypeError('endpoint must be an absolute HTTP(S) URL');
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new TypeError('endpoint must be an absolute HTTP(S) URL without credentials, query, or fragment');
  }
  return parsed.href.replace(/\/+$/, '') || parsed.origin;
}

/**
 * Create Node HTTP handlers for the agent card and JSON-RPC/SSE protocol.
 */
export function createA2AHandler(options: A2AHandlerOptions): { card: NodeHandler; rpc: NodeHandler } {
  const endpoint = validateEndpoint(options.endpoint);
  const card = makeCard(options.name, endpoint, options.workers);
  const transport = new JsonRpcTransportHandler({
    getAgentCard: async () => card,
    getAuthenticatedExtendedAgentCard: async () => card,
    sendMessage: async (request, context) => {
      const principal = principalOf(context);
      const work = workFromRequest(request, options);
      const signal = signalOf(context);
      let record: ExecutionRecord;
      try {
        record = await options.service.submit(principal, request.message!.messageId, request.message!.contextId || undefined, work);
      } catch (error) {
        if (error instanceof WorkInputError) malformed(error.message);
        throw rpcError(-32603, 'Internal error');
      }
      if (record.principal !== principal) throw rpcError(-32603, 'Internal error');
      const immediate = request.configuration?.returnImmediately === true;
      return taskOf(immediate ? record : await waitForCompletion(options.service, principal, record, signal));
    },
    sendMessageStream: async function* (request, context) {
      const principal = principalOf(context);
      const work = workFromRequest(request, options);
      let record: ExecutionRecord;
      try {
        record = await options.service.submit(principal, request.message!.messageId, request.message!.contextId || undefined, work);
      } catch (error) {
        if (error instanceof WorkInputError) malformed(error.message);
        throw rpcError(-32603, 'Internal error');
      }
      if (record.principal !== principal) throw rpcError(-32603, 'Internal error');
      yield* taskEvents(options.service, principal, record, signalOf(context));
    },
    getTask: async (request: GetTaskRequest, context) => taskOf(getRecord(options.service, principalOf(context), request.id)),
    cancelTask: async (request: CancelTaskRequest, context) => {
      const principal = principalOf(context);
      getRecord(options.service, principal, request.id);
      try {
        const record = await options.service.cancel(principal, request.id);
        if (record.principal !== principal) throw rpcError(-32603, 'Internal error');
        return taskOf(record);
      } catch (error) {
        if (error instanceof A2AError) throw error;
        throw rpcError(-32603, 'Internal error');
      }
    },
    listTasks: async (request: ListTasksRequest, context): Promise<ListTasksResponse> => {
      const principal = principalOf(context);
      const requestedSize = request.pageSize ?? MAX_PAGE_SIZE;
      if (!Number.isInteger(requestedSize) || requestedSize < 1) malformed('Invalid page size.');
      const size = Math.min(requestedSize, MAX_PAGE_SIZE);
      const historyLength = request.historyLength;
      if (historyLength !== undefined && (!Number.isInteger(historyLength) || historyLength < 0)) malformed('Invalid history length.');
      const boundedHistory = historyLength === undefined ? undefined : Math.min(historyLength, MAX_HISTORY_LENGTH);
      if (request.statusTimestampAfter !== undefined && Number.isNaN(Date.parse(request.statusTimestampAfter))) {
        malformed('Invalid status timestamp.');
      }
      const offset = tokenOffset(request.pageToken);
      let records: ExecutionRecord[];
      try {
        records = options.service.list(principal);
      } catch {
        throw rpcError(-32603, 'Internal error');
      }
      records = records
        .filter(record => record.principal === principal)
        .filter(record => request.contextId === '' || record.contextId === request.contextId)
        .filter(taskStateFilter(request.status) ?? (() => true))
        .filter(record => request.statusTimestampAfter === undefined || record.updatedAt >= Date.parse(request.statusTimestampAfter))
        .sort((left, right) => right.createdAt - left.createdAt || left.id.localeCompare(right.id));
      const selected = records.slice(offset, offset + size);
      const tasks = selected.map(record => {
        let task = taskOf(record);
        if (request.includeArtifacts !== true) task = { ...task, artifacts: [] };
        return sliceHistory(task, boundedHistory);
      });
      const nextOffset = offset + selected.length;
      return {
        tasks,
        nextPageToken: nextOffset < records.length ? pageToken(nextOffset) : '',
        pageSize: size,
        totalSize: records.length,
      };
    },
    resubscribe: (request: SubscribeToTaskRequest, context) => {
      const principal = principalOf(context);
      const record = getRecord(options.service, principal, request.id);
      return taskEvents(options.service, principal, record, signalOf(context));
    },
    createTaskPushNotificationConfig: async () => {
      throw new JsonRpcUnsupportedOperationError({ message: 'Push notifications are not supported.' });
    },
    getTaskPushNotificationConfig: async () => {
      throw new JsonRpcUnsupportedOperationError({ message: 'Push notifications are not supported.' });
    },
    listTaskPushNotificationConfigs: async () => {
      throw new JsonRpcUnsupportedOperationError({ message: 'Push notifications are not supported.' });
    },
    deleteTaskPushNotificationConfig: async () => {
      throw new JsonRpcUnsupportedOperationError({ message: 'Push notifications are not supported.' });
    },
  } satisfies A2ARequestHandler);

  const cardHandler: NodeHandler = (req, res) => {
    if (req.method !== 'GET') {
      res.statusCode = 405;
      res.setHeader('Allow', 'GET');
      res.end();
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(AgentCard.toJSON(card)));
  };

  const rpcHandler: NodeHandler = (req, res) => {
    void (async () => {
      const requestState = makeRequestSignal(req, res, options.signal);
      const { signal, cleanup } = requestState;
      try {
        let principal: string | undefined;
        try {
          principal = options.authenticate(req.headers.authorization);
        } catch {
          principal = undefined;
        }
        if (principal === undefined || principal.length === 0) {
          res.statusCode = 401;
          res.setHeader('WWW-Authenticate', 'Bearer');
          res.end();
          return;
        }
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.setHeader('Allow', 'POST');
          res.end();
          return;
        }
        try {
          const version = req.headers['a2a-version'];
          if (Array.isArray(version)) throw new Error('Multiple A2A version headers');
          validateVersion(version ?? '', card, 'JSONRPC');
        } catch {
          const error = new JsonRpcVersionNotSupportedError({ message: 'A2A protocol version 1.0 is required.' });
          await writeJson(res, rpcEnvelope(null, error), signal);
          return;
        }
        const body = await readBody(req, signal);
        const context = contextFor(principal, signal, req.headers);
        const result = await transport.handle(body, context);
        if (asyncIterable(result)) {
          await writeStream(res, result, signal);
        } else {
          await writeJson(res, result, signal);
        }
      } catch (error) {
        if (signal.aborted || res.destroyed || res.writableEnded) return;
        if (error instanceof BodyLimitError) {
          await writeJson(res, rpcEnvelope(null, new JsonRpcRequestMalformedError({ message: 'Request body exceeds 256 KiB.' })), signal, 413);
        } else {
          await writeJson(res, rpcEnvelope(null, error), signal);
        }
      } finally {
        cleanup();
      }
    })().catch(error => { if (!res.destroyed && !res.writableEnded) res.destroy(error instanceof Error ? error : new Error('A2A response failed')); });
  };

  return { card: cardHandler, rpc: rpcHandler };
}

function normalizeBaseUrl(baseUrl: string): URL {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new TypeError('baseUrl must be an absolute HTTP(S) URL');
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash) {
    throw new TypeError('baseUrl must be an absolute HTTP(S) URL without credentials, query, or fragment');
  }
  url.pathname = url.pathname.replace(/\/+$/, '') || '/';
  return url;
}

function sameOriginAndPath(left: URL, right: URL): boolean {
  return left.origin === right.origin && left.pathname.replace(/\/+$/, '') === right.pathname.replace(/\/+$/, '');
}

function boundedFetch(
  base: URL,
  fetchImpl: typeof fetch,
  discoverySignal: AbortSignal,
): typeof fetch {
  const endpoint = new URL(base.href);
  const cardUrl = new URL(CARD_PATH, base.origin);
  const guarded: typeof fetch = async (input, init) => {
    const target = new URL(input instanceof Request ? input.url : input.toString());
    const isCard = sameOriginAndPath(target, cardUrl);
    if ((!isCard && !sameOriginAndPath(target, endpoint)) || target.search || target.hash) {
      throw new Error('Unexpected peer endpoint.');
    }
    const externalSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const signals = [externalSignal, ...(isCard ? [discoverySignal, AbortSignal.timeout(20000)] : [])].filter((value): value is AbortSignal => value != null);
    const signal = AbortSignal.any(signals);
    {
      const response = await fetchImpl(input, { ...init, redirect: 'manual', signal });
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        throw new Error('Peer redirects are not allowed.');
      }
      if (!isCard) return response;
      const declaredLength = response.headers.get('content-length');
      if (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > MAX_BODY_BYTES)) {
        await response.body?.cancel();
        throw new Error('Agent card exceeds 256 KiB.');
      }
      const reader = response.body?.getReader();
      if (!reader) return new Response(null, { status: response.status, statusText: response.statusText, headers: response.headers });
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const next = await reader.read();
          if (next.done) break;
          size += next.value.byteLength;
          if (size > MAX_BODY_BYTES) {
            await reader.cancel();
            throw new Error('Agent card exceeds 256 KiB.');
          }
          chunks.push(next.value);
        }
      } finally {
        reader.releaseLock();
      }
      return new Response(Buffer.concat(chunks), {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    }
  };
  return guarded;
}

function validatePeerCard(card: AgentCardType, expected: URL): void {
  const interfaces = card.supportedInterfaces;
  if (interfaces.length !== 1) throw new Error('Unexpected peer card endpoint.');
  const iface = interfaces[0];
  if (iface.protocolBinding !== 'JSONRPC' || iface.protocolVersion !== '1.0') {
    throw new Error('Peer does not advertise A2A 1.0 JSON-RPC.');
  }
  let actual: URL;
  try {
    actual = new URL(iface.url);
  } catch {
    throw new Error('Unexpected peer card endpoint.');
  }
  if (actual.search || actual.hash || !sameOriginAndPath(actual, expected)) {
    throw new Error('Unexpected peer card endpoint.');
  }
}

function taskFingerprint(task: Task): string {
  return JSON.stringify(Task.toJSON(task));
}

function meaningful(event: StreamResponseType): boolean {
  const kind = event.payload?.$case;
  return kind === 'task' || kind === 'statusUpdate' || kind === 'artifactUpdate';
}

/** Build a lazy, origin- and path-constrained SDK peer client. */
export function createPeerClient(baseUrl: string, fetchImpl: typeof fetch): PeerClient {
  const base = normalizeBaseUrl(baseUrl);
  let clientPromise: ReturnType<ClientFactory['createFromAgentCard']> | undefined;
  const getClient = async (signal: AbortSignal) => {
    let pending = clientPromise;
    if (pending === undefined) {
      const promise = (async () => {
        const fetcher = boundedFetch(base, fetchImpl, signal);
        const resolver = new DefaultAgentCardResolver({ fetchImpl: fetcher });
        const card = await resolver.resolve(base.href, CARD_PATH);
        signal.throwIfAborted();
        validatePeerCard(card, base);
        const factory = new ClientFactory({
          transports: [new JsonRpcTransportFactory({ fetchImpl: fetcher })],
          cardResolver: resolver,
        });
        return factory.createFromAgentCard(card);
      })();
      clientPromise = promise;
      pending = promise;
      void promise.catch(() => {
        if (clientPromise === promise) clientPromise = undefined;
      });
    }
    return promiseOrAbort(pending, signal);
  };

  return {
    async send(messageId, work, signal) {
      const client = await getClient(signal);
      const result = await client.sendMessage({
        tenant: '',
        message: Message.fromJSON({
          messageId,
          role: 'ROLE_USER',
          parts: [{ text: work.prompt, mediaType: 'text/plain' }],
        }),
        configuration: {
          acceptedOutputModes: ['text/plain', 'application/octet-stream'],
          taskPushNotificationConfig: undefined,
          returnImmediately: true,
        },
        metadata: { dsh: { cwd: work.cwd, worker: work.worker, artifacts: work.artifacts } },
      }, { signal });
      if (!('id' in result)) throw new Error('Peer returned a message instead of a task.');
      return result;
    },
    async get(id, signal) {
      const client = await getClient(signal);
      return client.getTask({ tenant: '', id }, { signal });
    },
    async find(messageId, signal) {
      const client = await getClient(signal);
      let pageToken = '';
      do {
        signal.throwIfAborted();
        const page = await client.listTasks({ tenant: '', contextId: '', status: TaskState.TASK_STATE_UNSPECIFIED,
          pageSize: MAX_PAGE_SIZE, pageToken, historyLength: 1, includeArtifacts: false, statusTimestampAfter: undefined }, { signal });
        const task = page.tasks.find(task => task.history.some(message => message.messageId === messageId));
        if (task) return client.getTask({ tenant: '', id: task.id }, { signal });
        if (page.nextPageToken === pageToken) return undefined;
        pageToken = page.nextPageToken;
      } while (pageToken);
      return undefined;
    },
    async cancel(id, signal) {
      const client = await getClient(signal);
      return client.cancelTask({ tenant: '', id, metadata: undefined }, { signal });
    },
    async *subscribe(id, signal) {
      const client = await getClient(signal);
      let current = await client.getTask({ tenant: '', id }, { signal });
      let fingerprint = taskFingerprint(current);
      yield current;
      if (current.status && [TaskState.TASK_STATE_COMPLETED, TaskState.TASK_STATE_FAILED, TaskState.TASK_STATE_CANCELED, TaskState.TASK_STATE_REJECTED, TaskState.TASK_STATE_INPUT_REQUIRED, TaskState.TASK_STATE_AUTH_REQUIRED].includes(current.status.state)) return;
      for await (const event of client.resubscribeTask({ tenant: '', id }, { signal })) {
        signal.throwIfAborted();
        if (!meaningful(event)) continue;
        const refreshed = await client.getTask({ tenant: '', id }, { signal });
        const nextFingerprint = taskFingerprint(refreshed);
        if (nextFingerprint !== fingerprint) {
          current = refreshed;
          fingerprint = nextFingerprint;
          yield current;
        }
      }
    },
  };
}
