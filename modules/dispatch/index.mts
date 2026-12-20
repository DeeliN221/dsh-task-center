import Schema from '@deepseek-ai/schemastery';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { randomUUID } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readJsonBody, writeJson } from '../cron/routes.mjs';
import { ImSteward, type InboxMessage, type PrivateIm } from './steward.mjs';
import { StewardStore, stewardSettings, type StewardSettings } from './steward-store.mjs';
import type { AdviceModel, AdvisorDefaults } from './steward-advice.mjs';
import { openWorkLedger } from './ledger.mjs';
import { ExecutionController, stableId, type NativeEvent } from './execution.mjs';
import { createNativeExecutor, type NativeHost } from './native.mjs';
import { createA2AHandler, createPeerClient, taskOf } from './protocol.mjs';
import { DispatchCoordinator, dispatchSummary } from './coordinator.mjs';
import { authenticatePeers, peerFetch, readToken, type PeerSettings } from './transport.mjs';
import type { PeerClient, WorkerRoute, WorkRequest } from './types.mjs';

export const name = 'dsh-agent-dispatch';
export const inject = ['tools', 'typertGateway', 'sessionController', 'sessions', 'sessionQuery', 'workspaceRegistry', 'agents', 'llm', 'webServer'];
export const Config = Schema.object({ settingsFile: Schema.string().description('Absolute path to the device dispatch settings.').required() });

interface DevicePeer extends PeerSettings {
  roots: string[];
  workers: string[];
}
export interface DispatchSettings {
  device: string;
  endpoint: string;
  stateDir: string;
  roots: string[];
  workers: WorkerRoute[];
  defaultWorker: string;
  inbound: Array<{ id: string; tokenFile: string }>;
  peers: DevicePeer[];
  steward?: StewardSettings;
}
interface DispatchContext extends NativeHost {
  typertGateway: { invoke(options: { namespace: string; method: string; args: object; peer: object; signal: AbortSignal }): Promise<unknown> };
  tools: { register(tool: ReturnType<typeof defineTool>): () => void };
  webServer: { register(route: { kind: 'exact'; path: string; auth: 'anonymous' | 'required'; handler(req: IncomingMessage, res: ServerResponse, peer?: { principal?: { kind?: string } }): void | Promise<void> }): () => void };
  effect(setup: () => (() => void | Promise<void>) | void, label?: string): void;
  on(name: 'session/event', handler: (session: { id: string }, event: NativeEvent) => void, options: { global: boolean }): () => void;
  on(name: 'agent/status' | 'agent/created' | 'agent/disposed', handler: (event: { agent: { id: string }; status?: string }) => void, options: { global: boolean }): () => void;
  provide(name: string, value: unknown): void;
  logger?: { warn(message: string): void } | ((name: string) => { warn(message: string): void });
  inject(names: readonly string[], callback: (child: DispatchContext) => void | (() => void)): void;
}

