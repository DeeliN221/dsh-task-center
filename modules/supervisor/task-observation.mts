import { normalizeCheckpoint, type Checkpoint } from './efficiency.mjs';

const UNKNOWN = ['modelWaitMs', 'toolWaitMs', 'externalWaitMs', 'firstArtifactAt', 'reworkCount', 'checkpoint'];
const cloneEfficiency = (value: object): ObservedEfficiency => structuredClone(value) as ObservedEfficiency;

/** The fields of a board or remote task row this adapter reads. */
export interface ObservedTask {
  id?: string;
  title?: string;
  status?: string;
  deviceId?: string;
  requestId?: string;
  efficiency?: unknown;
  observationError?: {message?: string} | null;
  executions?: ObservedExecution[];
}

/** The fields of one execution row this adapter reads. */
export interface ObservedExecution {
  id?: string;
  sessionId?: string;
  requestId?: string;
  result?: string;
  summary?: {text?: string} | null;
  startedAt?: number;
  endedAt?: number;
  efficiency?: unknown;
  checkpoint?: unknown;
  artifacts?: unknown;
}

/** The copy of a task/execution efficiency block this adapter normalizes. */
interface ObservedEfficiency {
  version: number;
  waits?: Record<string, unknown>;
  unknown?: string[];
  firstArtifactAt?: unknown;
  reworkCount?: unknown;
  checkpoint?: Checkpoint | null;
  [key: string]: unknown;
}

/** The binding a follow-up needs: which request opened which session. */
export interface ObservationBinding {
  requestId: string;
  executionId: string | undefined;
  sessionId: string;
}

/** Read-only observation of one execution: efficiency, artifacts and binding. */
export interface LocalExecutionObservation {
  efficiency: ObservedEfficiency;
  artifacts: string[] | null;
  binding: ObservationBinding | null;
  source: 'task-center-execution-observation';
}

/** The task row the panel and status probes render. */
export interface TaskView {
  id: string | undefined;
  title: string | undefined;
  status: string | undefined;
  error: string | undefined;
  device: string;
  sessionId: string | undefined;
  result: string | undefined;
  summary: string | undefined;
  startedAt: number | undefined;
  endedAt: number | undefined;
  executions: number;
  efficiency: ObservedEfficiency;
  artifacts: string[] | null;
  binding: ObservationBinding | null;
}

/** Read-only adapter for board/remote task observations; it never mutates task state. */
export function localExecutionObservation(task: ObservedTask | undefined, execution: ObservedExecution | undefined, checkpoint: unknown = null): LocalExecutionObservation {
  const sourceEfficiency = execution?.efficiency ?? task?.efficiency;
  const efficiency: ObservedEfficiency = sourceEfficiency && typeof sourceEfficiency === 'object' ? cloneEfficiency(sourceEfficiency) : {version: 1};
  const unknown = new Set<string>(Array.isArray(efficiency.unknown) ? efficiency.unknown : []);
  const waits = efficiency.waits && typeof efficiency.waits === 'object' ? efficiency.waits : {};
  for (const field of ['modelWaitMs', 'toolWaitMs', 'externalWaitMs']) {
    if (waits[field] === null || waits[field] === undefined) unknown.add(field);
  }
  for (const field of ['firstArtifactAt', 'reworkCount']) {
    if (efficiency[field] === null || efficiency[field] === undefined) unknown.add(field);
  }
  const normalizedCheckpoint = normalizeCheckpoint(execution?.checkpoint || efficiency.checkpoint || checkpoint);
  if (normalizedCheckpoint) {
    efficiency.checkpoint = normalizedCheckpoint;
    unknown.delete('checkpoint');
  } else {
    efficiency.checkpoint = null;
    unknown.add('checkpoint');
  }
  efficiency.unknown = UNKNOWN.filter(field => unknown.has(field));
  const artifacts = Array.isArray(execution?.artifacts) ? execution.artifacts.filter(item => typeof item === 'string' && item.length <= 500).slice(0, 64) : null;
  const requestId = execution?.requestId || task?.requestId;
  return {efficiency, artifacts, binding: requestId && execution?.sessionId ? {
    requestId, executionId: execution.id, sessionId: execution.sessionId,
  } : null, source: 'task-center-execution-observation'};
}

/** The panel/status projection of one task; safe scalars only. */
export function renderTaskView(task: ObservedTask, checkpoint: unknown = null, deviceName = 'home'): TaskView {
  const execution = task.executions?.at(-1);
  const observed = localExecutionObservation(task, execution, checkpoint);
  return {id: task.id, title: task.title, status: task.observationError ? 'unknown' : task.status,
    error: task.observationError?.message, device: task.deviceId || deviceName,
    sessionId: execution?.sessionId, result: execution?.result, summary: execution?.summary?.text,
    startedAt: execution?.startedAt, endedAt: execution?.endedAt, executions: task.executions?.length || 0,
    efficiency: observed.efficiency, artifacts: observed.artifacts, binding: observed.binding};
}
