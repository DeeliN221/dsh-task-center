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
import type { CronLogger, CronService } from './scheduler.mjs';
import type { CronRouteDescriptor } from './routes.mjs';

/** The host context surface this plugin needs; cordis satisfies it structurally.
 * The two calls into the host (`webServer.register`, `effect`) are intentionally
 * loose: their concrete types live in the host package and every other member is
 * probed at runtime, so this plugin only requires the members it touches. */
export interface CronHostContext {
  logger?: unknown;
  get?: unknown;
  webServer: { register(route: CronRouteDescriptor): any };
  effect(callback: () => unknown, label: string): any;
}

/** Row config this plugin reads (the loader may leave every field out). */
export interface CronPluginConfig {
  dir?: string;
  pollMs?: number;
  managedNotifications?: boolean;
}

/** Plugin name, used by the host loader and by log lines. */
export const name = 'dsh-cron';

/** The one required host service: routes are mounted through it. */
export const inject = ['webServer'];

/** Host logger factory shape, probed at runtime: only `logger(name).info(...)` is used. */
type HostLoggerFactory = (name: string) => { info?: (...parts: unknown[]) => unknown } | undefined;

/** Fallback logger when the host has no logger service (e.g. a test harness). */
function hostLogger(ctx: unknown): CronLogger {
  try {
    const host = ctx as { logger?: unknown } | null | undefined;
    if (host && typeof host.logger === 'function') {
      const logger = (host.logger as HostLoggerFactory)('dsh-cron');
      return (...parts: unknown[]) => {
        try {
          logger?.info?.(...parts.map((part) => (typeof part === 'string' ? part : String(part))));
        } catch { /* logging must never break the scheduler */ }
      };
    }
  } catch { /* fall through to console */ }
  return (...parts: unknown[]) => {
    try {
      console.log('[dsh-cron]', ...parts);
    } catch { /* ignore */ }
  };
}

function connectionGetter(ctx: unknown): () => unknown {
  return () => {
    try {
      const host = ctx as { get?: unknown } | null | undefined;
      return typeof host?.get === 'function' ? (host.get as (name: string) => unknown)('connection') : undefined;
    } catch {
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
export function apply(ctx: CronHostContext, config: CronPluginConfig = {}): CronService {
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
      } catch { /* the host may already have torn the route down */ }
    }
    await service.close();
  }, 'dsh-cron: scheduler + routes');

  service.start();
  return service;
}
