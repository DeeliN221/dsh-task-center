import Schema from '@deepseek-ai/schemastery';
import {apply as applySupervisor} from '../modules/supervisor/index.mjs';
import {apply as applyCron} from '../modules/cron/index.js';
import {guard, readJsonBody, writeJson} from '../modules/cron/routes.mjs';
import {createNotificationWorker} from '../modules/notifications/worker.mjs';

export const name = 'dsh-task-center';
export const inject = ['taskBoard', 'typertGateway', 'systemPrompt', 'webServer'];
export const Config = Schema.object({
  supervisor: Schema.object({settingsFile: Schema.string(), statePath: Schema.string(), deviceName: Schema.string(),
    pollMs: Schema.number(), localListMs: Schema.number(), localListTimeoutMs: Schema.number(), remoteWaitMs: Schema.number(), remoteIdleMs: Schema.number(), probeTimeoutMs: Schema.number()}),
  cron: Schema.object({dir: Schema.string(), pollMs: Schema.number()}),
  notifications: Schema.object({enabled: Schema.boolean(), routesFile: Schema.string(), statePath: Schema.string(),
    sessionRoot: Schema.string(), pollMs: Schema.number(), timeoutMs: Schema.number(), pythonBinary: Schema.string(), dryRun: Schema.boolean()}),
});

export function resolveConfig(config = {}) {
  return {
    supervisor: {settingsFile: '/data/dsh/supervisor/settings.json', statePath: '/data/dsh/supervisor/notifications.json',
      deviceName: 'NAS', pollMs: 3000, localListMs: 15000, localListTimeoutMs: 12000, remoteWaitMs: 60000, remoteIdleMs: 60000, ...config.supervisor},
    cron: {dir: '/data/dsh/cron', ...config.cron, managedNotifications: true},
    notifications: {enabled: true, routesFile: '/data/dsh/cron/notify-routes.json', statePath: '/data/dsh/cron/state/card-notify.json',
      sessionRoot: '/data/dsh/sessions', pollMs: 3000, timeoutMs: 180000, ...config.notifications},
  };
}

/** The only Cordis root: legacy data remains in place and routes/tools keep their names. */
export async function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig);
  const notifications = createNotificationWorker({config: config.notifications, getBoard: () => ctx.taskBoard.snapshot(),
    logger: message => {try {ctx.logger?.('dsh-task-center').warn(message);} catch {}}});
  ctx.effect(() => () => notifications.close(), 'dsh-task-center: managed notifications');
  const supervisor = await applySupervisor(ctx, {...config.supervisor, settingsOverrides: {
    // One owner for routed tasks even if general supervisor ntfy is disabled.
    managedNotificationRoutesFile: config.notifications.routesFile,
  }});
  const cron = applyCron(ctx, config.cron);
  const getConnection = () => ctx.get?.('connection');
  const state = async () => ({supervisor: supervisor.status(), cron: cron.snapshot(), notifications: await notifications.snapshot()});
  const disposers = [];
  function register(path, methods, handler) {
    disposers.push(ctx.webServer.register({kind: 'exact', path, async handler(req, res) {
      if (!methods.includes(req.method)) return writeJson(res, 405, {ok: false, error: 'method-not-allowed'}, {allow: methods.join(', ')});
      if (!guard(req, res, getConnection)) return;
      try {
        let body;
        if (req.method === 'POST') {
          if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return writeJson(res, 415, {ok: false, error: 'content-type-must-be-application-json'});
          const parsed = await readJsonBody(req, 64 * 1024);
          if (!parsed.ok) return writeJson(res, 400, {ok: false, error: parsed.error});
          body = parsed.value;
        }
        return writeJson(res, 200, await handler(body));
      } catch (error) {
        return writeJson(res, 400, {ok: false, error: String(error.message || error).replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').slice(0, 500)});
      }
    }}));
  }
  disposers.push(ctx.webServer.register({kind: 'exact', path: '/plugins/dsh-task-center/panel', handler: supervisor.panelHandler}));
  register('/plugins/dsh-task-center/state', ['GET'], state);
  register('/plugins/dsh-task-center/action', ['POST'], async body => {
    if (body.action === 'notifications_retry') {await notifications.tick(); return {ok: true, notifications: await notifications.snapshot()};}
    const result = await supervisor.action(body);
    return result && typeof result === 'object' && !Array.isArray(result) ? {ok: true, ...result} : {ok: true, value: result};
  });
  register('/plugins/dsh-task-center/notifications', ['GET', 'POST'], async body => {
    if (body) {
      if (body.action !== 'retry') throw new Error('action-must-be-retry');
      await notifications.tick();
    }
    return notifications.snapshot();
  });
  ctx.effect(() => () => {for (const dispose of disposers.reverse()) dispose?.();}, 'dsh-task-center: routes');
  notifications.start();
  // Cordis interprets apply's resolved value as a cleanup effect. Internal
  // services stay in closures; startup must resolve to undefined.
}
