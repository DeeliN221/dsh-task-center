import type { Task } from '@a2a-js/sdk';

/** A worker route registered on the executing device. */
export interface WorkerRoute {
  id: string;
  description: string;
  provider: string;
  model: string;
  reasoningEffort?: string;
  agentPreset?: string;
}

/** The work requested by the coordinator. Paths refer to the executing device. */
export interface WorkRequest {
  prompt: string;
  cwd: string;
  worker: string;
  artifacts: string[];
}

export type WorkState = 'submitted' | 'working' | 'completed' | 'failed' | 'canceled' | 'input_required' | 'rejected';

export function isFinished(state: WorkState): boolean {
  return state === 'completed' || state === 'failed' || state === 'canceled' || state === 'rejected' || state === 'input_required';
}

/** Bytes are included only for explicitly requested, bounded, independently read files. */
export interface ArtifactEvidence {
  path: string;
  bytes?: number;
  sha256?: string;
  base64?: string;
  error?: string;
}

/** The remote device owns the native execution and its definitive result. */
export interface ExecutionRecord {
  kind: 'execution';
  id: string;
  principal: string;
  messageId: string;
  contextId: string;
  work: WorkRequest;
  sessionId: string;
  /** ACP may create a separate engine session. Bind it durably before prompting. */
  executionSessionId?: string;
  requestId: string;
  route: WorkerRoute;
  state: WorkState;
  admitted: boolean;
  cancelRequested: boolean;
  summary?: string;
  reason?: string;
  observationError?: string;
  artifacts: ArtifactEvidence[];
  createdAt: number;
  updatedAt: number;
  revision: number;
}

/** Submission, observation, and owner notification each have independent receipts. */
export interface DispatchRecord {
  kind: 'dispatch';
  id: string;
  ownerSessionId: string;
  device: string;
  work: WorkRequest;
  messageId: string;
  /** Set before the first outbound request. A pending cancel can then avoid creating work. */
  sendStarted?: boolean;
  remoteTaskId?: string;
  remoteTask?: Task;
  state: WorkState;
  observationError?: string;
  cancelRequested: boolean;
  callback: 'pending' | 'delivered' | 'deferred';
  callbackError?: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

export type RecordOfWork = ExecutionRecord | DispatchRecord;

/** A destination's A2A task API, whether in-process or reached over the network. */
export interface PeerClient {
  send(messageId: string, work: WorkRequest, signal: AbortSignal): Promise<Task>;
  get(id: string, signal: AbortSignal): Promise<Task>;
  /** Read the original message receipt after a lost submission response. */
  find?(messageId: string, signal: AbortSignal): Promise<Task | undefined>;
  cancel(id: string, signal: AbortSignal): Promise<Task>;
  subscribe(id: string, signal: AbortSignal): AsyncIterable<Task>;
}

/** All mutations are committed before listeners receive the new record. */
export interface WorkLedger {
  get(id: string): RecordOfWork | undefined;
  list(): RecordOfWork[];
  insert<T extends RecordOfWork>(row: T): T;
  update<T extends RecordOfWork>(id: string, change: (previous: T) => T): T;
  subscribe(listener: (row: RecordOfWork) => void): () => void;
}

/** The protocol adapter exposes only operations owned by the authenticated peer. */
export interface ExecutionService {
  submit(principal: string, messageId: string, contextId: string | undefined, work: WorkRequest): Promise<ExecutionRecord>;
  get(principal: string, id: string): ExecutionRecord | undefined;
  list(principal: string): ExecutionRecord[];
  cancel(principal: string, id: string): Promise<ExecutionRecord>;
  subscribe(principal: string, id: string, signal: AbortSignal): AsyncIterable<ExecutionRecord>;
  /** Append one authorized follow-up with one native attempt; unknown outcomes and authorization failures are never replayed automatically. */
  append(principal: string, taskId: string, input: TaskInput): Promise<TaskInputOutcome>;
}

/** An authorized follow-up to an existing execution session. */
export interface TaskInput {
  inputId: string;
  prompt: string;
  expectedRevision: number;
  questionId?: string;
  artifacts?: string[];
  previousRequestId?: string;
  /** Compatibility field; background retries are not performed even when this is true. External durable queues decide when to call append again. */
  retry?: boolean;
  /** Final authorization check, called synchronously immediately before the native write. */
  isAuthorized?: () => boolean;
}

/** Structured follow-up outcome; callers map these fields to their own task state. */
export interface TaskInputOutcome {
  status: 'queued' | 'admitted' | 'conflict' | 'unknown';
  inputId: string;
  requestId: string;
  taskRevision: number;
  resultRevision?: number;
  turn?: number;
  ending?: string;
  summary?: string;
  stale?: boolean;
  reason?: 'revision' | 'content' | 'question' | 'session' | 'unauthorized' | 'finished' | 'previous' | 'busy' | 'delivery' | 'observation';
}
