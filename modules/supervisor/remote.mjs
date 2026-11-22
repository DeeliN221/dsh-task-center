import { spawn } from 'node:child_process';
import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { dirname, posix } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { executionEfficiency, normalizeNativeMetrics, selectRequestEvents } from './efficiency.mjs';
import { describeFindings, sanitizeForDispatch } from './token-guard.mjs';

export class RemoteBridgeError extends Error {
  constructor(code, message) { super(message); this.name = 'RemoteBridgeError'; this.code = code; }
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * Layered SSH budgets. The helper owns an inner RPC budget per action, so an
 * outer budget below it silently converts a slow-but-healthy device into a
 * failed call. `session/list` is the expensive one: remote-helper.py allows it
 * 45s, which is why the list budget has 50s as its floor and 60s as its
 * default, independent of the interactive `remoteTimeoutMs` knob.
 */
export const REMOTE_BUDGETS = Object.freeze({
  action: Object.freeze({default: 25000, min: 5000, max: 45000}),
  ping: Object.freeze({default: 7000, min: 6000, max: 8000}),
  list: Object.freeze({default: 60000, min: 50000, max: 180000}),
});

const configuredNumber = value => typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** Resolve the three independent budgets from settings; each is clamped on its own. */
export function resolveRemoteBudgets(settings = {}) {
  const budget = (spec, value) => clamp(configuredNumber(value) ?? spec.default, spec.min, spec.max);
  return Object.freeze({
    actionMs: budget(REMOTE_BUDGETS.action, settings.remoteTimeoutMs),
    pingMs: budget(REMOTE_BUDGETS.ping, settings.remotePingTimeoutMs),
    listMs: budget(REMOTE_BUDGETS.list, settings.remoteListTimeoutMs),
  });
}

// Only used to classify an SSH failure; the text is never returned or persisted.
const SSH_AUTH_FAILURE = /permission denied|authentication failed|no such identity|host key verification failed|too many authentication failures/i;

function execute(binary, args, input, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', size = 0, finished = false, stderrHead = '';
    const finish = (error) => { if (finished) return; finished = true; clearTimeout(timer); error ? reject(error) : resolve(output); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(new RemoteBridgeError('timeout', 'Remote device request timed out')); }, timeoutMs);
    child.stdout.on('data', data => { size += data.length; if (size > 25 * 1024 * 1024) { child.kill('SIGKILL'); finish(new RemoteBridgeError('response_limit', 'Remote response is too large')); } else output += data; });
    // SSH diagnostics can carry credentials, so keep a bounded head only for
    // classifying auth failures and never include it in an error message.
    child.stderr.on('data', data => { if (stderrHead.length < 4096) stderrHead += data.toString('utf8'); });
    child.once('error', () => finish(new RemoteBridgeError('unavailable', 'SSH process could not start')));
    child.once('close', code => {
      if (code === 0) return finish(null);
      const authFailure = code === 255 && SSH_AUTH_FAILURE.test(stderrHead);
      const error = new RemoteBridgeError(authFailure ? 'ssh_auth' : 'unavailable', authFailure ? 'SSH authentication failed' : 'SSH connection failed');
      error.exitCode = code;
      finish(error);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

function validMachine(machine) {
  if (!machine || !/^[a-zA-Z0-9_-]{1,64}$/.test(machine.id || '') || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(machine.sshHost || '')) throw new RemoteBridgeError('configuration', 'Device id and SSH alias must be simple names');
  if (!Number.isInteger(machine.port) || machine.port < 1 || machine.port > 65535 || typeof machine.dshHome !== 'string' || !machine.dshHome.startsWith('/')) throw new RemoteBridgeError('configuration', 'Device port and absolute DSH home are required');
  if (!Array.isArray(machine.workspaceRoots) || !machine.workspaceRoots.length || machine.workspaceRoots.some(root => typeof root !== 'string' || !root.startsWith('/') || posix.normalize(root) === '/')) throw new RemoteBridgeError('configuration', 'A bounded workspace allowlist is required');
  if (!['ssh', 'wsl'].includes(machine.transport || 'ssh')) throw new RemoteBridgeError('configuration', 'Device transport must be ssh or wsl');
  if (machine.transport === 'wsl' && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(machine.wslDistribution || '')) throw new RemoteBridgeError('configuration', 'WSL distribution must be a simple name');
  return Object.freeze({ ...machine });
}

function creationSessionId(device, owner, requestId) {
  const digest = createHash('sha256').update(JSON.stringify([device, owner, requestId])).digest('hex');
  return `session-${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

const textParts = event => (event?.data?.message?.content || event?.data?.content || []).filter(part => part?.type === 'text').map(part => part.text).join('\n');

/** Match completion only after this request's durable user message, never an older turn. */
export function settledRequest(records, requestId, afterSeq = -1) {
  const events = records.map(record => record.event || record).filter(event => typeof event.seq === 'number' && event.seq > afterSeq).sort((a, b) => a.seq - b.seq);
  let start = -1, summary = '';
  for (const event of events) {
    if (event.type === 'user/message' && event.data?.source?.rpcId === requestId) start = event.seq;
    if (start < 0) continue;
    if (event.type === 'assistant/message') { const text = textParts(event); if (text) summary = text; }
    if (event.type === 'turn/end') {
      const reason = event.data?.reason?.kind;
      return { startedSeq: start, endedSeq: event.seq, endedAt: event.time || Date.now(), result: reason === 'completed' ? 'succeeded' : ['cancelled', 'interrupted', 'aborted'].includes(reason) ? 'cancelled' : 'failed', summary: summary.slice(0, 6000), reason };
    }
  }
  return { startedSeq: start < 0 ? null : start };
}

export function createRemoteBridge(settings = {}, dependencies = {}) {
  const machines = (settings.remoteMachines || []).map(validMachine);
  if (new Set(machines.map(machine => machine.id)).size !== machines.length) throw new RemoteBridgeError('configuration', 'Device ids must be unique');
  const runner = dependencies.execute || execute;
  const budgets = resolveRemoteBudgets(settings);
  const timeoutMs = budgets.actionMs;
  const waitMs = Math.min(60000, Math.max(5000, settings.remoteWaitMs || 60000));
  // Last successful enumeration per device: a slow or failed list must mark the
  // snapshot stale instead of erasing the device or claiming it is offline.
  const lastList = new Map();
  const statePath = settings.remoteStatePath;
  let state = { version: 1, tasks: [], creations: [] }, loadPromise, writeChain = Promise.resolve();
  const helper = readFile(new URL('./remote-helper.py', import.meta.url), 'utf8');
  const load = () => loadPromise ??= (async () => {
    if (!statePath) return;
    try {
      const data = JSON.parse(await readFile(statePath, 'utf8'));
      if (data.version !== 1 || !Array.isArray(data.tasks) || data.tasks.some(task => !task?.id || !task.requestId || !Array.isArray(task.executions) || !task.executions.length)) throw new Error('invalid');
      if (data.creations !== undefined && (!Array.isArray(data.creations) || data.creations.some(item => !item?.requestId || !item.sessionId || !item.deviceId || !item.cwd || !item.supervisorSessionId))) throw new Error('invalid');
      state = data;
      state.creations ??= [];
      // A process restart cannot tell whether an in-flight request reached DSH.
      for (const task of state.tasks) if (task.delivery === 'sending') task.delivery = 'unknown';
      for (const item of state.creations) if (item.delivery === 'sending') item.delivery = 'unknown';
    } catch (error) { if (error.code !== 'ENOENT') throw new RemoteBridgeError('state_invalid', 'Remote task state cannot be read'); }
  })();
  const save = async () => {
    if (!statePath) throw new RemoteBridgeError('configuration', 'remoteStatePath is required before sending a prompt');
    const snapshot = JSON.stringify(state, null, 2) + '\n';
    writeChain = writeChain.catch(() => {}).then(async () => { await mkdir(dirname(statePath), { recursive: true, mode: 0o700 }); const temp = `${statePath}.${randomUUID()}.tmp`; await writeFile(temp, snapshot, { mode: 0o600 }); await rename(temp, statePath); });
    return writeChain;
  };
  const machineOf = id => { const machine = machines.find(item => item.id === id); if (!machine) throw new RemoteBridgeError('device_not_allowed', 'Device is not configured'); return machine; };
  async function call(device, action, payload = {}, requestTimeoutMs = timeoutMs) {
    const machine = machineOf(device);
    const encoded = Buffer.from(JSON.stringify({ machine, action, ...payload })).toString('base64');
    const input = `import base64,json\nREQUEST=json.loads(base64.b64decode('${encoded}'))\n` + await helper;
    const command = machine.transport === 'wsl' ? `wsl.exe -d ${machine.wslDistribution} --exec python3 -` : 'python3 -';
    const raw = await runner(settings.sshBinary || 'ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ConnectionAttempts=1', machine.sshHost, command], input, requestTimeoutMs);
    let response; try { response = JSON.parse(raw); } catch { throw new RemoteBridgeError('protocol', 'Remote helper returned an invalid response'); }
    if (!response.ok) throw new RemoteBridgeError(response.error?.code || 'remote_error', response.error?.message || 'Remote call failed');
    return response.value;
  }
  const identityOf = machine => ({id: machine.id, deviceId: machine.id, label: machine.label || machine.id, workspaceRoots: [...machine.workspaceRoots]});
  const isoNow = () => new Date().toISOString();
  /**
   * Liveness probe: SSH + authenticated remote DSH loopback only.
   * Deliberately does not enumerate sessions, so it stays inside the 6-8s budget.
   */
  async function probe(machine) {
    const startedAt = Date.now();
    try {
      const value = await call(machine.id, 'ping', {}, budgets.pingMs);
      return {ok: true, durationMs: Date.now() - startedAt, at: isoNow(),
        ...(Number.isInteger(value?.protocol) ? {protocol: value.protocol} : {}),
        ...(Number.isInteger(value?.latencyMs) ? {helperLatencyMs: value.latencyMs} : {})};
    } catch (error) {
      return {ok: false, durationMs: Date.now() - startedAt, at: isoNow(), error: {code: error.code || 'unavailable', message: error.message}};
    }
  }
  /**
   * `online` comes from `ping` alone. A list failure keeps the device online,
   * reports `sessionsAvailable:false` plus a bounded `listError`, and retains
   * the last successful enumeration as explicitly stale data.
   */
  async function listDevice(machine) {
    const identity = identityOf(machine);
    const observedAt = isoNow();
    const ping = await probe(machine);
    const cached = lastList.get(machine.id) || null;
    if (!ping.ok) {
      const authFailed = ping.error.code === 'authentication' || ping.error.code === 'ssh_auth';
      return {...identity, online: false, status: authFailed ? 'auth-failed' : 'offline', authFailed,
        sessionsAvailable: false, sessionCount: cached?.sessionCount ?? 0,
        lastSuccessfulListAt: cached?.lastSuccessfulListAt ?? null, sessions: [], observedAt, ping, error: ping.error};
    }
    try {
      const value = await call(machine.id, 'list', {}, budgets.listMs);
      const sessions = Array.isArray(value?.sessions) ? value.sessions : [];
      const listedAt = typeof value?.observedAt === 'string' ? value.observedAt : isoNow();
      lastList.set(machine.id, {sessions, sessionCount: sessions.length, lastSuccessfulListAt: listedAt});
      return {...identity, online: true, status: 'online', authFailed: false, sessionsAvailable: true,
        sessionCount: sessions.length, lastSuccessfulListAt: listedAt, listError: null, sessionsStale: false,
        sessions, observedAt: listedAt, ping};
    } catch (error) {
      const listError = {code: error.code || 'unavailable', message: error.message, at: isoNow()};
      return {...identity, online: true, status: 'online', authFailed: false, sessionsAvailable: false,
        sessionCount: cached?.sessionCount ?? 0, lastSuccessfulListAt: cached?.lastSuccessfulListAt ?? null,
        listError, sessionsStale: Boolean(cached), sessions: cached?.sessions ?? [], observedAt, ping};
    }
  }
  async function list() { return Promise.all(machines.map(machine => listDevice(machine))); }
  async function history(device, sessionId, options = {}) { return call(device, 'history', { sessionId, ...options }); }
  async function refreshTask(task) {
    if (task.executions[0].endedAt) return;
    try {
      if (task.waitUnsupported !== true) {
        try {
          const cursor = Number.isInteger(task.waitCursor) ? task.waitCursor : task.baselineSeq;
          const waited = await call(task.deviceId, 'wait', {
            sessionId: task.sessionId,
            ...(Number.isInteger(cursor) && cursor >= 0 ? { afterSeq: cursor } : {}),
            maxMessages: 200,
            timeoutMs: waitMs,
          }, waitMs + 10000);
          task.lastObservedAt = Date.now();
          task.lastWaitReason = waited?.reason || 'unknown';
          if (Number.isInteger(waited?.cursor)) task.waitCursor = waited.cursor;
          delete task.observationError;
          if (waited?.running === true) {
            task.status = waited?.reason === 'input-required' ? 'blocked' : 'running';
            task.updatedAt = task.lastObservedAt;
            return;
          }
        } catch (error) {
          if (error.code === 'http_error' || error.code === 'method_unavailable') {
            task.waitUnsupported = true;
          } else {
            throw error;
          }
        }
      }
      let page = await history(task.deviceId, task.sessionId, { maxMessages: 200 });
      let records = [...page.records];
      // Bounded backwards paging is necessary for long turns with many tool events.
      for (let i = 0; i < 5 && page.hasMore && !records.some(record => record.event?.type === 'user/message' && record.event.data?.source?.rpcId === task.requestId); i++) {
        const beforeSeq = Math.min(...page.records.map(record => record.event?.seq).filter(Number.isFinite));
        if (!Number.isFinite(beforeSeq) || beforeSeq <= task.baselineSeq) break;
        page = await history(task.deviceId, task.sessionId, { maxMessages: 200, beforeSeq }); records.unshift(...page.records);
      }
      const outcome = settledRequest(records, task.requestId, task.baselineSeq);
       const targetEvents = selectRequestEvents(records, task.requestId, task.baselineSeq);
       task.efficiency = executionEfficiency(targetEvents, {projection: task.nativeProjection,
         observedAt: task.nativeProjectionObservedAt, now: Date.now()});
      task.lastObservedAt = Date.now(); delete task.observationError;
      const previousStatus = task.status;
      if (outcome.startedSeq !== null) task.delivery = 'accepted';
      if (outcome.endedAt) { Object.assign(task.executions[0], { endedAt: outcome.endedAt, result: outcome.result, summary: { text: outcome.summary }, reason: outcome.reason }); task.status = outcome.result === 'succeeded' ? 'done' : outcome.result === 'cancelled' ? 'cancelled' : 'failed'; }
      else task.status = outcome.startedSeq !== null ? 'running' : task.delivery === 'unknown' ? 'blocked' : 'queued';
      if (previousStatus !== task.status) task.updatedAt = Date.now();
    } catch (error) { task.observationError = { code: error.code || 'unavailable', message: error.message }; }
  }
  return {
    list,
    ping: device => call(device, 'ping', {}, budgets.pingMs),
    status: (device, sessionId) => call(device, 'status', { sessionId }),
    history,
    async create(device, cwd, options = {}) {
      const machine = machineOf(device); if (machine.readOnly) throw new RemoteBridgeError('read_only', 'This device permits observation only');
      if (typeof cwd !== 'string' || !cwd.startsWith('/') || cwd.includes('\0') || !machine.workspaceRoots.some(root => posix.normalize(cwd) === posix.normalize(root) || posix.normalize(cwd).startsWith(posix.normalize(root).replace(/\/$/, '') + '/'))) throw new RemoteBridgeError('workspace_not_allowed', 'New sessions require an allowlisted absolute workspace');
      if (!options.supervisorSessionId) throw new RemoteBridgeError('supervisor_required', 'A supervisor session is required');
      const requestId = options.requestId || `supervisor-create-${randomUUID()}`;
      if (typeof requestId !== 'string' || !requestId || requestId.length > 200) throw new RemoteBridgeError('invalid_request_id', 'Create request id must contain 1 to 200 characters');
      await load();
      const prior = state.creations.find(item => item.requestId === requestId);
      if (prior && (prior.deviceId !== device || prior.cwd !== cwd || prior.supervisorSessionId !== options.supervisorSessionId)) throw new RemoteBridgeError('request_conflict', 'Request id belongs to another session creation');
      const resultOf = item => ({ accepted: item.delivery === 'accepted', requestId, deviceId: device, sessionId: item.sessionId, cwd: item.cwd, delivery: item.delivery });
      if (prior) {
        if (prior.delivery === 'unknown') {
          // A read can reconcile an ambiguous create, but never creates a replacement.
          try {
            const found = await call(device, 'status', { sessionId: prior.sessionId, expectedCwd: prior.cwd });
            if (found.session?.sessionId === prior.sessionId) { prior.delivery = 'accepted'; prior.resolvedCwd = found.session.cwd; prior.updatedAt = Date.now(); await save(); }
          } catch (error) { prior.observationError = { code: error.code || 'unavailable', message: error.message }; await save(); }
        }
        return { ...resultOf(prior), duplicate: true };
      }
      const createdAt = Date.now();
      const item = { requestId, deviceId: device, cwd, supervisorSessionId: options.supervisorSessionId, sessionId: creationSessionId(device, options.supervisorSessionId, requestId), delivery: 'sending', createdAt, updatedAt: createdAt };
      state.creations.push(item); await save();
      try {
        const result = await call(device, 'create', { sessionId: item.sessionId, cwd });
        if (result.sessionId !== item.sessionId) throw new RemoteBridgeError('session_identity', 'Remote DSH returned a different session identity; reconcile before continuing');
        item.delivery = 'accepted'; item.resolvedCwd = result.cwd; item.updatedAt = Date.now(); await save();
        return { ...resultOf(item), cwd: result.cwd };
      } catch (error) { item.delivery = 'unknown'; item.updatedAt = Date.now(); item.observationError = { code: error.code || 'unavailable', message: error.message }; await save(); throw error; }
    },
    async prompt(device, sessionId, text, options = {}) {
      const machine = machineOf(device); if (machine.readOnly) throw new RemoteBridgeError('read_only', 'This device permits observation only');
      if (typeof text !== 'string' || !text.trim() || text.length > 20000) throw new RemoteBridgeError('invalid_prompt', 'Prompt must contain 1 to 20000 characters');
      // Credentials already loaded in this process are masked before the text is
      // persisted or sent; an unresolved placeholder is refused instead.
      const guarded = sanitizeForDispatch(text.trim());
      if (guarded.blocked) throw new RemoteBridgeError('placeholder_in_prompt', `Prompt contains an unresolved template placeholder (${describeFindings(guarded.findings)}); substitute the real content first`);
      const safeText = guarded.redacted;
      if (!safeText) throw new RemoteBridgeError('invalid_prompt', 'Prompt must contain 1 to 20000 characters');
      if (!options.supervisorSessionId) throw new RemoteBridgeError('supervisor_required', 'A supervisor session is required for automatic completion feedback');
      await load();
      const requestId = options.requestId || `supervisor-${randomUUID()}`;
      if (typeof requestId !== 'string' || !requestId || requestId.length > 200) throw new RemoteBridgeError('invalid_request_id', 'Prompt request id must contain 1 to 200 characters');
      if (!['queue', 'steer'].includes(options.mode || 'queue')) throw new RemoteBridgeError('invalid_mode', 'Prompt mode must be queue or steer');
      const priorResult = () => {
        const prior = state.tasks.find(task => task.requestId === requestId);
        if (!prior) return null;
        if (prior.deviceId !== device || prior.sessionId !== sessionId || prior.prompt !== safeText || prior.supervisorSessionId !== options.supervisorSessionId) throw new RemoteBridgeError('request_conflict', 'Request id belongs to another instruction');
        return { accepted: prior.delivery === 'accepted', requestId, taskId: prior.id, duplicate: true, delivery: prior.delivery };
      };
      const prior = priorResult(); if (prior) return prior;
      const before = await call(device, 'status', { sessionId });
      const concurrent = priorResult(); if (concurrent) return concurrent;
      const createdAt = Date.now();
      const native = normalizeNativeMetrics(before.session?.projections, new Date(createdAt).toISOString(), createdAt);
       const task = { id: `remote:${device}:${requestId}`,  title: safeText.split('\n')[0].slice(0, 90), prompt: safeText, ...(guarded.findings.length ? {redactions: guarded.findings} : {}), status: 'queued', deviceId: device, sessionId, supervisorSessionId: options.supervisorSessionId, requestId, createdAt, updatedAt: createdAt, baselineSeq: before.session?.projections?.asOfSeq ?? -1, nativeProjection: {values: native.metrics}, nativeProjectionObservedAt: native.observedAt, delivery: 'sending', executions: [{ id: requestId, requestId, sessionId, initiatedBy: options.supervisorSessionId, startedAt: createdAt }] };
      state.tasks.push(task); await save();
      try { const result = await call(device, 'prompt', { sessionId, text: safeText, requestId, mode: options.mode || 'queue' }); task.delivery = 'accepted'; await save(); return { ...result, taskId: task.id, deviceId: device, sessionId, ...(guarded.findings.length ? {redactions: guarded.findings} : {}) }; }
      catch (error) { task.delivery = 'unknown'; task.status = 'blocked'; task.updatedAt = Date.now(); task.observationError = { code: error.code || 'unavailable', message: error.message }; await save(); throw error; }
    },
    wait: (device, sessionId, options = {}) => call(device, 'wait', {
      sessionId, afterSeq: options.afterSeq, maxMessages: options.maxMessages,
      timeoutMs: Math.min(60000, Math.max(1000, options.timeoutMs || waitMs)),
    }, Math.max(timeoutMs, Math.min(70000, (options.timeoutMs || waitMs) + 10000))),
    async cancel(device, sessionId) { machineOf(device); return call(device, 'cancel', { sessionId }); },
    async tasks() { await load(); const active = state.tasks.filter(task => !task.executions[0].endedAt); await Promise.all(active.map(refreshTask)); if (active.length) await save(); return structuredClone(state.tasks); },
  };
}
