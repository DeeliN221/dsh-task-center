import { openReviews } from './reviews.mjs';
import { authorizeRequest } from '../cron/auth.mjs';
import { managedPushReceipt } from './managed-push.mjs';
import { createLocalSessionSampler, createPanelHandler, panelSessions } from './panel-state.mjs';
import { createCoordination } from './coordination.mjs';
import { createCoordinationHost, projectDevices, summarizeCoordination } from './coordination-host.mjs';
import Schema from '@deepseek-ai/schemastery';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createNotificationOutbox } from './notifications.mjs';
import { createFollowUpQueue, followUpRequestId, MAX_FOLLOWUP_TEXT, followUpResult } from './followups.mjs';
import { createSessionAdmission, restorationAuthorization } from './session-admission.mjs';
import { renderTaskView } from './task-observation.mjs';
/**
 * Local roots that can verify artifact bytes when the station configures none.
 *
 * The NAS layout keeps the workspace beside DSH_HOME (`/data/workspace` for
 * `/data/dsh`); other stations keep it inside the home or run straight from the
 * session workspace. Only existing directories are returned: a missing root can
 * never hold an artifact, and passing one to the coordination port made the
 * whole feature unavailable on every station that is not the NAS.
 * @param env - environment used to resolve DSH_HOME (test seam).
 * @returns existing root directories, most specific first.
 */
