/**
 * Remote card execution over the supervisor's device bridge.
 *
 * A card that pins `device` is dispatched here instead of opening a local DSH
 * session: the bridge creates one session on that device and prompts it, and
 * this module polls the bridge's own remote task ledger until the device
 * reports a settled turn, then closes the card's execution through the board.
 *
 * The bridge owns the SSH transport, device allow-list, per-device backoff and
 * the prompt/creation ledgers. This module owns only the board-facing policy:
 * which device and cwd the card runs in, how a settled remote task maps to the
 * board's execution outcome, and the polling deadline.
 */

import type { RemoteRunner, RemoteRunTask, RemoteRunHooks } from './remote-runs.mjs';

/** The slice of the supervisor's bridge this dispatcher reads. */
export interface RemoteBridgeView {
  create(device: string, cwd: string | undefined, options?: {requestId?: string; supervisorSessionId?: string}): Promise<{sessionId: string}>;
  prompt(device: string, sessionId: string, text: string, options?: {requestId?: string; supervisorSessionId?: string; mode?: string}): Promise<{taskId?: string; accepted?: boolean; duplicate?: boolean}>;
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
  /** Overall budget for one dispatch (default 30 min). */
  readonly timeoutMs?: number;
  /** Consecutive poll failures tolerated before the execution fails (default 12). */
  readonly maxPollFailures?: number;
}

const DEFAULT_POLL_MS = 5000;
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;
const DEFAULT_MAX_POLL_FAILURES = 12;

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

/**
 * Build the board's remote dispatcher over one supervisor bridge.
 * @param options - bridge, validated devices and polling budgets.
 * @returns a runner the vendored board calls for device cards.
 */
export function createRemoteDispatcher(options: RemoteDispatchOptions): RemoteRunner & {dispose(): void} {
  const pollMs = Math.max(1000, Math.trunc(options.pollMs ?? DEFAULT_POLL_MS));
  const timeoutMs = Math.max(pollMs, Math.trunc(options.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const maxPollFailures = Math.max(1, Math.trunc(options.maxPollFailures ?? DEFAULT_MAX_POLL_FAILURES));
  const disposers = new Set<() => void>();
  let disposed = false;

  const sleep = (ms: number) => new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    disposers.add(() => { clearTimeout(timer); resolve(); });
  });

  return {
    async run(task: RemoteRunTask, hooks: RemoteRunHooks): Promise<void> {
      const device = task.device;
      if (device === undefined || device.trim() === '') throw new Error('任务没有指定远端设备');
      const machine = options.machines.find((item) => item.id === device);
      if (machine === undefined) {
        throw new Error(`未知远端设备：${device}（请在 supervisor 设置 remoteMachines 中配置）`);
      }
      if (machine.readOnly === true) throw new Error(`远端设备 ${device} 是只读设备，不能执行任务`);
      const cwd = machine.workspaceRoots?.[0];
      const supervisorSessionId = task.sourceSessionId ?? `board:${hooks.executionId}`;
      const created = await options.bridge.create(device, cwd, {
        requestId: `board-create-${hooks.executionId}`,
        supervisorSessionId,
      });
      const sessionId = created.sessionId;
      hooks.onSession(sessionId);
      const prompted = await options.bridge.prompt(device, sessionId, dispatchPrompt(task), {
        requestId: `board-prompt-${hooks.executionId}`,
        supervisorSessionId,
      });
      if (prompted.accepted === false) throw new Error('远端设备没有接受这次派发');
      const taskId = prompted.taskId;
      // Settlement runs detached from the launch: the board's run action returns
      // as soon as the prompt is accepted, exactly like a local execution.
      void (async () => {
        const startedAt = Date.now();
        let failures = 0;
        let lastError = '';
        while (!disposed) {
          try {
            const tasks = await options.bridge.tasks();
            const remote = taskId === undefined
              ? tasks.find((item) => item.sessionId === sessionId)
              : tasks.find((item) => item.id === taskId) ?? tasks.find((item) => item.sessionId === sessionId);
            failures = 0;
            if (remote !== undefined) {
              const settled = outcomeOf(remote);
              if (settled !== undefined) {
                hooks.settle(settled.outcome, settled.summary, settled.error);
                return;
              }
              if (remote.status === 'cancelled' || remote.status === 'failed') {
                hooks.settle(remote.status, undefined, `远端任务状态：${remote.status}`);
                return;
              }
            }
          } catch (error) {
            failures += 1;
            lastError = error instanceof Error ? error.message : String(error);
            if (failures >= maxPollFailures) {
              hooks.settle('failed', undefined, `无法读取远端执行状态：${lastError}`);
              return;
            }
          }
          if (Date.now() - startedAt >= timeoutMs) {
            void options.bridge.cancel(device, sessionId).catch(() => {});
            hooks.settle('failed', undefined, `远端执行超时（${Math.round(timeoutMs / 60000)} 分钟）`);
            return;
          }
          await sleep(pollMs);
        }
      })();
    },
    dispose(): void {
      disposed = true;
      for (const dispose of disposers) dispose();
      disposers.clear();
    },
  };
}
