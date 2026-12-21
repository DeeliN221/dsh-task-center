import Schema from '@deepseek-ai/schemastery';
import {join, resolve} from 'node:path';
import type {IncomingMessage} from 'node:http';
import {DEFAULT_DSH_HOME, boardFields, mountBoardHost, resolveDshHome, singleInstance} from './vendor-board.mjs';
import type {BoardHostContext, BoardMountConfig, BoardService} from './vendor-board.mjs';
import {apply as applySupervisor} from '../modules/supervisor/index.mjs';
import {apply as applyCron} from '../modules/cron/index.mjs';
import {guard, readJsonBody, writeJson} from '../modules/cron/routes.mjs';
import {createNotificationWorker} from '../modules/notifications/worker.mjs';
import {readPreview} from './preview.mjs';
import {registerBoardRoutes} from './board-routes.mjs';
import {createRemoteDispatcher, type RemoteMachineView} from './remote-dispatch.mjs';
import {setRemoteRunner} from './remote-runs.mjs';
import {applyTaskNotes, resolveTaskNotesConfig, type ResolvedTaskNotesConfig, type TaskNotesConfigInput} from '../modules/tasknotes/index.mjs';
import {readScheduledNotePrompt} from '../modules/tasknotes/scheduled-prompt.mjs';
import type {RouteHandler} from './board-routes.mjs';
import {SESSION_ID_PATTERN, SESSION_TASKS_PATH, buildSessionTasks} from './session-tasks.mjs';

export const name = 'dsh-task-center';

/**
 * Union of what the absorbed board host injects and what this plugin's own
 * modules read. `taskBoard` is no longer an external dependency: this apply
 * provides it through `./vendor-board.mjs` before the supervisor starts, and
 * injecting a service this row itself provides would wait on itself.
 */
export const inject = ['systemPrompt', 'typertGateway', 'workspaceRegistry', 'webServer', 'agents', 'commands', 'sessions', 'sessionQuery'];

export const Config = Schema.object({
  dshHome: Schema.string().description(`DSH home directory; every derived path is resolved from it (default: DSH_HOME, else ${DEFAULT_DSH_HOME}).`),
  // The board's own settings card fields, verbatim: the absorbed host still
  // reads them off this row, so the loader must validate the same schema.
  ...boardFields,
  supervisor: Schema.object({settingsFile: Schema.string(), statePath: Schema.string(), deviceName: Schema.string(),
    pollMs: Schema.number(), localListMs: Schema.number(), localListTimeoutMs: Schema.number(), remoteWaitMs: Schema.number(), remoteIdleMs: Schema.number(), probeTimeoutMs: Schema.number(),
    remoteProbeBackoffMs: Schema.array(Schema.number())}),
  cron: Schema.object({dir: Schema.string(), pollMs: Schema.number()}),
  notifications: Schema.object({enabled: Schema.boolean(), routesFile: Schema.string(), statePath: Schema.string(),
    sessionRoot: Schema.string(), pollMs: Schema.number(), timeoutMs: Schema.number(), pythonBinary: Schema.string(), dryRun: Schema.boolean()}),
  // TaskNotes bridge: opt-in, empty vault path keeps it off.
  tasknotes: Schema.object({enabled: Schema.boolean(), vaultPath: Schema.string(), tasksFolder: Schema.string(),
    archiveFolder: Schema.string(), taskTag: Schema.string(), linksPath: Schema.string(), writeBack: Schema.boolean(), candidateDays: Schema.number()}),
});

/** One exact host route: the shape the Host web server registers and disposes. */
interface ExactRoute {
  kind: 'exact';
  path: string;
  handler: RouteHandler;
}

/**
 * The cordis context face this entry point reads. Every member is an opaque
 * host service; the board's own document is read through `taskBoard` and the
 * remaining modules receive the same object (they each declare the slice they
 * read).
 */
interface HostContext extends BoardHostContext {
  taskBoard: BoardService;
  webServer: {register(route: ExactRoute): () => void};
  effect(callback: () => () => void, label?: string): void;
  inject(names: readonly string[], callback: (child: HostContext) => unknown): unknown;
  get?(name: string): unknown;
  logger?(name: string): {warn(message: string): void};
}

