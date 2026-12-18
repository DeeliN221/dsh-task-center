/**
 * Remote card execution over the supervisor's device bridge.
 *
 * A card that pins `device` is dispatched here instead of opening a local DSH
 * session: the bridge creates one session on that device and prompts it, and
 * this module observes the bridge's own remote task ledger by the execution's
 * exact task id until the device reports a settled turn, then closes the
 * card's execution through the board.
 *
 * The bridge owns the SSH transport, device allow-list, per-device backoff and
 * the prompt/creation ledgers. This module owns only the board-facing policy:
 * which device and cwd the card runs in and how a settled remote task maps to
 * the board's execution outcome. A failed or interrupted status read is never
 * converted into a terminal outcome; the observer keeps polling and settles
 * only on an explicit remote terminal state.
 */

import type { RemoteRunner, RemoteRunTask, RemoteRunHooks } from './remote-runs.mjs';

/** The slice of the supervisor's bridge this dispatcher reads. */
export interface RemoteBridgeView {
  create(device: string, cwd: string | undefined, options?: {requestId?: string; supervisorSessionId?: string}): Promise<{sessionId: string; accepted?: boolean; delivery?: string; duplicate?: boolean}>;
  prompt(device: string, sessionId: string, text: string, options?: {requestId?: string; supervisorSessionId?: string; mode?: string}): Promise<{taskId?: string; accepted?: boolean; duplicate?: boolean; delivery?: string}>;
  tasks(): Promise<readonly RemoteTaskView[]>;
  cancel(device: string, sessionId: string): Promise<unknown>;
}

/** One remote task row as the bridge publishes it. */
export interface RemoteTaskView {
  readonly id: string;
  readonly sessionId: string;
  readonly status: string;
  readonly executions: readonly {
    readonly endedAt?: number | string;
    readonly result?: string;
    readonly summary?: {text?: string};
    readonly reason?: string;
  }[];
}

/** A device exactly as the supervisor settings declared it. */
export interface RemoteMachineView {
  readonly id: string;
  readonly label?: string;
  readonly workspaceRoots?: readonly string[];
  readonly readOnly?: boolean;
}

/** Dispatcher tuning; every value has a production default. */
export interface RemoteDispatchOptions {
  readonly bridge: RemoteBridgeView;
  readonly machines: readonly RemoteMachineView[];
  /** Poll interval for the remote task ledger (default 5000 ms). */
  readonly pollMs?: number;
  /** Retained for configuration compatibility; unknown status never times out into a verdict. */
  readonly timeoutMs?: number;
  /** Retained for configuration compatibility; poll failures are retried across disconnects. */
  readonly maxPollFailures?: number;
}

const DEFAULT_POLL_MS = 5000;

/** Request ids whose failure is a definite rejection rather than an unknown response. */
const EXPLICIT_REJECTION_CODES = new Set([
  'configuration',
  'read_only',
  'workspace_not_allowed',
  'supervisor_required',
  'invalid_request_id',
  'request_conflict',
  'session_identity',
  'invalid_prompt',
  'placeholder_in_prompt',
  'invalid_mode',
]);

function isExplicitRejection(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false;
  const code = (error as {code?: unknown}).code;
  return typeof code === 'string' && EXPLICIT_REJECTION_CODES.has(code);
}

/** The exact remote task id the bridge derives from a prompt request id. */
function remoteTaskId(device: string, executionId: string): string {
  return `remote:${device}:board-prompt-${executionId}`;
}

/** A short prompt line the remote agent reads before the card's own text. */
function dispatchPrompt(task: RemoteRunTask): string {
  const body = task.prompt.trim() !== '' ? task.prompt.trim() : task.title.trim();
  return body;
}

/** Map a settled remote task onto the board's execution outcome. */
function outcomeOf(task: RemoteTaskView): {outcome: 'succeeded' | 'failed' | 'cancelled'; summary?: string; error?: string} | undefined {
  const execution = task.executions[0];
  if (execution === undefined || execution.endedAt === undefined) return undefined;
  const summary = execution.summary?.text;
  if (execution.result === 'succeeded' || execution.result === 'failed' || execution.result === 'cancelled') {
    return {outcome: execution.result, ...(summary === undefined ? {} : {summary}), ...(execution.reason === undefined ? {} : {error: execution.reason})};
  }
  // A settled remote turn without a recorded result is a failed dispatch: the
  // board must not claim success for a turn the device could not classify.
  return {outcome: 'failed', ...(summary === undefined ? {} : {summary}), error: execution.reason ?? '远端执行结束但没有结果记录'};
}

interface Observer {
  readonly executionId: string;
  readonly taskId: string;
  readonly hooks: RemoteRunHooks;
  expectedSessionId?: string;
  attachedSessionId?: string;
  timer?: ReturnType<typeof setTimeout>;
  stopped: boolean;
}

/**
 * Build the board's remote dispatcher over one supervisor bridge.
 * @param options - bridge, validated devices and polling interval.
 * @returns a runner the vendored board calls for device cards.
 */
