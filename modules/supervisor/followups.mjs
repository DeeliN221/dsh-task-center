import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, open, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { describeFindings, sanitizeForDispatch } from './token-guard.mjs';
export const MAX_FOLLOWUP_TEXT = 3800;
const copy = (value) => structuredClone(value);
const valid = (value) => typeof value === 'string' && value.trim() !== '' && value.length <= 512;
const message = (error) => String(error?.message ?? error).slice(0, 500);
const taskBinding = (task) => {
    const row = task;
    return JSON.stringify([row.permission, row.permissionConfirmedAt, row.handover, row.parentId, row.workspaceId, row.mode, row.model, row.reasoningEffort, row.goalRun, row.skipVerification, row.reuseSession]);
};
const statuses = ['waiting', 'dispatching', 'admitted', 'dispatched', 'uncertain', 'failed', 'not_delivered', 'archived', 'restore_uncertain', 'completed', 'execution_failed', 'cancelled'];
const final = new Set(['failed', 'not_delivered', 'completed', 'execution_failed', 'cancelled']);
/** DSH ToolRunContext.callId is stable; qualify it by the initiating session. */
export function followUpRequestId(sessionId, callId) {
    return valid(sessionId) && valid(callId)
        ? `follow-up-${createHash('sha256').update(JSON.stringify([sessionId, callId])).digest('hex').slice(0, 40)}`
        : randomUUID();
}
async function atomicSave(path, state) {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
    let handle;
    try {
        handle = await open(temp, 'wx', 0o600);
        await handle.writeFile(JSON.stringify(state) + '\n', 'utf8');
        await handle.sync();
        await handle.close();
        handle = undefined;
        await rename(temp, path);
        const directory = await open(dirname(path), 'r');
        try {
            await directory.sync();
        }
        finally {
            await directory.close();
        }
    }
    finally {
        if (handle)
            await handle.close();
        await unlink(temp).catch(error => { if (error.code !== 'ENOENT')
            throw error; });
    }
}
export function followUpResult(row) {
    const mode = row.observation === 'unknown' && row.status === 'waiting' ? 'admission_unknown' : { waiting: 'queued_after_current_execution', admitted: 'registered_awaiting_delivery', dispatched: 'rework_original_session',
        archived: 'archived_awaiting_restore', restore_uncertain: 'restore_outcome_unknown', uncertain: 'delivery_outcome_unknown',
        completed: 'execution_ended', execution_failed: 'execution_failed', cancelled: 'execution_cancelled' }[row.status] || 'not_delivered';
    return { ok: mode !== 'admission_unknown' && ['waiting', 'admitted', 'dispatched', 'completed'].includes(row.status), requestId: row.id, mode,
        sessionId: row.sessionId, baselineExecutionId: row.baselineExecutionId, executionId: row.executionId,
        status: row.status, reason: row.reason, error: row.lastError, action: row.action, execution: row.execution,
        acceptance: 'not-assessed' };
}
/** Single host owner; serialized durable intents, board marker closes the two-store crash window.
 * inspect is a fresh, read-only admission check. restore is ONLY called in enqueue,
 * never by a background tick. rework must commit synchronously before returning.
 */
