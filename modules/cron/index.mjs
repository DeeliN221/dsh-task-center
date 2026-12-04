// dsh-cron — host half of the plugin.
//
// A Cordis functional plugin (no class, no DSH package import): it injects the
// host `webServer`, owns one scheduler instance and publishes the two routes
// the ops-center "定时脚本" tab reads. The scheduler itself lives in
// lib/scheduler.mjs and is plain Node — it runs with no LLM, no shell and no
// npm dependency, and can also be driven from the CLI for smoke tests.
//
// Deployment: the package is inserted by cordis.patch.yml; the profile's
// package.json + bundles entry (and the service/run.py seed) are the Lead's
// step, deliberately not touched from here.
import { createCronService, defaultCronDir } from './scheduler.mjs';
import { makeCronRoutes } from './routes.mjs';
/** Plugin name, used by the host loader and by log lines. */
export const name = 'dsh-cron';
/** The one required host service: routes are mounted through it. */
export const inject = ['webServer'];
/** Fallback logger when the host has no logger service (e.g. a test harness). */
function hostLogger(ctx) {
    try {
        const host = ctx;
        if (host && typeof host.logger === 'function') {
            const logger = host.logger('dsh-cron');
            return (...parts) => {
                try {
                    logger?.info?.(...parts.map((part) => (typeof part === 'string' ? part : String(part))));
                }
                catch { /* logging must never break the scheduler */ }
            };
        }
    }
    catch { /* fall through to console */ }
    return (...parts) => {
        try {
            console.log('[dsh-cron]', ...parts);
        }
        catch { /* ignore */ }
    };
}
function connectionGetter(ctx) {
    return () => {
        try {
            const host = ctx;
            return typeof host?.get === 'function' ? host.get('connection') : undefined;
        }
        catch {
            return undefined;
        }
    };
}
/**
 * Cordis plugin entry point.
 * @param ctx host context
 * @param config optional patch config
 * @returns the running scheduler service, owned by the plugin effect.
 */
export function apply(ctx, config = {}) {
    const options = config && typeof config === 'object' ? config : {};
    const dir = typeof options.dir === 'string' && options.dir !== '' ? options.dir : defaultCronDir();
    const requestedPoll = options.pollMs;
    const pollMs = typeof requestedPoll === 'number' && Number.isFinite(requestedPoll) && requestedPoll > 0 ? requestedPoll : undefined;
    const logger = hostLogger(ctx);
    const service = createCronService({ dir, pollMs, logger, managedNotifications: options.managedNotifications === true });
    const routes = makeCronRoutes({ service, getConnection: connectionGetter(ctx) });
    const disposers = routes.map((route) => ctx.webServer.register(route));
    // Routes and timer live and die with the plugin instance: one disposer owns
    // both so a reload cannot leave a second scheduler ticking.
    ctx.effect(() => async () => {
        for (const dispose of disposers.splice(0).reverse()) {
            try {
                dispose?.();
            }
            catch { /* the host may already have torn the route down */ }
        }
        await service.close();
    }, 'dsh-cron: scheduler + routes');
    service.start();
    return service;
}