export function createRemoteDispatcher(options: RemoteDispatchOptions): RemoteRunner & {resume(task: RemoteRunTask, hooks: RemoteRunHooks, sessionId?: string): Promise<void>; dispose(): void} {
  const pollMs = Math.max(1000, Math.trunc(options.pollMs ?? DEFAULT_POLL_MS));
  const observers = new Map<string, Observer>();
  const completed = new Set<string>();
  let disposed = false;

  const stop = (observer: Observer): void => {
    observer.stopped = true;
    if (observer.timer !== undefined) {
      clearTimeout(observer.timer);
      observer.timer = undefined;
    }
    if (observers.get(observer.executionId) === observer) observers.delete(observer.executionId);
  };

  const finish = (observer: Observer, outcome: 'succeeded' | 'failed' | 'cancelled', summary?: string, error?: string): void => {
    stop(observer);
    completed.add(observer.executionId);
    observer.hooks.settle(outcome, summary, error);
  };

  const poll = async (observer: Observer): Promise<void> => {
    if (observer.stopped || disposed) return;
    observer.timer = undefined;
    try {
      const tasks = await options.bridge.tasks();
      if (observer.stopped || disposed) return;
      // Only the exact task id identifies this execution's turn; a session id
      // may be shared by other turns and must never select a task on its own.
      const remote = tasks.find(item => item.id === observer.taskId);
      if (remote !== undefined) {
        const sessionMatches = observer.expectedSessionId === undefined || remote.sessionId === observer.expectedSessionId;
        if (sessionMatches) {
          if (observer.attachedSessionId !== remote.sessionId) {
            observer.attachedSessionId = remote.sessionId;
            observer.hooks.onSession(remote.sessionId);
          }
          const settled = outcomeOf(remote);
          if (settled !== undefined) {
            finish(observer, settled.outcome, settled.summary, settled.error);
            return;
          }
          if (remote.status === 'cancelled' || remote.status === 'failed') {
            finish(observer, remote.status, undefined, `远端任务状态：${remote.status}`);
            return;
          }
        }
      }
    } catch (error) {
      // A failed status read leaves the outcome unknown and the next poll reconnects.
      void error;
    }
    if (!observer.stopped && !disposed) {
      observer.timer = setTimeout(() => { void poll(observer); }, pollMs);
    }
  };

  const observe = (observer: Observer): void => {
    if (observer.stopped || disposed) return;
    observer.timer = setTimeout(() => { void poll(observer); }, 0);
  };

  const register = (executionId: string, taskId: string, hooks: RemoteRunHooks, expectedSessionId?: string): Observer | undefined => {
    if (disposed || completed.has(executionId) || observers.has(executionId)) return undefined;
    const observer: Observer = {executionId, taskId, hooks, stopped: false,
      ...(expectedSessionId === undefined ? {} : {expectedSessionId})};
    observers.set(executionId, observer);
    return observer;
  };

  const withObserver = async (task: RemoteRunTask, hooks: RemoteRunHooks, sessionId: string | undefined, action: (observer: Observer, device: string) => Promise<void>): Promise<void> => {
    const device = task.device;
    if (device === undefined || device.trim() === '') throw new Error('任务没有指定远端设备');
    const machine = options.machines.find((item) => item.id === device);
    if (machine === undefined) {
      throw new Error(`未知远端设备：${device}（请在 supervisor 设置 remoteMachines 中配置）`);
    }
    if (machine.readOnly === true) throw new Error(`远端设备 ${device} 是只读设备，不能执行任务`);
    const observer = register(hooks.executionId, remoteTaskId(device, hooks.executionId), hooks, sessionId);
    if (observer === undefined) return;
    try {
      await action(observer, device);
    } catch (error) {
      stop(observer);
      throw error;
    }
  };

  return {
    async run(task: RemoteRunTask, hooks: RemoteRunHooks): Promise<void> {
      await withObserver(task, hooks, undefined, async (observer, device) => {
        const machine = options.machines.find((item) => item.id === device);
        const cwd = machine?.workspaceRoots?.[0];
        const supervisorSessionId = task.sourceSessionId ?? `board:${hooks.executionId}`;
        let sessionId: string;
        try {
          const created = await options.bridge.create(device, cwd, {
            requestId: `board-create-${hooks.executionId}`,
            supervisorSessionId,
          });
          if (created.accepted === false && (created.delivery === 'unknown' || created.duplicate === true)) {
            // The creation may exist remotely; observe this execution's exact
            // task without creating or prompting another turn.
            observe(observer);
            return;
          }
          sessionId = created.sessionId;
        } catch (error) {
          if (isExplicitRejection(error)) throw error;
          // The create response is unknown: the turn may exist remotely, so
          // watch its exact task id instead of dispatching or failing it.
          observe(observer);
          return;
        }
        observer.expectedSessionId = sessionId;
        hooks.onSession(sessionId);
        let prompted: {taskId?: string; accepted?: boolean; duplicate?: boolean; delivery?: string};
        try {
          prompted = await options.bridge.prompt(device, sessionId, dispatchPrompt(task), {
            requestId: `board-prompt-${hooks.executionId}`,
            supervisorSessionId,
          });
        } catch (error) {
          if (isExplicitRejection(error)) throw error;
          // The prompt response is unknown: watch the exact task id and wait
          // for a reconnect or the real remote verdict.
          observe(observer);
          return;
        }
        if (prompted.accepted === false) {
          if (prompted.duplicate === true || prompted.delivery === 'unknown') {
            observe(observer);
            return;
          }
          throw new Error('远端设备没有接受这次派发');
        }
        observe(observer);
      });
    },
    async resume(task: RemoteRunTask, hooks: RemoteRunHooks, sessionId?: string): Promise<void> {
      await withObserver(task, hooks, sessionId, async (observer) => {
        // Recovery only reads the ledger by exact task id; it never creates,
        // prompts or cancels the remote turn.
        observe(observer);
      });
    },
    dispose(): void {
      disposed = true;
      const active = [...observers.values()];
      observers.clear();
      for (const observer of active) {
        observer.stopped = true;
        if (observer.timer !== undefined) {
          clearTimeout(observer.timer);
          observer.timer = undefined;
        }
      }
    },
  };
}
