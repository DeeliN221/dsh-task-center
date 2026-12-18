/**
 * Hand-off between the vendored task board and this plugin's remote bridge.
 *
 * The board host is bundled from `vendor/task-board/src` and the supervisor's
 * SSH bridge lives in `modules/supervisor`; the two meet through this module.
 * The vendor build externalizes it, so the vendored `lib/index.js` imports the
 * SAME holder object this plugin's entry assigns: one process, one dispatcher,
 * no injection order dependency between the board mount and the supervisor.
 *
 * A card without `device` never touches this module; the holder stays empty on
 * a Host whose supervisor has no `remoteMachines` configured, and a device card
 * run there fails closed with a readable reason.
 */

/** One execution dispatched to a device the supervisor operates. */
export interface RemoteRunTask {
  readonly id: string
  readonly title: string
  readonly prompt: string
  readonly device?: string
  readonly sourceSessionId?: string
}

/** Settlement channel the board hands to a remote dispatcher. */
export interface RemoteRunHooks {
  /** The execution this dispatch belongs to: stable per attempt. */
  readonly executionId: string
  /** Report the device session as soon as it exists, before it is prompted. */
  onSession(sessionId: string): void
  /** Close the execution. Idempotent: a settled execution is never re-settled. */
  settle(outcome: 'succeeded' | 'failed' | 'cancelled', summary?: string, error?: string): void
}

/** What the board requires of a remote dispatcher. */
export interface RemoteRunner {
  /**
   * Create the device session and prompt it. Resolves once the prompt is
   * accepted; settlement arrives later through {@link RemoteRunHooks.settle}.
   */
  run(task: RemoteRunTask, hooks: RemoteRunHooks): Promise<void>
  /**
   * Observe an execution that this process did not launch (for example after a
   * Host restart). Look up only the execution's exact remote task id, never
   * create, prompt or cancel, and leave an unknown outcome open.
   * @param task - the board task that owns the execution.
   * @param hooks - settlement channel for the execution.
   * @param sessionId - the session id already recorded on the execution, when any.
   */
  resume?(task: RemoteRunTask, hooks: RemoteRunHooks, sessionId?: string): Promise<void>
  /** Stop polling and settle nothing further (plugin reload / Host shutdown). */
  dispose?(): void
}

/** The single dispatcher the vendored board reads at run time. */
export const remoteRuns: { current?: RemoteRunner } = {}

/** Install or clear the dispatcher (called by this plugin's entry point). */
export function setRemoteRunner(runner: RemoteRunner | undefined): void {
  remoteRuns.current = runner
}