/** Supervisor config the row may pin; every other field is derived from the home. */
export interface SupervisorConfigInput {
  settingsFile?: string;
  statePath?: string;
  deviceName?: string;
  pollMs?: number;
  localListMs?: number;
  localListTimeoutMs?: number;
  remoteWaitMs?: number;
  remoteIdleMs?: number;
  probeTimeoutMs?: number;
  remoteProbeBackoffMs?: number[];
}

/** Script-scheduler config: one directory and the roster poll cadence. */
export interface CronConfigInput {
  dir?: string;
  pollMs?: number;
}

/** Managed card-notification worker config the row may pin. */
export interface NotificationConfigInput {
  enabled?: boolean;
  routesFile?: string;
  statePath?: string;
  sessionRoot?: string;
  pollMs?: number;
  timeoutMs?: number;
  pythonBinary?: string;
  dryRun?: boolean;
}

/**
 * One row config as the loader validated it. The board's own fields stay opaque
 * (`BoardMountConfig`): the vendored host owns their schema and forwards them.
 */
export type RowConfig = BoardMountConfig & {
  dshHome?: string;
  supervisor?: SupervisorConfigInput;
  cron?: CronConfigInput;
  notifications?: NotificationConfigInput;
  tasknotes?: TaskNotesConfigInput;
};

/** The supervisor config after every default is filled in. */
export interface ResolvedSupervisorConfig extends SupervisorConfigInput {
  settingsFile: string;
  statePath: string;
  deviceName: string;
  pollMs: number;
  localListMs: number;
  localListTimeoutMs: number;
  remoteWaitMs: number;
  remoteIdleMs: number;
}

/** The scheduler config after every default is filled in. */
export interface ResolvedCronConfig extends CronConfigInput {
  dir: string;
  /** The supervisor routes task notifications, so the scheduler stays out of push. */
  managedNotifications: true;
}

/** The notification worker config after every default is filled in. */
export interface ResolvedNotificationConfig extends NotificationConfigInput {
  enabled: boolean;
  routesFile: string;
  statePath: string;
  sessionRoot: string;
  pollMs: number;
  timeoutMs: number;
}

/** Every module config this row derives from one home directory. */
export interface ResolvedConfig {
  dshHome: string;
  supervisor: ResolvedSupervisorConfig;
  cron: ResolvedCronConfig;
  notifications: ResolvedNotificationConfig;
  tasknotes: ResolvedTaskNotesConfig;
}

/**
 * Resolve every site path from one home directory.
 *
 * The defaults reproduce the NAS deployment exactly, but they are derived now:
 * `DSH_HOME` sets the home, the patch config can override it with `dshHome`,
 * and every module can still pin its own path individually.
 * @param config - the row config.
 * @param env - process environment (test seam).
 * @returns the resolved module configs.
 */
export function resolveConfig(config: RowConfig = {}, env: NodeJS.ProcessEnv = process.env): ResolvedConfig {
  const home = resolveDshHome(env, config.dshHome);
  return {
    dshHome: home,
    supervisor: {settingsFile: join(home, 'supervisor', 'settings.json'), statePath: join(home, 'supervisor', 'notifications.json'),
      deviceName: 'NAS', pollMs: 3000, localListMs: 15000, localListTimeoutMs: 12000, remoteWaitMs: 60000, remoteIdleMs: 60000, ...config.supervisor},
    cron: {dir: join(home, 'cron'), ...config.cron, managedNotifications: true},
    notifications: {enabled: true, routesFile: join(home, 'cron', 'notify-routes.json'), statePath: join(home, 'cron', 'state', 'card-notify.json'),
      sessionRoot: join(home, 'sessions'), pollMs: 3000, timeoutMs: 180000, ...config.notifications},
    tasknotes: resolveTaskNotesConfig(config.tasknotes, home),
  };
}

/** The message of an unknown thrown value, as the route error bodies say it. */
function errorMessage(error: unknown): string {
  return String((error as {message?: unknown} | null | undefined)?.message || error);
}

