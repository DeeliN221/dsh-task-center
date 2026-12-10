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
/** The single dispatcher the vendored board reads at run time. */
export const remoteRuns = {};
/** Install or clear the dispatcher (called by this plugin's entry point). */
export function setRemoteRunner(runner) {
    remoteRuns.current = runner;
}
