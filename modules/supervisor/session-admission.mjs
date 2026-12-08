// Host adapters use current official session/workspace APIs. Never edit workspace storage
// or relax archived-session-gate. Missing evidence fails closed without activating agents.
const rank = new Map([['read-only', 0], ['workspace-write', 1], ['danger-full-access', 2]]);
const text = (error) => String((error && typeof error === 'object' ? error.message : undefined) ?? error).slice(0, 500);
function lineage(sessionId, sessions, archived) {
    const visited = new Set(), blockers = [];
    let id = sessionId;
    while (id) {
        if (visited.has(id))
            return { blockers, unknown: 'cyclic subagent lineage' };
        visited.add(id);
        if (archived.has(id))
            blockers.push(id);
        const header = sessions.get(id);
        if (!header)
            return { blockers, unknown: `lineage session ${id} is unavailable` };
        if (header.origin !== 'subagent' || !header.parentSessionId)
            return { blockers };
        id = header.parentSessionId;
    }
    return { blockers };
}
/** Match board parent binding semantics; preserve the entire chain for TOCTOU checks. */
function bindingFor(task, board, session) {
    const chain = [], seen = new Set();
    let current = task;
    while (current) {
        if (seen.has(current.id))
            return { error: 'cyclic task parent binding' };
        seen.add(current.id);
        chain.push(current);
        const parentId = current.parentId;
        if (!parentId)
            break;
        current = board.tasks?.find(t => t.id === parentId);
        if (!current)
            return { error: 'parent task binding unavailable' };
    }
    const owner = chain.find(t => t.handover?.permission !== undefined || t.permission !== undefined);
    const permission = owner?.handover?.permission ?? owner?.permission;
    const baseline = board.sessionDefaultPermission;
    const baselineRank = baseline === undefined ? undefined : rank.get(baseline);
    if (baselineRank === undefined)
        return { error: 'session default permission unavailable' };
    const permissionRank = permission === undefined ? undefined : rank.get(permission);
    if (permission !== undefined && permissionRank === undefined)
        return { error: 'unknown task permission' };
    if (permission !== undefined && permissionRank !== undefined && owner !== undefined && permissionRank > baselineRank && owner.permissionConfirmedAt === undefined)
        return { error: 'permission confirmation required in task board' };
    // Session-list permissions are a projection; record whenever exposed. The native
    // board still performs the authoritative permission check at admission.
    const sessionPermission = session.projections?.values?.permissions ?? session.permissions ?? null;
    return { binding: JSON.stringify({ baseline, chain: chain.map(t => ({ id: t.id, parentId: t.parentId, permission: t.permission,
                permissionConfirmedAt: t.permissionConfirmedAt, handover: t.handover, workspaceId: t.workspaceId, mode: t.mode, model: t.model, reasoningEffort: t.reasoningEffort, goalRun: t.goalRun, skipVerification: t.skipVerification, reuseSession: t.reuseSession })), sessionPermission }) };
}
/** A model flag alone cannot turn an automatic completion/schedule into restoration authority. */
export function restorationAuthorization(exec, explicit) {
    if (explicit !== true)
        throw new Error('explicit user continuation authorization required');
    if (exec?.directUserAction === true)
        return { kind: 'authenticated-user-action', requestId: exec.callId };
    const events = exec?.agent?.session?.snapshotEvents?.();
    if (!Array.isArray(events))
        throw new Error('current user source unavailable; restore manually in workspace');
    // The snapshot is the Host's own event log; only the fields this fence reads are named.
    const snapshot = events;
    // `findLastIndex`/`findLast` are ES2023 library members; the projected runs below
    // select exactly the same element from the ES2022 library the build uses.
    const start = snapshot.map(e => e.type === 'turn/start').lastIndexOf(true);
    const message = snapshot.slice(start + 1).filter(e => e.type === 'user/message').at(-1);
    const source = message?.data?.source;
    const content = (message?.data?.content ?? []).filter(p => p.type === 'text').map(p => p.text).join('\n').trim();
    if (!message || start < 0 || source?.kind !== 'user' || !(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(source?.rpcId || ''))
        || /^(?:\[任务自动回报|\[scheduled message|\[scheduled task)/i.test(content))
        throw new Error('automatic or unknown message source cannot authorize unarchive');
    return { kind: 'user-message', seq: message.seq, requestId: source.rpcId };
}
export function createSessionAdmission({ ctx, invoke, peer, timeoutMs = 12000 }) {
    const rpc = (namespace, method, request, signal) => ctx.typertGateway.invoke({ namespace, method,
        args: method === 'list' ? { _request: request } : { request }, peer, signal });
    async function bounded(operation) {
        const controller = new AbortController();
        let timer;
        try {
            return await Promise.race([operation(controller.signal), new Promise((_, reject) => {
                    timer = setTimeout(() => { controller.abort(); reject(new Error('native API outcome unknown after timeout')); }, timeoutMs);
                })]);
        }
        finally {
            clearTimeout(timer);
        }
    }
    let rosterFlight;
    const roster = () => {
        if (!rosterFlight) {
            const controller = new AbortController();
            // `session/list` is the Host's roster RPC; its envelope is narrowed to what this adapter reads.
            const pending = Promise.resolve().then(() => invoke('list', {}, controller.signal));
            rosterFlight = { pending, controller };
            pending.finally(() => { if (rosterFlight?.pending === pending)
                rosterFlight = undefined; }).catch(() => { });
        }
        const flight = rosterFlight;
        return bounded(signal => { signal.addEventListener('abort', () => flight.controller.abort(), { once: true }); return flight.pending; });
    };
    const archiveSet = async () => {
        // Registry is synchronous and authoritative (already a task-center dependency).
        const archived = ctx.workspaceRegistry?.archivedSessionIds;
        if (Array.isArray(archived))
            return new Set(archived.map(String));
        throw new Error('workspace archive registry unavailable');
    };
    async function inspectSession(sessionId) {
        const [{ items }, archived] = await Promise.all([roster(), archiveSet()]);
        if (!Array.isArray(items))
            return { status: 'unknown', reason: 'session roster unavailable' };
        const sessions = new Map(items.map(s => [s.sessionId, s]));
        const target = sessions.get(sessionId);
        if (!target)
            return { status: 'missing', sessionId, reason: 'original session is not in the authoritative host roster', action: `核对原 session ${sessionId} 的保存和可见性；不会新建替代会话。` };
        const ancestry = lineage(sessionId, sessions, archived);
        if (ancestry.blockers.length) {
            // Restoring a parent would admit its descendants too. Require manual scope
            // review instead of silently waking an entire subagent lineage.
            const descendants = items.filter(s => s.sessionId !== sessionId && s.origin === 'subagent' && (() => {
                let h = s;
                const visited = new Set();
                while (h?.origin === 'subagent' && h.parentSessionId && !visited.has(h.sessionId)) {
                    visited.add(h.sessionId);
                    if (h.parentSessionId === sessionId)
                        return true;
                    h = sessions.get(h.parentSessionId);
                }
                return false;
            })()).map(s => s.sessionId);
            return { status: 'archived', sessionId, archivedSessionIds: ancestry.blockers, descendants,
                restoreAllowed: !ancestry.unknown && ancestry.blockers.length === 1 && ancestry.blockers[0] === sessionId && descendants.length === 0,
                reason: ancestry.blockers.includes(sessionId) ? 'original session is archived' : 'subagent ancestor is archived',
                action: `归档阻断：${ancestry.blockers.join(', ')}。${descendants.length ? '原会话有子会话，须在工作区人工核对恢复范围。' : '仅明确继续原任务时可指定原会话恢复；祖先必须单独人工核对。'}`, target };
        }
        if (ancestry.unknown)
            return { status: 'unknown', sessionId, reason: ancestry.unknown };
        return { status: target.running ? 'running' : 'ready', sessionId, target, reason: target.running ? 'original session is running; wait for idle' : undefined };
    }
    const currentSession = (id) => ctx.sessions?.get?.(id) ?? ctx.agents?.get?.(id)?.session;
    const coldReads = new Map();
    async function eventsOf(sessionId) {
        const session = currentSession(sessionId);
        if (session?.snapshotEvents)
            return session.snapshotEvents();
        if (!ctx.sessionQuery?.readSession)
            return null;
        if (!coldReads.has(sessionId)) {
            const pending = Promise.resolve().then(() => ctx.sessionQuery?.readSession?.(sessionId));
            coldReads.set(sessionId, pending);
            pending.finally(() => { if (coldReads.get(sessionId) === pending)
                coldReads.delete(sessionId); }).catch(() => { });
        }
        // The cold read is a Host payload; only its event list is ever consumed here.
        try {
            return (await bounded(() => coldReads.get(sessionId)))?.events ?? null;
        }
        catch {
            return null;
        }
    }
    async function receipt(sessionId, requestId) {
        // Read only: unlike prompt replay this cannot wake a cold or archived session.
        const agent = ctx.agents?.get?.(sessionId);
        const matches = (msg) => msg?.source?.kind === 'user' && msg.source.rpcId === requestId;
        if (agent?.inbox?.nextTurn?.some(matches) || agent?.inbox?.nextStep?.some(matches))
            return true;
        const events = await eventsOf(sessionId);
        if (events?.some(e => e.type === 'user/message' && matches(e.data)))
            return true;
        // Inbox splices are also durable acceptance receipts, including blocked turns.
        if (events?.some(e => e.type === 'agent/inbox/spliced' && e.data.inserted?.some(matches)))
            return true;
        // A negative in-memory snapshot does not rule out an unobserved in-flight RPC.
        return null;
    }
    return {
        close() { rosterFlight?.controller.abort(); },
        inspectSession,
        guard(task, row) {
            const board = ctx.taskBoard.snapshot();
            const live = currentSession(row.sessionId);
            const binding = bindingFor(task, board, { permissions: row.sessionPermission });
            if (binding.error || (row.binding && binding.binding !== row.binding))
                return 'parent/default/permission binding changed before admission';
            const events = live?.snapshotEvents?.();
            const knobs = events?.filter(e => ['permission/preset', 'sandbox/mode', 'approval/policy'].includes(e.type));
            if (row.permissionEvents && JSON.stringify(knobs ?? null) !== row.permissionEvents)
                return 'session permission changed before admission';
            const archived = ctx.workspaceRegistry?.archivedSessionIds;
            if (!Array.isArray(archived))
                return 'archive state unavailable before admission';
            const old = row.restoring ? row.archivedSessionIds || [] : [];
            if (old.some(id => !archived.includes(id)))
                return 'archive binding changed before admission';
            let header = live?.header;
            const seen = new Set();
            while (header && !seen.has(header.id)) {
                seen.add(header.id);
                if (archived.includes(header.id) && !old.includes(header.id))
                    return 'session or ancestor archived before admission';
                if (header.origin === 'subagent' && header.parentSession) {
                    if (archived.includes(header.parentSession))
                        return 'subagent ancestor archived before admission';
                    const parent = currentSession(header.parentSession)?.header;
                    if (!parent)
                        return 'cold ancestor unavailable for final admission fence';
                    header = parent;
                }
                else
                    header = undefined;
            }
            if (!live)
                return 'attached original session unavailable for final admission fence';
            return undefined;
        },
        async inspect(task, row) {
            const original = [...(task?.executions || [])].reverse().find(e => e.sessionId);
            const sessionId = row.sessionId || original?.sessionId;
            if (!sessionId)
                return { status: task?.executions?.some(e => e.endedAt === undefined) ? 'running' : 'missing', reason: 'execution has no original session yet' };
            if (original?.sessionId !== sessionId)
                return { status: 'denied', reason: 'latest execution uses a different original session', sessionId };
            const result = await inspectSession(sessionId);
            if (!result.target)
                return result;
            const binding = bindingFor(task, ctx.taskBoard.snapshot(), result.target);
            if (binding.error)
                return { status: 'denied', reason: binding.error, sessionId };
            return { ...result, binding: binding.binding, sessionPermission: result.target.projections?.values?.permissions ?? result.target.permissions ?? null,
                permissionEvents: JSON.stringify(currentSession(sessionId)?.snapshotEvents?.().filter(e => ['permission/preset', 'sandbox/mode', 'approval/policy'].includes(e.type)) ?? null), target: undefined };
        },
        restore: sessionId => bounded(signal => rpc('workspace', 'unarchiveSession', { sessionId }, signal)),
        verifyChat: row => receipt(row.supervisorSessionId, row.id),
        async deliverChat(row, { signal } = {}) {
            if (await receipt(row.supervisorSessionId, row.id) === true)
                return { accepted: true, receipt: row.id };
            // Notifications inspect attached native state synchronously: no full-roster poll
            // and no cold activation merely to deliver a late completion.
            const archived = await archiveSet();
            const headers = new Map();
            let session = currentSession(row.supervisorSessionId);
            while (session && !headers.has(session.id)) {
                headers.set(session.id, { ...session.header, parentSessionId: session.header.parentSession });
                session = session.header.origin === 'subagent' ? currentSession(session.header.parentSession) : undefined;
            }
            const ancestry = lineage(row.supervisorSessionId, headers, archived);
            const check = ancestry.blockers.length ? { status: 'archived', reason: `notification target/ancestor archived: ${ancestry.blockers.join(', ')}`, action: '在工作区人工核对归档范围；需要投递时显式重试通知，不自动恢复。' }
                : ancestry.unknown ? { status: 'unknown', reason: ancestry.unknown } : { status: 'ready' };
            if (!['ready', 'running'].includes(check.status)) {
                // The outbox recognises a delivery verdict on the thrown error object.
                const error = new Error(check.reason);
                error.deliveryStatus = check.status === 'archived' ? 'archived' : 'not_delivered';
                error.retrySafe = true;
                error.action = check.action;
                throw error;
            }
            const result = await invoke('prompt', { sessionId: row.supervisorSessionId, requestId: row.id, mode: 'queue', content: [{ type: 'text', text: row.message }] }, signal);
            if (result?.accepted !== true)
                throw new Error('DSH did not acknowledge the supervisor message');
            return { accepted: true, receipt: row.id };
        },
        async observeExecution(execution, row) {
            const events = await eventsOf(execution.sessionId || row.sessionId);
            if (!events)
                return { status: 'unknown', reason: 'native execution evidence unavailable' };
            const queues = new Map(), marker = `[dsh-supervisor-follow-up:${row.id}]`;
            const matches = (m) => JSON.stringify(m?.content ?? '').includes(marker);
            let turn, claimedTurn, started = false, blocked = false, turnEnded = false, cancelled = false, observed = false;
            for (const e of events) {
                if (e.type === 'turn/start')
                    turn = e.data.turn;
                if (e.type === 'agent/inbox/spliced') {
                    const { target, start = 0, removedCount = 0, inserted = [], outcome } = e.data;
                    const queue = queues.get(target) ?? [];
                    queues.set(target, queue);
                    const removed = queue.splice(start, removedCount, ...inserted);
                    if (execution.startedAt !== undefined && e.time < execution.startedAt)
                        continue;
                    if (inserted.some(matches))
                        observed = true;
                    if (removed.some(matches)) {
                        if (outcome === 'canceled' || inserted.length) {
                            cancelled = true;
                            claimedTurn = undefined;
                        }
                        else if (turn !== undefined) {
                            claimedTurn = turn;
                            observed = true;
                        }
                    }
                }
                if (execution.startedAt !== undefined && e.time < execution.startedAt)
                    continue;
                if (e.type === 'user/message' && matches(e.data)) {
                    observed = true;
                    claimedTurn = turn;
                    cancelled = false;
                }
                if (e.type === 'step/start' && turn !== undefined && claimedTurn === turn)
                    started = true;
                if (e.type === 'turn/end') {
                    if (claimedTurn === e.data.turn) {
                        turnEnded = true;
                        blocked = e.data.reason?.kind === 'blocked';
                    }
                    if (turn === e.data.turn)
                        turn = undefined;
                }
            }
            return { started, blocked, cancelled, turnEnded, terminationConfirmed: false,
                reason: cancelled ? 'native queued request was cancelled or edited before execution' : blocked && !started ? 'native turn blocked before model step' : !observed ? 'native request marker not observed' : undefined };
        },
    };
}