/** One host-logger writer; logging must never break a route. */
function warnHost(ctx: HostContext, message: string): void {
  try { ctx.logger?.('dsh-task-center')?.warn(message); } catch { /* ignore */ }
}

/**
 * Plugin entry point: board host first (it publishes `taskBoard`), then the
 * supervisor, the script scheduler and the managed notification worker on the
 * very same context, so all of them read the real board service.
 * @param ctx - cordis plugin context.
 * @param rawConfig - the row config as the loader resolved it.
 */
export function apply(ctx: HostContext, rawConfig: RowConfig = {}): void {
  // One live copy per process: the Host web server rejects a duplicate route
  // path, so a reloading row must wait for the previous mount to dispose.
  return singleInstance(ctx, () => applyOnce(ctx, rawConfig ?? {}));
}

function applyOnce(ctx: HostContext, rawConfig: RowConfig): void {
  const config = resolveConfig(rawConfig);
  mountBoardHost(ctx, rawConfig, config.tasknotes.enabled
    ? taskId => readScheduledNotePrompt(config.tasknotes, taskId)
    : undefined);
  // Commit the provider before consumers await I/O. Keeping provider and async
  // consumers in one loading fiber loses its provisional service on Host reload.
  // A child injection tracks the real service and owns all consumer cleanup.
  ctx.inject(['taskBoard'], child => startConsumers(child, config));
}