export function defaultArtifactRoots(env = process.env) {
    const configured = typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : '';
    const home = configured || join(homedir(), '.dsh');
    const candidates = [join(dirname(home), 'workspace'), join(home, 'workspace'), process.cwd()];
    return [...new Set(candidates)].filter(root => {
        try {
            return existsSync(root);
        }
        catch {
            return false;
        }
    });
}
export const inject = ['taskBoard', 'typertGateway', 'systemPrompt', 'webServer', 'workspaceRegistry', 'sessions', 'sessionQuery', 'agents'];
export const Config = Schema.object({
    statePath: Schema.string().description('Private persistent notification receipts.'),
    settingsFile: Schema.string().description('Private JSON file containing notification and device settings.'),
    deviceName: Schema.string().default('home'),
    pollMs: Schema.number().default(3000),
    localListMs: Schema.number().default(15000),
    localListTimeoutMs: Schema.number().default(12000),
    remoteWaitMs: Schema.number().default(60000),
    remoteIdleMs: Schema.number().default(60000),
    remoteProbeBackoffMs: Schema.array(Schema.number()).description('Probe cooldown ladder in milliseconds after consecutive failures (default 30s, 60s, 120s, 300s, 600s).'),
});
const ROOT = '/plugins/dsh-supervisor';
const COORDINATION_ACTIONS = ['register', 'snapshot', 'recommend', 'bind', 'checkpoint', 'reconcile', 'reviewArtifacts', 'accept', 'batch', 'reserveWrites', 'releaseWrites', 'supervise', 'resume'];
const ID = 'dsh-supervisor';
const sessionIdOf = (exec) => exec?.agent?.session?.id ?? exec?.agent?.session?.header?.id;
const last = (array) => array?.at(-1);
const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }];
const textParam = (description) => ({ type: 'string', required: true, description });
const safeError = (error) => String(error?.message ?? error).replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').slice(0, 500);
/** Read the optional settings file: an absent one is a fresh install, not a boot failure. */
async function readSettings(file) {
    if (!file)
        return {};
    try {
        return JSON.parse(await readFile(file, 'utf8'));
    }
    catch (error) {
        // The board host now lives in this same apply, so a missing settings file
        // must not take the whole plugin down; a malformed one still fails loudly.
        if (error?.code === 'ENOENT')
            return {};
        throw error;
    }
}
export async function apply(ctx, config = {}) {
    const dshRoot = process.env.DSH_HOME || join(homedir(), '.dsh');
    const settings = { ...await readSettings(config.settingsFile), ...config.settingsOverrides };
    if (config.remoteWaitMs !== undefined)
        settings.remoteWaitMs = config.remoteWaitMs;
    if (Array.isArray(config.remoteProbeBackoffMs) && config.remoteProbeBackoffMs.length)
        settings.remoteProbeBackoffMs = config.remoteProbeBackoffMs;
    const statePath = config.statePath || join(dshRoot, 'supervisor', 'notifications.json');
    const disposers = [];
    const controller = new AbortController();
    const peer = { id: `${ID}:${randomUUID()}`, ctx, principal: { kind: 'owner' }, signal: controller.signal,
        interactions: 'none', dispose: async () => controller.abort() };
    let disposed = false;
    let face;
    let outbox;
    let remote;
    let followups;
    let reviews;
    let localSampler;
    let admission;
    let coordination;
    ctx.effect(() => async () => { disposed = true; controller.abort(); localSampler?.close(); await reviews?.close(); admission?.close(); await followups?.close(); await coordination?.close(); for (const dispose of disposers.reverse())
        await dispose?.(); await outbox?.close(); }, ID);
    let pollError = '', remoteState = [], remoteTasks = [], refreshedAt = null;
    let lastRemoteListAt = 0;
    let refreshPromise, remoteRefreshPromise;
    const gateway = ctx.typertGateway;
    const invoke = (method, request, signal) => gateway.invoke({ namespace: 'session', method,
        args: method === 'list' ? { _request: request } : { request }, peer, ...(signal ? { signal } : {}) });
    const localListMs = Math.min(300000, Math.max(1000, Number(config.localListMs) || 15000));
    const localListTimeoutMs = Math.min(30000, Math.max(1000, Number(config.localListTimeoutMs) || 12000));
    localSampler = createLocalSessionSampler({ load: signal => invoke('list', {}, signal),
        intervalMs: localListMs, timeoutMs: localListTimeoutMs, formatError: safeError });
    admission = createSessionAdmission({ ctx, invoke, peer });
    const deliverChat = admission.deliverChat;
    const deliverPush = settings.managedNotificationRoutesFile || (settings.ntfy?.url && settings.ntfy?.topic) ? async (row, { signal }) => {
        const managed = await managedPushReceipt(row, settings.managedNotificationRoutesFile);
        if (managed)
            return managed;
        if (!settings.ntfy?.url || !settings.ntfy?.topic)
            return { accepted: true, skipped: true, reason: 'push-disabled' };
        const endpoint = new URL(settings.ntfy.url);
        if (endpoint.protocol !== 'https:' && endpoint.protocol !== 'http:')
            throw new Error('Unsupported notification URL');
        const token = settings.ntfy.tokenFile ? (await readFile(settings.ntfy.tokenFile, 'utf8')).trim() : '';
        const resultLabel = { succeeded: '执行结束·待验收', failed: '失败', cancelled: '已取消' }[row.result];
        const response = await fetch(endpoint, { method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
            headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
            body: JSON.stringify({ topic: settings.ntfy.topic, title: `${config.deviceName || 'home'} · ${row.title} · ${resultLabel}`,
                message: `${row.error || row.summary || '执行已结束，请在主管会话查看结果。'}\n任务 ${row.taskId}\n执行结束不代表产物验收；取消记录不证明后台已终止。\n可在主管会话追加要求。`,
                priority: row.result === 'failed' ? 4 : 3, tags: [row.result === 'succeeded' ? 'white_check_mark' : 'warning'] }) });
        if (!response.ok)
            throw new Error(`Notification server returned HTTP ${response.status}`);
        const receipt = (await response.json());
        return { accepted: true, receipt: receipt.id };
    } : undefined;
    if (settings.remoteMachines?.length) {
        const module = await import('./remote.mjs');
        remote = module.createRemoteBridge(settings);
    }
    const deviceName = config.deviceName || 'home';
    const coordinationSettings = settings.coordination && typeof settings.coordination === 'object' ? settings.coordination : {};
    const coordinationMeta = { statePath: coordinationSettings.statePath || join(dirname(statePath), 'coordination.json') };
    const coordinationHost = createCoordinationHost({ ctx, invoke, deviceName, remote });
    // Portable local sample: coordination must not depend on one refresh shape.
    const localSample = () => {
        try {
            const sample = localSampler?.snapshot?.();
            if (sample)
                return { items: Array.isArray(sample.items) ? sample.items : [], observedAt: sample.observation?.observedAt ?? null };
        }
        catch { /* An unreadable sample stays empty; it never blocks coordination. */ }
        return { items: [], observedAt: null };
    };
    let coordinationState = summarizeCoordination(null, { ...coordinationMeta, enabled: false, error: '协调未启用' });
    if (coordinationSettings.enabled !== false) {
        try {
            coordination = await createCoordination({ statePath: coordinationMeta.statePath,
                // Only host-configurable local roots can verify bytes; remote devices need an on-device check.
                artifactRoots: Array.isArray(coordinationSettings.artifactRoots) && coordinationSettings.artifactRoots.length
                    ? coordinationSettings.artifactRoots : defaultArtifactRoots(),
                remote: coordinationHost.adapter,
                // Samples come from this host's own observations, never from a tool caller.
                deviceProvider: () => projectDevices({ localDevice: deviceName, localOnline: !!refreshedAt && !pollError,
                    localObservedAt: refreshedAt ? Date.parse(refreshedAt) : null, localSessions: localSample().items,
                    remoteState: remoteState, capabilities: coordinationSettings.deviceCapabilities }),
                artifactVerifier: args => coordinationHost.artifactVerifier(args),
                fenceExecution: args => coordinationHost.fenceExecution(args) });
            coordinationState = summarizeCoordination(await coordination.snapshot(), coordinationMeta);
        }
        catch (error) {
            coordination = null;
            coordinationState = summarizeCoordination(null, { ...coordinationMeta, error: safeError(error) });
        }
    }
    function taskView(task) {
        // Coordination's public summary intentionally omits raw checkpoints; the
        // efficiency adapter therefore keeps checkpoint unknown until an explicit
        // read mapping is available from the coordinator.
        return renderTaskView(task, null, config.deviceName || 'home');
    }
    /**
     * Panel-facing device projection. The probe verdict (`online`, `ping`) is kept
     * separate from the enumeration verdict (`sessionsAvailable`, `listError`) and
     * from the last good snapshot, so an aggregation layer can render
     * "在线（列表超时）" instead of collapsing the device to offline.
     */
    function deviceView(device) {
        const row = device && typeof device === 'object' ? device : undefined;
        if (!row)
            return device;
        const sessions = Array.isArray(row.sessions) ? row.sessions : [];
        const online = row.online === true;
        const observedListError = row.listError && typeof row.listError === 'object' ? row.listError : undefined;
        const listError = observedListError
            ? { code: String(observedListError.code || 'unavailable'), message: safeError(row.listError), at: observedListError.at || null }
            : null;
        return { ...row,
            id: row.id || row.deviceId || row.device,
            online,
            status: row.status || (online ? 'online' : 'offline'),
            sessionsAvailable: online && row.sessionsAvailable !== false,
            sessionCount: Number.isInteger(row.sessionCount) ? row.sessionCount : sessions.length,
            lastSuccessfulListAt: row.lastSuccessfulListAt ?? null,
            listError,
            listState: !online ? (row.status === 'auth-failed' ? 'auth-failed' : 'offline') : listError ? 'list-unavailable' : 'ok' };
    }
    function followUpFailures() {
        // Full rows on purpose: a failure envelope carries the whole instruction as
        // its summary text, and delivery receipts are not a UI poll.
        return (followups?.snapshot({ full: true }).records || []).filter(row => ['failed', 'not_delivered'].includes(row.status) && !row.executionId).map(row => ({
            id: `followup:${row.id}`, title: '追加要求未启动', status: 'failed', executions: [{ id: row.id,
                    initiatedBy: row.initiatedBy, startedAt: row.createdAt, endedAt: row.failedAt,
                    result: 'failed', deliveryStatus: 'not_delivered', error: row.lastError || row.reason, summary: { text: row.text } }],
        }));
    }
    async function refreshRemote() {
        if (!remote || disposed)
            return;
        if (remoteRefreshPromise)
            return remoteRefreshPromise;
        remoteRefreshPromise = (async () => {
            const listDue = lastRemoteListAt === 0 || Date.now() - lastRemoteListAt >= Math.max(10000, config.remoteIdleMs);
            const results = await Promise.allSettled([
                listDue ? remote.list() : Promise.resolve(remoteState),
                remote.tasks(),
            ]);
            if (disposed)
                return;
            if (listDue)
                lastRemoteListAt = Date.now();
            if (results[0].status === 'fulfilled') {
                remoteState = results[0].value;
            }
            else {
                remoteState = [{ device: 'remote', online: false, error: safeError(results[0].reason), sessions: [] }];
            }
            if (results[1].status === 'fulfilled')
                remoteTasks = results[1].value;
            else
                remoteState.push({ device: 'remote-tasks', online: false, error: safeError(results[1].reason), sessions: [] });
        })().finally(() => { remoteRefreshPromise = undefined; });
        return remoteRefreshPromise;
    }
    reviews = await openReviews(join(dirname(statePath), 'reviews.json'), {
        tasks: { get: id => face?.tasks.get(id) }, apply: ctx.taskBoard.apply?.bind(ctx.taskBoard),
    }, () => followups);
    async function refresh() {
        if (disposed)
            return;
        if (refreshPromise)
            return refreshPromise;
        refreshPromise = (async () => {
            try {
                // An offline remote device must not delay local completion delivery.
                void refreshRemote();
                await followups?.tick();
                await outbox?.tick();
                await reviews.tick();
                if (coordination) {
                    try {
                        coordinationState = summarizeCoordination(await coordination.snapshot(), coordinationMeta);
                    }
                    catch (error) {
                        coordinationState = summarizeCoordination(null, { ...coordinationMeta, error: safeError(error) });
                    }
                }
                refreshedAt = new Date().toISOString();
                pollError = '';
                face?.publish({ automaticNotifications: true, pushEnabled: !!deliverPush, counts: outbox?.counts() ?? {} });
            }
            catch (error) {
                pollError = safeError(error);
            }
        })().finally(() => { refreshPromise = undefined; });
        return refreshPromise;
    }
    /**
     * The supervisor's own state document.
     *
     * `records: 'summary'` is the panel and status-probe shape: delivery state and
     * counts, without the composed message each receipt carries. The full rows are
     * one id away through `panelHandler`'s detail read, which is the only surface
     * that renders them, so a poll never clones the whole outbox.
     * @param options - `records` picks the receipts' shape.
     */
    function status({ records = 'full' } = {}) {
        const local = localSampler.snapshot();
        const full = records !== 'summary';
        return { device: config.deviceName || 'home', automaticNotifications: !!outbox, pushEnabled: !!deliverPush,
            refreshedAt, error: pollError || (local.observation.error ? `本机会话状态不可用：${local.observation.error}` : ''), tasks: [...ctx.taskBoard.snapshot().tasks, ...remoteTasks].map(taskView),
            sessions: panelSessions(local.items).map(s => ({ sessionId: s.sessionId, title: s.title || s.projections?.values?.title, running: s.running, updatedAt: s.updatedAt,
                status: s.status, cwd: s.cwd })), devices: remoteState.map(deviceView), notifications: outbox?.snapshot({ full }), followups: followups?.snapshot({ full }),
            localSessionsObservation: local.observation, coordination: coordinationState };
    }
    /** The state a panel poll reads: summaries, never a receipt clone. */
    const summaryStatus = () => status({ records: 'summary' });
    /** One complete record, for the detail read that shows it. */
    const detailRecord = (section, id) => section === 'followups' ? followups?.record(id) : section === 'notifications' ? outbox?.record(id) : undefined;
    const toolHandlers = new Map();
    function registerTool(name, description, parameters, execute) {
        toolHandlers.set(name, execute);
        return face.registerTool(defineTool({ name, description, parameters, output: { schema: { type: 'json' }, render },
            async execute(args, exec) { try {
                return JSON.parse(JSON.stringify(await execute(args, exec)));
            }
            catch (error) {
                return { ok: false, error: safeError(error) };
            } } }));
    }
    const extension = { id: ID, apiVersion: 1,
        start(host) {
            face = host;
            disposers.push(registerTool('supervisor_review', '仅当前看板执行可登记收件箱事项，或逐项目提交目标设备现场检查。等待用户决定时登记后结束本轮。', {
                taskId: textParam('当前任务 ID'), kind: { type: 'string', required: true, enum: ['decide', 'waiting', 'review', 'check'], description: '待决定、等外部结果、待复查、交付检查' },
                text: textParam('问题或事项。检查时填可复核的现场证据，含运行版本来源，每次检查带时间'), options: { type: 'string', description: '待决定的选项，每行一个' },
                project: { type: 'string', description: '检查的项目' }, device: { type: 'string', description: '目标设备' }, target: { type: 'string', description: '目标版本' }, actual: { type: 'string', description: '实际运行版本，读不到就省略，禁止用安装版本推断' },
                passed: { type: 'boolean', description: '检查本身是否通过' }, error: { type: 'string', description: '失败时填写稳定的错误摘要，不含时间' }
            }, (args, exec) => reviews.report(args, sessionIdOf(exec))));
            disposers.push(registerTool('supervisor_status', '查看本机任务、已配置设备的会话状态和自动通知送达情况。未知或离线状态必须如实报告。', {}, async () => { await Promise.all([refresh(), localSampler.sample()]); return status(); }));
            disposers.push(registerTool('supervisor_follow_up', '向看板任务的原执行会话追加要求。运行中保存要求，当前执行结束后自动在原会话继续；每次追加均登记独立执行并自动回报，保留历史和权限。', { taskId: textParam('看板任务ID'), text: textParam(`用户授权追加的要求，最多${MAX_FOLLOWUP_TEXT}字`),
                restoreSessionId: { type: 'string', description: '仅用户明确要求继续并恢复原任务时指定原会话ID；不得填写祖先ID。' },
                explicitUserContinuation: { type: 'boolean', description: '用户本次明确要求继续并恢复原任务时才为true；自动回报、定时和迟到消息不得使用。' } }, async ({ taskId, text, restoreSessionId, explicitUserContinuation }, exec) => {
                if (!text?.trim() || text.length > MAX_FOLLOWUP_TEXT)
                    throw new Error(`追加要求应为1至${MAX_FOLLOWUP_TEXT}字`);
                const task = face.tasks.get(taskId);
                if (!task)
                    throw new Error('任务不存在');
                const execution = task.status === 'running' ? last(task.executions) : [...(task.executions || [])].reverse().find(e => e.endedAt !== undefined && e.sessionId);
                if (task.status !== 'running' && !execution?.sessionId)
                    throw new Error('此任务尚无可继续的执行会话');
                if (!face.tasks.rework)
                    throw new Error('此看板版本未提供原会话返工');
                const authorization = restoreSessionId === undefined ? undefined : restorationAuthorization(exec, explicitUserContinuation === true);
                const row = await followups.enqueue({ id: followUpRequestId(sessionIdOf(exec), exec?.callId), taskId: taskId, text: text, initiatedBy: sessionIdOf(exec), restoreSessionId, authorization,
                    source: explicitUserContinuation === true ? 'explicit-user-continuation' : 'follow-up' });
                await followups.tick();
                const current = followups.snapshot().records.find(r => r.id === row.id);
                return followUpResult(current);
            }));
            disposers.push(registerTool('supervisor_notification_retry', '对通知面板明确显示失败的投递重新尝试；不会重发已成功通知。', { id: textParam('通知ID'), channel: { type: 'string', enum: ['chat', 'push'], required: true } }, async ({ id, channel }) => {
                await outbox.retry(id, channel);
                await refresh();
                return { ok: true };
            }));
            disposers.push(registerTool('supervisor_coordination', '持久协调登记任务、依赖、优先级与写范围，查询ready与设备建议，关联已有执行、记录检查点、只读对账并验收实际文件；supervise 按写范围冲突、停滞或方向偏离暂停任务并记录检查点、回滚位置与需改正项，交回原主管会话；resume 由原主管恢复被暂停任务。不派发、取消或重试执行，也不自动释放写占用；执行结束只到待验收。变更仅限登记任务的原主管会话。', { action: { type: 'string', enum: COORDINATION_ACTIONS, required: true }, taskId: { type: 'string' },
                input: { type: 'string', description: 'JSON：register={id,title,dependencies,priority,capabilities,allowedDevices,authorizedModels,writeScopes:[{resource,path}],artifacts:[{path,sha256或criterion}]}；bind={device,sessionId,requestId,executionId}，本机看板执行要求requestId与executionId同为该执行ID；checkpoint={cursor,summary,artifacts}；reviewArtifacts={artifacts:[{path,sha256}],evidence}；supervise={stallMs?,drift?:[{taskId,detail}]}；batch=[操作]。' } }, async ({ action, taskId, input }, exec) => {
                if (!coordination)
                    throw new Error(`协调不可用：${coordinationState?.error || 'unknown'}`);
                const owner = sessionIdOf(exec);
                if (!owner)
                    throw new Error('必须提供主管会话身份');
                if (!COORDINATION_ACTIONS.includes(action))
                    throw new Error('未知协调动作');
                const parse = () => {
                    if (input === undefined || input === '')
                        return {};
                    try {
                        return JSON.parse(input);
                    }
                    catch {
                        throw new Error('input应为JSON');
                    }
                };
                let result;
                if (action === 'snapshot')
                    result = await coordination.snapshot();
                else if (action === 'register') {
                    const spec = parse();
                    if (!spec || typeof spec !== 'object' || Array.isArray(spec))
                        throw new Error('register需要JSON对象');
                    result = await coordination.register({ ...spec, ownerSessionId: owner });
                }
                else if (action === 'supervise') {
                    result = await coordination.supervise(parse());
                }
                else if (action === 'batch') {
                    const operations = parse();
                    if (!Array.isArray(operations) || !operations.length || operations.length > 64)
                        throw new Error('批量需要1至64个显式操作');
                    const known = new Map((await coordination.snapshot()).tasks.map(task => [task.id, task]));
                    const prepared = operations.map((raw) => {
                        const operation = raw;
                        if (operation?.action === 'register') {
                            const spec = { ...operation.spec, ownerSessionId: owner };
                            if (known.has(spec.id) && known.get(spec.id)?.ownerSessionId !== owner)
                                throw new Error('只有登记该任务的主管会话可以改动它');
                            known.set(spec.id, spec);
                            return { ...operation, spec };
                        }
                        if (!(typeof operation?.action === 'string' && ['bind', 'reserveWrites', 'checkpoint'].includes(operation.action)) || known.get(operation.id)?.ownerSessionId !== owner)
                            throw new Error('批量中的每个操作都要求已登记且属于本会话的任务');
                        return operation;
                    });
                    for (const operation of prepared)
                        if (operation.action === 'bind')
                            await coordinationHost.verifyBinding(operation.execution);
                    result = await coordination.batch(prepared);
                }
                else {
                    const task = (await coordination.snapshot()).tasks.find(row => row.id === taskId);
                    if (!task)
                        throw new Error('未知协调任务ID');
                    if (action !== 'recommend' && task.ownerSessionId !== owner)
                        throw new Error('只有登记该任务的主管会话可以改动它');
                    const payload = typeof action === 'string' && ['bind', 'checkpoint', 'reviewArtifacts'].includes(action) ? parse() : undefined;
                    if (action === 'reviewArtifacts')
                        payload.reviewerSessionId = owner;
                    if (action === 'bind') {
                        await coordinationHost.verifyBinding(payload);
                        result = await coordination.bind(taskId, payload);
                    }
                    else {
                        // The action name was validated against COORDINATION_ACTIONS above.
                        const dispatch = coordination;
                        result = payload === undefined ? await dispatch[action](taskId) : await dispatch[action](taskId, payload);
                    }
                }
                if (action === 'supervise' && result && Array.isArray(result.conclusions)) {
                    const conclusions = result.conclusions;
                    const deliveries = [];
                    for (const row of conclusions) {
                        if (!row.to) {
                            deliveries.push({ taskId: row.taskId, to: null, status: 'unassigned' });
                            continue;
                        }
                        if (row.to === owner) {
                            deliveries.push({ taskId: row.taskId, to: row.to, status: 'caller_handles' });
                            continue;
                        }
                        try {
                            const receipt = await deliverChat({ id: `supervision-${row.taskId}-${row.at}`, supervisorSessionId: row.to, message: row.correction });
                            deliveries.push({ taskId: row.taskId, to: row.to, status: 'queued', receipt: receipt.receipt });
                        }
                        catch (error) {
                            deliveries.push({ taskId: row.taskId, to: row.to, status: 'not_delivered', reason: safeError(error) });
                        }
                    }
                    result = { ...result, deliveries };
                }
                coordinationState = summarizeCoordination(await coordination.snapshot(), coordinationMeta);
                return result;
            }));
            if (remote) {
                disposers.push(registerTool('supervisor_remote', '操作已配置个人设备上的DSH会话。先list确定设备、允许工作目录和会话ID；create在允许目录新建会话后，再用prompt派发。history只读，prompt向原会话排队，cancel中止当前轮。不可凭空猜测会话。发送超时后先查历史确认，不能盲目再次发送相同要求。', { action: { type: 'string', enum: ['list', 'create', 'history', 'prompt', 'cancel'], required: true }, device: { type: 'string' },
                    sessionId: { type: 'string' }, cwd: { type: 'string' }, text: { type: 'string' } }, async (args, exec) => {
                    if (args.action === 'list')
                        return remote.list();
                    if (!args.device)
                        throw new Error('必须明确设备ID');
                    if (args.action === 'create')
                        return remote.create(args.device, args.cwd, {
                            supervisorSessionId: sessionIdOf(exec), requestId: followUpRequestId(sessionIdOf(exec), exec?.callId).replace(/^follow-up-/, 'remote-create-')
                        });
                    if (!args.sessionId)
                        throw new Error('必须明确会话ID');
                    if (args.action === 'history')
                        return remote.history(args.device, args.sessionId);
                    if (args.action === 'prompt')
                        return remote.prompt(args.device, args.sessionId, args.text, {
                            supervisorSessionId: sessionIdOf(exec), requestId: followUpRequestId(sessionIdOf(exec), exec?.callId).replace(/^follow-up-/, 'remote-')
                        });
                    return remote.cancel(args.device, args.sessionId);
                }));
            }
        }, stop() { face = undefined; } };
    disposers.push(ctx.taskBoard.registerExtension(extension));
    followups = await createFollowUpQueue({ statePath: settings.followUpStatePath || join(dirname(statePath), 'followups.json'),
        getTask: id => face.tasks.get(id), inspect: admission.inspect, guard: admission.guard, restore: admission.restore, observeExecution: admission.observeExecution, rework: (id, text, initiator) => face.tasks.rework(id, text, initiator) });
    const notificationTasks = () => {
        // Full rows on purpose: the map reads nested execution evidence
        // (`row.execution.terminationConfirmed`) that a table summary does not carry.
        const receipts = new Map(followups.snapshot({ full: true }).records.filter((row) => !!row.executionId).map((row) => [`${row.taskId}:${row.executionId}`, row]));
        return [...ctx.taskBoard.snapshot().tasks.map(task => ({ ...task, executions: task.executions.map(execution => {
                    const row = receipts.get(`${task.id}:${execution.id}`);
                    return row ? { ...execution, deliveryStatus: row.status, terminationConfirmed: row.execution?.terminationConfirmed, deliveryReason: row.reason } : execution;
                }) })), ...remoteTasks, ...followUpFailures()];
    };
    outbox = await createNotificationOutbox({ statePath, listTasks: notificationTasks, deliverChat, deliverPush,
        resolveSupervisor: (_task, execution) => execution.initiatedBy || settings.defaultSupervisorSessionId,
        // Read-only receipt reconciliation never prompts or restores an archived session.
        verifyChat: admission.verifyChat });
    void localSampler.sample();
    await refresh();
    const timer = setInterval(() => { void refresh(); }, Math.max(1000, config.pollMs || 3000));
    timer.unref?.();
    const localTimer = setInterval(() => { void localSampler.sample(); }, localListMs);
    localTimer.unref?.();
    disposers.push(() => clearInterval(timer), () => clearInterval(localTimer));
    disposers.push(ctx.taskBoard.subscribe(() => { void refresh(); }));
    disposers.push(ctx.systemPrompt.section({ name: 'plugin:supervisor', order: 98, text: '已安装任务主管扩展。数字主管只承接需求、建档、分配与开会话，不判断任务内部细节。任务看板派发的执行默认自动跟踪，完成、失败、取消后会自动向发起会话排队回报，并按配置推送用户，无需用户注册Sentinel。用户要求派发任务且 dispatch_agent 可用时，优先使用独立派发服务，执行结果自动送达原会话。看板工具用于任务展示、已有卡片与计划调度；派发后不得轮询等待或声称必须追问。用supervisor_follow_up对任务原会话追加要求；用supervisor_status看跨设备状态，用supervisor_remote操作已配置设备；跨任务依赖、写范围与产物验收用supervisor_coordination登记，它不派发执行。监管用supervisor_coordination查看任务状态、写范围、依赖与检查点，用supervise暂停写范围冲突、停滞或方向偏离的任务并把需改正项交回主管会话；不做逐进程归因。收到[任务自动回报]时先核对实际记录与产物；任务未完成或有可修复错误且能在原执行会话继续时，直接修复、追加或恢复并推进，不停在半路等用户催；只有需要用户决定/授权或无法继续时才停下说明。用户主动取消的任务不自动恢复；不重复派发运行中或已完成的工作，不因通知建轮询监控，同一回报 ID 不重复处理。看板执行可用 supervisor_review 登记待决定、外部等待、待复查或逐项交付检查，用户从右栏任务审阅处理。' }));
    disposers.push(ctx.webServer.register({ kind: 'exact', path: `${ROOT}/state`, handler: (req, res, admittedPeer) => {
            if (req.method !== 'GET') {
                res.writeHead(405);
                res.end();
                return;
            }
            const verdict = authorizeRequest(req, () => ctx.get('connection'), admittedPeer);
            if (!verdict.allowed) {
                res.writeHead(verdict.status);
                res.end();
                return;
            }
            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
            res.end(JSON.stringify(status()));
        } }));
    return { status, refresh, summaryStatus, detailRecord, remote, remoteMachines: settings.remoteMachines ?? [], panelHandler: createPanelHandler({ getState: summaryStatus,
            getRecord: detailRecord,
            allowedDevices: (settings.remoteMachines || []).map(machine => machine.id),
            requestRejection: (req, admittedPeer) => {
                const verdict = authorizeRequest(req, () => ctx.get('connection'), admittedPeer);
                return verdict.allowed ? undefined : verdict.status;
            } }), async action(body) {
            if (disposed)
                throw new Error('supervisor-closed');
            if (body.action === 'review')
                return reviews.action(body.args ?? {});
            const name = { remote: 'supervisor_remote', follow_up: 'supervisor_follow_up', notification_retry: 'supervisor_notification_retry', coordination: 'supervisor_coordination' }[body.action];
            const handler = toolHandlers.get(name);
            if (!handler)
                throw new Error('unsupported-action-or-remote-not-configured');
            const args = (['remote', 'coordination'].includes(body.action) ? body.args : body);
            if (!args || typeof args !== 'object' || Array.isArray(args))
                throw new Error('args-object-required');
            const needsInitiator = body.action === 'follow_up' || body.action === 'coordination' || (body.action === 'remote' && typeof args.action === 'string' && ['create', 'prompt'].includes(args.action));
            if (needsInitiator && (typeof body.supervisorSessionId !== 'string' || !/^session-[A-Za-z0-9-]+$/.test(body.supervisorSessionId) || typeof body.requestId !== 'string' || !body.requestId || body.requestId.length > 200))
                throw new Error('supervisorSessionId-and-stable-requestId-required');
            if (body.action === 'remote' && !(typeof args.action === 'string' && ['list', 'create', 'history', 'prompt', 'cancel'].includes(args.action)))
                throw new Error('unknown-remote-action');
            if (body.action === 'coordination' && !(typeof args.action === 'string' && COORDINATION_ACTIONS.includes(args.action)))
                throw new Error('unknown-coordination-action');
            return handler(args, { agent: { session: { id: body.supervisorSessionId } }, callId: body.requestId, directUserAction: true });
        } };
}