function isObject(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Invalid dispatch setting ${field}`);
  return value;
}
function array(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`Invalid dispatch array ${field}`);
  return value;
}
function objectArray(value: unknown, field: string): Record<string, unknown>[] {
  return array(value, field).map(item => { if (!isObject(item)) throw new Error(`Invalid entry in ${field}`); return item; });
}
function identity(value: unknown): string {
  const id = requiredString(value, 'id');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(id)) throw new Error('Invalid dispatch identity');
  return id;
}
function paths(value: unknown, field: string): string[] {
  return array(value, field).map(item => { const path = requiredString(item, field); if (!isAbsolute(path)) throw new Error(`Absolute path required for ${field}`); return path; });
}

export function loadDispatchSettings(file: string): DispatchSettings {
  if (!isAbsolute(file)) throw new Error('Dispatch settings path must be absolute');
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!isObject(raw)) throw new Error('Invalid dispatch settings object');
  const device = identity(raw.device);
  const endpoint = new URL(requiredString(raw.endpoint, 'endpoint'));
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== '/a2a') throw new Error('Dispatch endpoint must be an absolute /a2a HTTP(S) URL');
  const roots = paths(raw.roots, 'roots').map(path => realpathSync(path));
  const workers = objectArray(raw.workers, 'workers').map(row => ({ id: identity(row.id), description: requiredString(row.description, 'description'), provider: requiredString(row.provider, 'provider'), model: requiredString(row.model, 'model'),
    ...(row.reasoningEffort === undefined ? {} : { reasoningEffort: requiredString(row.reasoningEffort, 'reasoningEffort') }),
    ...(row.agentPreset === undefined ? {} : { agentPreset: requiredString(row.agentPreset, 'agentPreset') }) }));
  const defaultWorker = identity(raw.defaultWorker);
  if (!roots.length || roots.some(root => resolve(root, '..') === root) || !workers.some(worker => worker.id === defaultWorker) || new Set(workers.map(worker => worker.id)).size !== workers.length) throw new Error('Dispatch requires bounded approved directories and distinct configured workers');
  const inbound = objectArray(raw.inbound ?? [], 'inbound').map(row => ({ id: identity(row.id), tokenFile: requiredString(row.tokenFile, 'tokenFile') }));
  const peers = objectArray(raw.peers ?? [], 'peers').map(row => {
    const ssh = row.ssh;
    if (ssh !== undefined && !isObject(ssh)) throw new Error('Invalid SSH peer settings');
    return { id: identity(row.id), url: requiredString(row.url, 'url'), tokenFile: requiredString(row.tokenFile, 'tokenFile'), roots: paths(row.roots, 'peer.roots'), workers: array(row.workers, 'peer.workers').map(identity),
      ...(ssh === undefined ? {} : { ssh: { host: requiredString(ssh.host, 'ssh.host'), port: Number(ssh.port), ...(ssh.wslDistribution === undefined ? {} : { wslDistribution: requiredString(ssh.wslDistribution, 'ssh.wslDistribution') }) } }) };
  });
  if (new Set([device, ...peers.map(peer => peer.id)]).size !== peers.length + 1 || new Set(inbound.map(peer => peer.id)).size !== inbound.length) throw new Error('Dispatch device and peer identities must be distinct');
  const dshHome = process.env.DSH_HOME || resolve(homedir(), '.dsh');
  const stateDir = raw.stateDir === undefined ? resolve(dshHome, 'agent-dispatch', 'records') : requiredString(raw.stateDir, 'stateDir');
  if (!isAbsolute(stateDir)) throw new Error('Dispatch stateDir must be absolute');
  const steward = stewardSettings(raw.steward, roots, workers, defaultWorker);
  return { device, endpoint: endpoint.href, stateDir, roots, workers, defaultWorker, inbound, peers, ...(steward && { steward }) };
}

export interface DispatchView {
  devices(): Array<{ id: string; roots: string[]; workers: Array<{ id: string; description?: string }> }>;
  snapshot(): { devices: ReturnType<DispatchView['devices']>; tasks: Record<string, unknown>[]; received: Record<string, unknown>[]; totalTasks: number; totalReceived: number };
  subscribe(listener: () => void): () => void;
}

export function apply(ctx: DispatchContext, config: { settingsFile: string }): void {
  const settings = loadDispatchSettings(config.settingsFile);
  const lifetime = new AbortController();
  const signal = lifetime.signal;
  const log = (message: string) => {
    const logger = typeof ctx.logger === 'function' ? ctx.logger(name) : ctx.logger;
    logger?.warn(message);
  };
  const tokens = new Map(settings.inbound.map(peer => [peer.id, readToken(peer.tokenFile)]));
  if (new Set([...tokens.values()].map(token => token.toString())).size !== tokens.size) throw new Error('Each A2A principal requires a distinct token');
  const peers = new Map<string, PeerClient>(settings.peers.map(peer => [peer.id, createPeerClient(new URL('/a2a', peer.url).href, peerFetch(peer, signal))]));
  const ledger = openWorkLedger(settings.stateDir);
  const hostPeer = { id: `${name}:${randomUUID()}`, ctx, principal: { kind: 'owner' }, signal, interactions: 'none', dispose: async () => lifetime.abort() };
  const invoke = (method: string, request: Record<string, unknown>, namespace = 'session') => ctx.typertGateway.invoke({ namespace, method, args: { request }, peer: hostPeer, signal });
  const native = createNativeExecutor(ctx, invoke);
  let steward: ImSteward | undefined;
  const updates = new Set<() => void>();
  const service = new ExecutionController({ ledger, native, roots: settings.roots, workers: settings.workers, signal, log,
    canAdmit: row => !row.principal.startsWith('steward:') || !!steward?.canAdmit(row) });
  const localPrincipal = `local:${settings.device}`;
  peers.set(settings.device, {
    async send(messageId, work, requestSignal) { requestSignal.throwIfAborted(); return taskOf(await service.submit(localPrincipal, messageId, undefined, work)); },
    async get(id, requestSignal) { requestSignal.throwIfAborted(); const row = service.get(localPrincipal, id); if (!row) throw new Error('Task not found'); return taskOf(row); },
    async find(messageId, requestSignal) { requestSignal.throwIfAborted(); const row = service.get(localPrincipal, stableId('execution', localPrincipal, messageId)); return row ? taskOf(row) : undefined; },
    async cancel(id, requestSignal) { requestSignal.throwIfAborted(); return taskOf(await service.cancel(localPrincipal, id)); },
    async *subscribe(id, requestSignal) { for await (const row of service.subscribe(localPrincipal, id, requestSignal)) yield taskOf(row); },
  });
  const coordinator = new DispatchCoordinator({ ledger, signal, log, peer: device => {
    const peer = peers.get(device);
    if (!peer) throw new Error('Unknown dispatch device. Use devices to list configured destinations.');
    return peer;
  }, deliver: native.deliverCallback });
  ctx.effect(() => async () => {
    lifetime.abort();
    await Promise.allSettled([coordinator.close(), service.close(), steward?.close()]);
  }, name);
  if (settings.steward) {
    const config = settings.steward;
    const instance = steward = new ImSteward({ db: new StewardStore(settings.stateDir, config), service, native, signal, log,
      im: () => ctx.get('dshIm') as PrivateIm | undefined, model: () => ctx.get('llm') as AdviceModel,
      defaults: () => ctx.get('agentDefaultModel') as AdvisorDefaults | undefined,
      visible: id => Array.isArray(ctx.workspaceRegistry.archivedSessionIds) && !ctx.workspaceRegistry.archivedSessionIds.includes(id),
      publish: () => { for (const listener of updates) listener(); } });
    ctx.provide('dshImSteward', { receive: (message: InboxMessage) => instance.receive(message) });
    ctx.inject(['dshIm'], () => { instance.recover(); });
    ctx.effect(() => ctx.webServer.register({kind: 'exact', path: '/plugins/dsh-agent-dispatch/steward', auth: 'required', async handler(req, res, peer) {
      if (req.method !== 'POST') return writeJson(res, 405, {ok: false});
      if (peer?.principal?.kind !== 'owner' || req.headers.origin !== config.site) return writeJson(res, 403, {ok: false});
      if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') return writeJson(res, 415, {ok: false});
      try {
        const input = await readJsonBody(req, 4096);
        const result = input.ok && await instance.manage(input.value);
        if (!result) return writeJson(res, 400, {ok: false});
        writeJson(res, 200, {ok: true, ...result, dispatchEnabled: config.dispatch, crossRead: config.crossRead, crossWrite: config.crossRead && config.crossWrite, notify: config.notify});
      } catch (error) { log('Could not update private chat bindings'); writeJson(res, 503, {ok: false}); }
    }}), 'Private chat bindings');
  }
  const handler = createA2AHandler({ service, name: `DSH · ${settings.device}`, endpoint: settings.endpoint, workers: settings.workers, defaultCwd: settings.roots[0], defaultWorker: settings.defaultWorker,
    authenticate: authorization => authenticatePeers(tokens, authorization), signal });
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/.well-known/agent-card.json', auth: 'anonymous', handler: handler.card }), 'A2A Agent Card');
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/a2a', auth: 'anonymous', handler: handler.rpc }), 'A2A JSON-RPC');
  function changed(id: string, input = false) {
    service.sessionChanged(id);
    steward?.sessionChanged(id, input);
  }
  ctx.on('session/event', (session, event) => {
    if (['agent/inbox/spliced', 'turn/end', 'goal/change', 'user/message'].includes(event.type)) {
      changed(session.id, event.type === 'user/message' || event.type === 'agent/inbox/spliced');
    }
  }, { global: true });
  ctx.on('agent/status', ({ agent, status }) => { if (status === 'idle' || status === 'running') changed(agent.id); if (status === 'idle') coordinator.ownerAvailable(agent.id); }, { global: true });
  ctx.on('agent/created', ({ agent }) => { changed(agent.id); coordinator.ownerAvailable(agent.id); }, { global: true });
  ctx.on('agent/disposed', ({ agent }) => { changed(agent.id); }, { global: true });
  const devices = () => [{ id: settings.device, roots: settings.roots, workers: settings.workers.map(({ id, description }) => ({ id, description })) },
    ...settings.peers.map(peer => ({ id: peer.id, roots: peer.roots, workers: peer.workers.map(id => ({ id })) }))];
  const projected = new Map<string, Record<string, unknown>>();
  const received = new Map<string, Record<string, unknown>>();
  const project = (row: import('./types.mjs').RecordOfWork) => {
    if (row.kind === 'dispatch') projected.set(row.id, dispatchSummary(row));
    else if (row.principal.startsWith('steward:')) steward?.changed(row.id);
    else if (row.principal !== localPrincipal) received.set(row.id, { id: row.id, title: row.work.prompt.split(/\r?\n/)[0].slice(0, 160), peer: row.principal, worker: row.work.worker, cwd: row.work.cwd, state: row.state, admitted: row.admitted, sessionId: row.executionSessionId ?? row.sessionId, observationError: row.observationError, updatedAt: row.updatedAt });
  };
  ledger.list().forEach(project);
  ctx.effect(() => ledger.subscribe(project), 'Dispatch projection');
  const recent = (rows: Map<string, Record<string, unknown>>) => [...rows.values()].sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt)).slice(0, 50);
  const view: DispatchView = {
    devices,
    snapshot: () => {
      const incoming = new Map(received);
      for (const item of steward?.records() ?? []) incoming.set(item.id, item);
      return { devices: devices(), tasks: recent(projected), received: recent(incoming), totalTasks: projected.size, totalReceived: incoming.size };
    },
    subscribe(listener) {
      const stop = ledger.subscribe(listener);
      updates.add(listener);
      return () => { updates.delete(listener); stop(); };
    },
  };
  ctx.provide('agentDispatch', view);
  // The owner Web UI and optional board read the same durable projection.
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/plugins/dsh-agent-dispatch/state', auth: 'required', handler(req, res, peer) {
    if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
    if (peer?.principal?.kind !== 'owner') { res.writeHead(403); res.end(); return; }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ...view.snapshot(), ...(steward && {steward: true}) }));
  } }), 'Dispatch owner state');
  const eventClients = new Set<ServerResponse>();
  ctx.effect(() => {
    const publish = view.subscribe(() => {
      for (const response of eventClients) if (!response.write('data: changed\n\n')) response.end();
    });
    const heartbeat = setInterval(() => {
      for (const response of eventClients) if (!response.write(': heartbeat\n\n')) response.end();
    }, 20000);
    heartbeat.unref();
    return () => { clearInterval(heartbeat); publish(); for (const response of eventClients) response.end(); eventClients.clear(); };
  }, 'Dispatch view subscription');
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/plugins/dsh-agent-dispatch/events', auth: 'required', handler(req, res, peer) {
    if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
    if (peer?.principal?.kind !== 'owner') { res.writeHead(403); res.end(); return; }
    if (eventClients.size >= 16) { res.writeHead(503); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    eventClients.add(res);
    res.once('close', () => eventClients.delete(res));
    res.write('data: changed\n\n');
  } }), 'Dispatch view events');
  ctx.inject(['taskBoard'], child => {
    const board = child.get('taskBoard') as { registerExtension(extension: { id: string; apiVersion: number; start(host: { publish(summary: object): void }): void; stop(): void }): () => void };
    let unsubscribe: (() => void) | undefined;
    return board.registerExtension({ id: name, apiVersion: 1, start(host) {
      const publish = () => {
        const state = view.snapshot();
        const compact = (rows: Record<string, unknown>[]) => rows.slice(0, 25).map(row => ({ id: row.id, title: row.title, device: row.device ?? row.peer, worker: row.worker, state: row.state, callback: row.callback, observationError: row.observationError, updatedAt: row.updatedAt }));
        host.publish({ totalTasks: state.totalTasks, totalReceived: state.totalReceived, tasks: compact(state.tasks), received: compact(state.received) });
      };
      publish();
      unsubscribe = view.subscribe(publish);
    }, stop() { unsubscribe?.(); unsubscribe = undefined; } });
  });
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'dispatch_agent',
    description: '向已配置设备派发独立任务并持久跟踪。devices 列出设备、工作目录与模型路线。start 保存派发回执后立即返回，执行结束时自动向原会话送达结果；status 查询本会话派发记录，cancel 请求取消并等待最终状态。按用户授权选择工作目录及可并行的独立工作，明确验收条件和需交付文件。工具返回的执行完成状态仍需核对产物。任务由独立执行服务承接，看板可展示其状态。',
    parameters: {
      action: { type: 'string', required: true, enum: ['devices', 'start', 'status', 'cancel'], description: '列出可达配置、派发、查询或请求取消' },
      device: { type: 'string', description: 'start：设备 ID，来自 devices' },
      worker: { type: 'string', description: 'start：该设备的模型路线 ID' },
      cwd: { type: 'string', description: 'start：目标设备已有项目的绝对路径' },
      prompt: { type: 'string', description: 'start：完整工作说明、授权范围及验收条件' },
      artifacts: { type: 'array', items: { type: 'string' }, description: 'start：需读取并返回校验信息的交付文件，相对目标工作目录' },
      id: { type: 'string', description: 'status 或 cancel：已返回的任务 ID；status 缺省列最近 30 条' },
      requestId: { type: 'string', description: 'start：可选稳定请求 ID，重试同一派发时复用' },
    },
    output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }] },
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      const input = args as { action: string; device?: string; worker?: string; cwd?: string; prompt?: string; artifacts?: string[]; id?: string; requestId?: string };
      if (input.action === 'devices') return devices();
      const owner = exec.agent?.session.id;
      if (!owner) throw new Error('Dispatch requires an originating session');
      if (input.action === 'status') {
        if (input.id) { const row = coordinator.get(owner, input.id); if (!row) throw new Error('Task not found in this conversation'); return JSON.parse(JSON.stringify(dispatchSummary(row))); }
        return JSON.parse(JSON.stringify(coordinator.list(owner).sort((a, b) => b.createdAt - a.createdAt).slice(0, 30).map(dispatchSummary)));
      }
      if (input.action === 'cancel') {
        if (!input.id) throw new Error('Cancellation requires a task ID');
        return JSON.parse(JSON.stringify(dispatchSummary(coordinator.cancel(owner, input.id))));
      }
      if (input.action !== 'start' || !input.device || !input.worker || !input.cwd || !input.prompt) throw new Error('Dispatch requires device, worker, cwd and prompt');
      const destination = devices().find(device => device.id === input.device);
      if (!destination?.workers.some(worker => worker.id === input.worker)) throw new Error('Worker is not configured on that device');
      const work: WorkRequest = { worker: input.worker, cwd: input.cwd, prompt: input.prompt, artifacts: input.artifacts ?? [] };
      if (input.device === settings.device) await service.validate(work);
      exec.signal.throwIfAborted();
      const row = coordinator.submit(owner, input.requestId || exec.callId, input.device, work);
      return JSON.parse(JSON.stringify(dispatchSummary(row)));
    },
  })), 'Dispatch agent tool');
  service.recover();
  coordinator.recover();
}