async function startConsumers(ctx: HostContext, config: ReturnType<typeof resolveConfig>): Promise<void> {
  // The supervisor declares the slice of the cordis context it reads (gateway,
  // prompt, session and board-task services this entry point never touches). It
  // receives the very same live context object; the cast marks that boundary.
  const supervisorContext = ctx as unknown as Parameters<typeof applySupervisor>[0];
  const supervisor = await applySupervisor(supervisorContext, {...config.supervisor, settingsOverrides: {
    // One owner for routed tasks even if general supervisor ntfy is disabled.
    managedNotificationRoutesFile: config.notifications.routesFile,
  }});
  // Device cards are dispatched through the supervisor's bridge. The board
  // host was mounted earlier and reads the shared holder at run time, so this
  // assignment is what makes a `device` card reachable without changing the
  // board's mount contract or its position in the loading order.
  const remoteView = supervisor as unknown as {
    remote?: Parameters<typeof createRemoteDispatcher>[0]['bridge'];
    remoteMachines?: readonly RemoteMachineView[];
  };
  if (remoteView.remote !== undefined && (remoteView.remoteMachines ?? []).length > 0) {
    const remoteDispatcher = createRemoteDispatcher({bridge: remoteView.remote,
      machines: remoteView.remoteMachines as readonly RemoteMachineView[]});
    setRemoteRunner(remoteDispatcher);
    ctx.effect(() => () => {
      setRemoteRunner(undefined);
      remoteDispatcher.dispose();
    }, 'dsh-task-center: remote device dispatch');
    const recover = (ctx.taskBoard as BoardService & {recoverRemoteExecutions?: () => unknown}).recoverRemoteExecutions;
    if (typeof recover === 'function') {
      try {
        void Promise.resolve(recover.call(ctx.taskBoard)).catch((error: unknown) => {
          warnHost(ctx, `恢复远端执行失败：${error instanceof Error ? error.message : String(error)}`);
        });
      } catch (error) {
        warnHost(ctx, `恢复远端执行失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  const cron = applyCron(ctx, config.cron);
  // The TaskNotes bridge is opt-in; its tools appear on the board extension
  // surface and its subscriber writes execution state back into the notes.
  const disposeTaskNotes = await applyTaskNotes(ctx, config.tasknotes);
  ctx.effect(() => () => disposeTaskNotes(), 'dsh-task-center: tasknotes bridge');
  const notifications = createNotificationWorker({config: config.notifications, getBoard: () => ctx.taskBoard.snapshot(),
    logger: message => {warnHost(ctx, message);}});
  ctx.effect(() => () => notifications.close(), 'dsh-task-center: managed notifications');
  const getConnection = () => ctx.get?.('connection');
  // Health/panel reads avoid cloning composed receipt bodies; details remain
  // available by id, with an explicit compatibility opt-in for complete rows.
  const state = async ({records = 'summary'}: {records?: 'summary' | 'full'} = {}) => ({supervisor: records === 'full' ? supervisor.status() : supervisor.summaryStatus(),
    cron: cron.snapshot(), notifications: await notifications.snapshot()});
  const disposers: Array<() => void> = [];
  function register(path: string, methods: readonly string[], handler: (body: Record<string, unknown> | undefined, req: IncomingMessage) => unknown): void {
    disposers.push(ctx.webServer.register({kind: 'exact', path, async handler(req, res, peer) {
      const method = req.method ?? '';
      if (!methods.includes(method)) return writeJson(res, 405, {ok: false, error: 'method-not-allowed'}, {allow: methods.join(', ')});
      if (!guard(req, res, getConnection, peer)) return;
      try {
        // Only a POST reads a body; the reads above pass it through untouched.
        let body: Record<string, unknown> | undefined;
        if (req.method === 'POST') {
          if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return writeJson(res, 415, {ok: false, error: 'content-type-must-be-application-json'});
          const parsed = await readJsonBody(req, 64 * 1024);
          if (!parsed.ok) return writeJson(res, 400, {ok: false, error: parsed.error});
          body = parsed.value;
        }
        return writeJson(res, 200, await handler(body, req));
      } catch (error) {
        return writeJson(res, 400, {ok: false, error: errorMessage(error).replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').slice(0, 500)});
      }
    }}));
  }
  const boardRoutes = registerBoardRoutes({
    register: (path, handler) => ctx.webServer.register({kind: 'exact', path, handler}),
    getBoard: () => ctx.taskBoard,
    getConnection,
    logger: message => {warnHost(ctx, message);},
  });
  ctx.effect(() => () => boardRoutes.dispose(), 'dsh-task-center: board delta transport');
  register('/plugins/dsh-task-center/state', ['GET'], async (_body, req) => {
    const records = new URL(req?.url ?? '/', 'http://localhost').searchParams.get('records') === '1' ? 'full' : 'summary';
    return state({records});
  });
  // Read-only task list for one Conversation's Session panel section: the
  // snapshot is filtered by source Session and projected to bounded summaries
  // here, behind the same access guard as every route.
  register(SESSION_TASKS_PATH, ['GET'], async (_body, req) => {
    const sessionId = new URL(req?.url ?? '/', 'http://localhost').searchParams.get('sessionId') ?? '';
    if (!SESSION_ID_PATTERN.test(sessionId)) throw new Error('sessionId-invalid');
    return buildSessionTasks(ctx.taskBoard.snapshot(), sessionId);
  });
  register('/plugins/dsh-task-center/action', ['POST'], async body => {
    // The method fence above admits only POST, which always carries a parsed body.
    if (body?.action === 'notifications_retry') {await notifications.tick(); return {ok: true, notifications: await notifications.snapshot()};}
    const result = await supervisor.action(body as Parameters<typeof supervisor.action>[0]);
    return result && typeof result === 'object' && !Array.isArray(result) ? {ok: true, ...result} : {ok: true, value: result};
  });
  disposers.push(ctx.webServer.register({kind: 'exact', path: '/plugins/dsh-task-center/file', async handler(req, res, peer) {
    if (req.method !== 'GET') return writeJson(res, 405, {ok: false, error: 'method-not-allowed'}, {allow: 'GET'});
    if (!guard(req, res, getConnection, peer)) return;
    try {
      const query = new URL(req.url ?? '/', 'http://localhost').searchParams.get('path');
      return writeJson(res, 200, await readPreview(query, [resolve(config.dshHome, '..', 'workspace'), process.env.DSH_WORKSPACE].filter(Boolean)));
    } catch (error) {
      return writeJson(res, 400, {ok: false, error: errorMessage(error).slice(0, 300)});
    }
  }}));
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