export async function createFollowUpQueue({ statePath, getTask, rework, inspect = async () => ({ status: 'unknown', reason: 'session preflight unavailable' }), restore, guard, observeExecution = async () => ({ status: 'unknown' }), now = Date.now, save = atomicSave }) {
    if (!statePath || typeof getTask !== 'function' || typeof rework !== 'function')
        throw new TypeError('statePath, getTask and synchronous rework are required');
    let state;
    try {
        state = JSON.parse(await readFile(statePath, 'utf8'));
        if (state?.version !== 1 || !Array.isArray(state.records) || state.records.some(row => !valid(row?.id) || !valid(row.taskId) || !valid(row.initiatedBy) || typeof row.instructions !== 'string' || !valid(row.baselineExecutionId)
            || !statuses.includes(row.status)))
            throw new Error('invalid follow-up state; refusing to reset delivery receipts');
    }
    catch (error) {
        if (error.code !== 'ENOENT')
            throw error;
        state = { version: 1, records: [] };
    }
    let closed = false, queue = Promise.resolve();
    const persist = () => save(statePath, state);
    const serialize = (operation) => { const next = queue.then(operation); queue = next.catch(() => { }); return next; };
    const countOf = (rows) => {
        const counts = Object.fromEntries(statuses.map(s => [s, 0]));
        for (const row of rows)
            counts[row.status]++;
        return counts;
    };
    /**
     * The fields a queue table renders, with the instruction text clipped to what
     * it shows. The whole instruction travels on {@link record} instead, so a
     * status read does not clone every queued request.
     */
    const summaryOf = (row) => ({ id: row.id, taskId: row.taskId, initiatedBy: row.initiatedBy, status: row.status,
        text: typeof row.text === 'string' ? row.text.slice(0, 300) : row.text,
        ...(typeof row.lastError === 'string' ? { lastError: row.lastError } : {}),
        ...(typeof row.reason === 'string' ? { reason: row.reason } : {}),
        ...(row.createdAt === undefined ? {} : { createdAt: row.createdAt }),
        ...(row.startedAt === undefined ? {} : { startedAt: row.startedAt }),
        ...(row.endedAt === undefined ? {} : { endedAt: row.endedAt }),
        ...(row.dispatchedAt === undefined ? {} : { dispatchedAt: row.dispatchedAt }),
        ...(row.failedAt === undefined ? {} : { failedAt: row.failedAt }),
        ...(row.restoredAt === undefined ? {} : { restoredAt: row.restoredAt }),
        ...(row.executionId === undefined ? {} : { executionId: row.executionId }),
        ...(row.requestId === undefined ? {} : { requestId: row.requestId }) });
    const counts = () => countOf(state.records);
    /**
     * The queue snapshot.
     * @param options - `full: false` answers summaries and counts only.
     */
    const snapshot = ({ full = true } = {}) => ({ counts: countOf(state.records),
        records: full ? copy(state.records) : state.records.map(summaryOf) });
    /** One complete queued request, for the surface that shows it. */
    const record = (id) => {
        const row = state.records.find(entry => entry.id === id);
        return row === undefined ? undefined : copy(row);
    };
    const readTask = (id) => {
        const task = getTask(id);
        if (task?.then)
            throw new Error('getTask must be the synchronous board ledger read');
        return task ? copy(task) : task;
    };
    const matching = (task, row) => task?.executions?.find(e => e.rework?.instructions?.trim() === row.instructions && e.initiatedBy === row.initiatedBy);
    async function set(row, values) {
        if (Object.entries(values).every(([key, value]) => JSON.stringify(row[key]) === JSON.stringify(value)))
            return;
        Object.assign(row, values);
        await persist();
    }
    const refuse = (row, reason) => set(row, { status: 'not_delivered', reason, lastError: reason, failedAt: now(), action: '核对原卡、原执行和权限；纠正后显式提交新的追加请求。' });
    async function check(task, row) {
        if (!task || (row.taskBinding && row.taskBinding !== taskBinding(task)))
            return { status: 'denied', reason: 'execution or permission binding changed' };
        let result;
        try {
            result = await inspect(task, copy(row));
        }
        catch (error) {
            result = { status: 'unknown', reason: message(error) };
        }
        if (!result || !['ready', 'running', 'archived', 'missing', 'unknown', 'denied'].includes(result.status))
            result = { status: 'unknown', reason: 'invalid session preflight response' };
        if (!row.sessionId && result.sessionId)
            await set(row, { sessionId: result.sessionId });
        if (row.sessionId && result.sessionId && row.sessionId !== result.sessionId)
            return { status: 'denied', reason: 'original execution session changed' };
        if (!row.binding && result.binding)
            await set(row, { binding: result.binding, sessionPermission: result.sessionPermission, permissionEvents: result.permissionEvents });
        if (row.permissionEvents && result.permissionEvents && row.permissionEvents !== result.permissionEvents)
            return { status: 'denied', reason: 'session permission binding changed' };
        if (row.binding && result.binding && row.binding !== result.binding)
            return { status: 'denied', reason: 'execution or permission binding changed' };
        return result;
    }
    async function hold(row, check) {
        if (check.status === 'missing' || check.status === 'denied')
            return refuse(row, check.reason);
        const status = check.status === 'archived' ? 'archived' : 'waiting';
        await set(row, { status, reason: check.reason, lastError: check.status === 'running' ? undefined : check.reason,
            observation: check.status, action: check.action, archivedSessionIds: check.archivedSessionIds });
    }
    async function reconcile(row, execution) {
        let evidence;
        try {
            evidence = await observeExecution(execution, copy(row));
        }
        catch (error) {
            evidence = { status: 'unknown', reason: message(error) };
        }
        // Positive native evidence is durable; temporary/cold observation loss cannot erase it.
        evidence = { ...evidence, started: evidence?.started === true || row.execution?.started === true, turnEnded: evidence?.turnEnded === true || row.execution?.turnEnded === true, blocked: evidence?.blocked === true || row.execution?.blocked === true };
        const ended = execution.endedAt !== undefined;
        let status = evidence?.started === true ? 'dispatched' : 'admitted';
        if (ended) {
            if ((evidence?.blocked === true || evidence?.cancelled === true) && evidence?.started !== true)
                status = 'not_delivered';
            else if (execution.result === 'cancelled')
                status = 'cancelled';
            else if (execution.result === 'succeeded')
                status = 'completed';
            else if (evidence?.started === true)
                status = 'execution_failed';
            else
                status = 'uncertain'; // A board failed result alone does not prove model execution.
        }
        await set(row, { status, executionId: execution.id, dispatchedAt: row.dispatchedAt ?? now(),
            reason: evidence?.reason || (ended ? execution.error || `execution ${execution.result}; artifacts not assessed` : 'board registered execution; awaiting native delivery/step evidence'),
            execution: { result: execution.result ?? 'pending', endedAt: execution.endedAt, started: evidence?.started === true,
                terminationConfirmed: evidence?.terminationConfirmed === true, turnEnded: evidence?.turnEnded === true, blocked: evidence?.blocked === true },
            ...(status === 'not_delivered' ? { failedAt: now() } : {}) });
    }
    return {
        snapshot,
        counts,
        record,
        enqueue({ id = randomUUID(), taskId, text, initiatedBy, restoreSessionId, authorization, source = 'follow-up', expectedSession, expectedExecution }) {
            return serialize(async () => {
                if (closed)
                    throw new Error('follow-up queue is closed');
                if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(id || '') || !valid(taskId) || !valid(initiatedBy))
                    throw new Error('A valid request ID, task ID and supervisor session ID are required');
                if (typeof text !== 'string' || !text.trim() || text.trim().length > MAX_FOLLOWUP_TEXT)
                    throw new Error(`Follow-up text must contain 1 to ${MAX_FOLLOWUP_TEXT} characters`);
                if (restoreSessionId !== undefined && (!valid(restoreSessionId) || source !== 'explicit-user-continuation'))
                    throw new Error('恢复必须来自明确用户继续原任务的请求，并指定准确 session ID');
                // Recorded follow-ups are durable instructions: mask loaded credentials
                // and refuse an unresolved placeholder before anything is persisted.
                const guarded = sanitizeForDispatch(text.trim());
                if (guarded.blocked)
                    throw new Error(`Follow-up contains an unresolved template placeholder (${describeFindings(guarded.findings)}); substitute the real content first`);
                const cleaned = guarded.redacted, prior = state.records.find(row => row.id === id);
                if (prior) {
                    if (prior.taskId !== taskId || prior.text !== cleaned || prior.initiatedBy !== initiatedBy || prior.restoreSessionId !== restoreSessionId || (prior.source ?? 'follow-up') !== source)
                        throw new Error('Follow-up request ID belongs to different input');
                    return copy(prior); // replay never repeats restoration or dispatch
                }
                const task = readTask(taskId);
                if (!task || task.archivedAt !== undefined)
                    throw new Error('Task is missing or archived');
                const execution = task.executions?.at(-1);
                if (!valid(execution?.id))
                    throw new Error('Task has no execution to continue');
                if ((expectedExecution && execution?.id !== expectedExecution) || (expectedSession && execution?.sessionId !== expectedSession))
                    throw new Error('原执行已变化，请查看原对话');
                const executions = task.executions;
                const original = [...executions].reverse().find(e => valid(e.sessionId));
                const row = { id, taskId, text: cleaned, initiatedBy, status: 'waiting', createdAt: now(), source, restoreSessionId, authorization,
                    taskBinding: taskBinding(task), sessionId: original?.sessionId, baselineExecutionId: execution.id, instructions: `[dsh-supervisor-follow-up:${id}]\n${cleaned}`,
                    ...(guarded.findings.length ? { redactions: guarded.findings } : {}) };
                state.records.push(row);
                try {
                    await persist();
                }
                catch (error) {
                    state.records.pop();
                    throw error;
                }
                const preflight = await check(task, row);
                if (restoreSessionId !== undefined && restoreSessionId !== row.sessionId) {
                    await refuse(row, 'restore target does not match the original execution session');
                    return copy(row);
                }
                if (preflight.status === 'archived' && restoreSessionId && preflight.restoreAllowed === true && typeof restore === 'function') {
                    await set(row, { status: 'restore_uncertain', reason: 'restore write-ahead; reconcile before any further action', restoreAttemptedAt: now() });
                    // Revalidate after the write-ahead await; never restore a retargeted card.
                    const current = readTask(taskId);
                    if (JSON.stringify(current) !== JSON.stringify(task)) {
                        await refuse(row, 'task changed before explicit restoration');
                        return copy(row);
                    }
                    const fresh = await check(current, row);
                    if (JSON.stringify(readTask(taskId)) !== JSON.stringify(current) || fresh.status !== 'archived' || fresh.restoreAllowed !== true) {
                        await refuse(row, 'restore scope changed; inspect original session and ancestors manually');
                        return copy(row);
                    }
                    const restoreFence = guard?.(readTask(taskId), { ...copy(row), archivedSessionIds: fresh.archivedSessionIds, restoring: true });
                    if (restoreFence) {
                        await refuse(row, restoreFence);
                        return copy(row);
                    }
                    try {
                        await restore(restoreSessionId);
                    }
                    catch (error) {
                        await set(row, { lastError: message(error) });
                    }
                    // Timeout is never retried. Fresh archive evidence may establish success.
                    const after = await check(readTask(taskId), row);
                    if (after.status === 'ready' || after.status === 'running')
                        await set(row, { status: 'waiting', reason: 'explicit restoration confirmed', restoredAt: now(), archivedSessionIds: [] });
                    else
                        await set(row, { reason: 'restore outcome unresolved; inspect exact session before retrying', action: after.action, lastError: row.lastError || after.reason });
                }
                else if (preflight.status !== 'ready')
                    await hold(row, preflight);
                return copy(row);
            });
        },
        tick() {
            return serialize(async () => {
                if (closed)
                    return snapshot();
                const occupied = new Set();
                for (const row of state.records) {
                    if (closed)
                        break;
                    if (final.has(row.status))
                        continue;
                    let task;
                    try {
                        task = readTask(row.taskId);
                    }
                    catch (error) {
                        await set(row, { lastError: message(error) });
                        continue;
                    }
                    const admitted = matching(task, row);
                    if (admitted) {
                        await reconcile(row, admitted);
                        continue;
                    }
                    if (occupied.has(row.taskId))
                        continue;
                    occupied.add(row.taskId);
                    if (['uncertain', 'admitted', 'dispatched'].includes(row.status))
                        continue;
                    if (!row.taskBinding || !row.binding) {
                        await refuse(row, 'request has no original permission/execution snapshot; submit a newly authorized request');
                        continue;
                    }
                    if (!task || task.archivedAt !== undefined) {
                        await refuse(row, 'Task was removed or archived before follow-up delivery');
                        continue;
                    }
                    const executions = task.executions;
                    const baseline = executions.findIndex(e => e.id === row.baselineExecutionId);
                    if (baseline < 0) {
                        await refuse(row, 'Execution history changed; cannot safely establish follow-up admission');
                        continue;
                    }
                    // Only our own earlier queued requests may advance this card's execution chain.
                    const foreign = executions.slice(baseline + 1).some(e => !state.records.some(r => r.taskId === row.taskId && r.sessionId === row.sessionId && matching({ executions: [e] }, r)));
                    if (foreign) {
                        await refuse(row, 'execution changed outside this follow-up queue');
                        continue;
                    }
                    const preflight = await check(task, row);
                    if (row.status === 'restore_uncertain') {
                        if (!['ready', 'running'].includes(preflight.status)) {
                            await set(row, { reason: 'restore outcome unresolved; no automatic unarchive retry', action: preflight.action });
                            continue;
                        }
                        await set(row, { status: 'waiting', restoredAt: now(), archivedSessionIds: [] });
                    }
                    if (preflight.status !== 'ready') {
                        await hold(row, preflight);
                        continue;
                    }
                    if (executions.some(e => e.endedAt === undefined)) {
                        await set(row, { status: 'waiting', reason: 'current board execution is still open', observation: 'running' });
                        continue;
                    }
                    // Re-read after async preflight so edits cannot slip through the await.
                    if (JSON.stringify(readTask(row.taskId)) !== JSON.stringify(task)) {
                        await set(row, { reason: 'task changed during preflight; recheck required' });
                        continue;
                    }
                    await set(row, { status: 'dispatching', lastAttemptAt: now() });
                    if (JSON.stringify(readTask(row.taskId)) !== JSON.stringify(task)) {
                        await refuse(row, 'task changed before board admission');
                        continue;
                    }
                    const fence = guard?.(readTask(row.taskId), copy(row));
                    if (fence) {
                        await refuse(row, fence);
                        continue;
                    }
                    let dispatchError, asyncResult = false;
                    try {
                        const result = rework(row.taskId, row.instructions, row.initiatedBy);
                        const thenable = result?.then;
                        if (thenable) {
                            asyncResult = true;
                            Promise.resolve(result).catch(() => { });
                        }
                    }
                    catch (error) {
                        dispatchError = error;
                    }
                    let committed;
                    try {
                        committed = matching(readTask(row.taskId), row);
                    }
                    catch (error) {
                        await set(row, { status: 'uncertain', lastError: message(error) });
                        continue;
                    }
                    if (committed) {
                        await reconcile(row, committed);
                        continue;
                    }
                    if (asyncResult)
                        await set(row, { status: 'uncertain', reason: 'rework returned a Promise; admission cannot be safely replayed' });
                    else
                        await refuse(row, message(dispatchError || 'Board returned without a durable rework execution'));
                }
                return snapshot();
            });
        },
        async close() { closed = true; await queue; },
    };
}
