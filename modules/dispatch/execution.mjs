import { createHash } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { artifactEvidence, MAX_ARTIFACTS, within } from './artifacts.mjs';
import { encodeTaskInput, hasQueuedWebInput, inboxSize, inputRequestId, inspectTurn, isAuthorizedTaskInput, knownTaskInputs, latestTurnRequestId, requestContent, sessionWaiting } from './continuation.mjs';
import { isFinished } from './types.mjs';
export class WorkInputError extends Error {
}
/** Structured native admission failure used across the executor boundary. */
export class NativeInputError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}
/** The staging Session identity is deterministic; no new execution is created by retrying an ambiguous response. */
export function stableId(...parts) {
    const hash = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
    return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
/** Identify the actual claimed request and its turn, including durable queued acceptance. */
export function receiptOf(events, requestId, taskId) {
    const queues = new Map();
    const result = { accepted: false, queued: false, consumed: false, otherInput: false };
    const matches = (message) => message.source?.rpcId === requestId;
    let turn;
    let ownedTurn;
    let humanSeq;
    for (const event of events) {
        const data = event.data;
        if (event.type === 'agent/inbox/spliced') {
            const target = data.target ?? '';
            const queue = queues.get(target) ?? [];
            const inserted = data.inserted ?? [];
            const removed = queue.splice(data.start ?? 0, data.removedCount ?? 0, ...inserted);
            if (data.outcome === 'canceled' && removed.some(matches))
                result.canceled = true;
            queues.set(target, queue);
            if (inserted.some(matches))
                result.accepted = true;
            if (inserted.some(message => message.source?.kind === 'user' && !matches(message) && !(taskId && isAuthorizedTaskInput(message, taskId))))
                result.otherInput = true;
        }
        if (event.type === 'turn/start')
            turn = data.turn;
        if (event.type === 'user/message') {
            if (matches(data)) {
                result.accepted = result.consumed = true;
                ownedTurn = turn;
                humanSeq = event.seq;
                result.ending = undefined;
            }
            else if (data.source?.kind === 'user' && !(taskId && isAuthorizedTaskInput(data, taskId))) {
                result.otherInput = true;
            }
            else if (result.consumed && ((result.goalPhase === 'active' && data.source?.kind === 'goal') || (data.source?.kind === 'boot-recovery' && data.source.humanSeq === humanSeq) || (data.source?.kind === 'retry' && !result.otherInput))) {
                ownedTurn = turn;
                result.ending = undefined;
            }
        }
        if (event.type === 'goal/change' && result.consumed)
            result.goalPhase = data.goal?.phase;
        if (event.type === 'assistant/message' && ownedTurn !== undefined && data.turn === ownedTurn) {
            const text = data.message?.content?.filter(part => part.type === 'text').map(part => part.text ?? '').join('\n').trim();
            if (text)
                result.summary = text.slice(0, 16000);
        }
        if (event.type === 'turn/end') {
            if (ownedTurn !== undefined && data.turn === ownedTurn) {
                result.ending = data.reason?.kind === 'aborted' && data.reason.reason?.kind === 'disposed' ? 'interrupted' : data.reason?.kind ?? 'unknown';
            }
            if (data.turn === turn)
                turn = undefined;
        }
    }
    result.queued = [...queues.values()].some(queue => queue.some(matches));
    return result;
}
/** The execution controller owns admission and settlement independent of any board. */
export class ExecutionController {
    options;
    flights = new Map();
    retries = new Map();
    dirty = new Set();
    workers;
    sessions = new Map();
    inputChains = new Map();
    unsubscribe;
    closed = false;
    constructor(options) {
        this.options = options;
        this.workers = new Map(options.workers.map(route => [route.id, route]));
        const track = (row) => {
            if (row.kind !== 'execution')
                return;
            if (row.executionSessionId && row.executionSessionId !== row.sessionId)
                this.sessions.delete(row.sessionId);
            const id = row.executionSessionId ?? row.sessionId;
            if (isFinished(row.state))
                this.sessions.delete(id);
            else
                this.sessions.set(id, row.id);
        };
        options.ledger.list().forEach(track);
        this.unsubscribe = options.ledger.subscribe(track);
    }
    async validate(work) {
        if (typeof work.prompt !== 'string' || !work.prompt.trim() || work.prompt.length > 100000)
            throw new WorkInputError('Invalid text request');
        if (typeof work.cwd !== 'string' || !isAbsolute(work.cwd) || !this.workers.has(work.worker))
            throw new WorkInputError('Choose an available worker and absolute workspace');
        if (!Array.isArray(work.artifacts) || work.artifacts.length > MAX_ARTIFACTS || work.artifacts.some(path => typeof path !== 'string' || !path || path.length > 4096 || path.includes('\0')))
            throw new WorkInputError('Invalid declared artifacts');
        const cwd = await realpath(work.cwd).catch(error => {
            if (['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code ?? ''))
                throw new WorkInputError('Workspace is unavailable');
            throw error;
        });
        const roots = await Promise.all(this.options.roots.map(root => realpath(root)));
        if (!roots.some(root => within(root, cwd)) || !(await stat(cwd)).isDirectory())
            throw new WorkInputError('Workspace is outside the approved roots');
        return { cwd, prompt: work.prompt, worker: work.worker, artifacts: [...new Set(work.artifacts)] };
    }
    async submit(principal, messageId, contextId, work) {
        this.options.signal.throwIfAborted();
        if (!principal || !messageId || messageId.length > 256 || (contextId?.length ?? 0) > 256)
            throw new WorkInputError('Invalid request identity');
        const id = stableId('execution', principal, messageId);
        const prior = this.get(principal, id);
        // A repeated request may arrive after its workspace was moved or deleted.
        if (prior && isDeepStrictEqual(prior.work, work) && (!contextId || contextId === prior.contextId)) {
            this.kick(id);
            return prior;
        }
        const normalized = await this.validate(work);
        const existing = this.get(principal, id);
        if (existing) {
            if (!isDeepStrictEqual(existing.work, normalized) || (contextId && contextId !== existing.contextId))
                throw new WorkInputError('Message identity belongs to another request');
            this.kick(id);
            return existing;
        }
        this.options.signal.throwIfAborted();
        const now = Date.now();
        const row = { kind: 'execution', id, principal, messageId, contextId: contextId || stableId('context', id),
            sessionId: `session-${stableId('session', id)}`, requestId: `a2a-work-${id}`, work: normalized,
            route: { ...this.workers.get(normalized.worker) }, state: 'submitted', admitted: false,
            cancelRequested: false, artifacts: [], createdAt: now, updatedAt: now, revision: 0 };
        const saved = this.options.ledger.insert(row);
        this.kick(id);
        return saved;
    }
    get(principal, id) {
        const row = this.options.ledger.get(id);
        return row?.kind === 'execution' && row.principal === principal ? row : undefined;
    }
    list(principal) {
        return this.options.ledger.list().filter((row) => row.kind === 'execution' && row.principal === principal);
    }
    async cancel(principal, id) {
        const row = this.get(principal, id);
        if (!row)
            throw new Error('Task not found');
        if (isFinished(row.state))
            return row;
        const next = this.options.ledger.update(id, current => ({ ...current, cancelRequested: true }));
        this.kick(id);
        return next;
    }
    async *subscribe(principal, id, signal) {
        const lifetime = AbortSignal.any([this.options.signal, signal]);
        let latest = this.get(principal, id);
        if (!latest)
            throw new Error('Task not found');
        let notify;
        const unsubscribe = this.options.ledger.subscribe(row => {
            if (row.kind !== 'execution' || row.id !== id || row.principal !== principal)
                return;
            latest = row;
            notify?.();
        });
        const abort = () => notify?.();
        lifetime.addEventListener('abort', abort);
        try {
            let version = -1;
            while (!lifetime.aborted) {
                const snapshot = latest;
                if (snapshot.revision !== version) {
                    version = snapshot.revision;
                    yield snapshot;
                    if (isFinished(snapshot.state))
                        return;
                }
                if (latest.revision === version && !lifetime.aborted)
                    await new Promise(resolve => { notify = resolve; });
                notify = undefined;
            }
        }
        finally {
            unsubscribe();
            lifetime.removeEventListener('abort', abort);
        }
    }
    /** Only relevant Session lifecycle changes wake its observers. */
    sessionChanged(sessionId) {
        const id = this.sessions.get(sessionId);
        if (id)
            this.kick(id);
    }
    recover() {
        for (const row of this.options.ledger.list())
            if (row.kind === 'execution' && !isFinished(row.state)) {
                this.kick(row.id);
            }
    }
    kick(id) {
        if (this.options.signal.aborted || this.closed)
            return;
        const timer = this.retries.get(id);
        if (timer)
            clearTimeout(timer);
        this.retries.delete(id);
        if (this.flights.has(id)) {
            this.dirty.add(id);
            return;
        }
        const flight = Promise.resolve().then(() => this.reconcile(id)).catch(error => {
            if (this.options.signal.aborted || this.closed)
                return;
            // Transport, persistence and admission faults leave the actual outcome unknown.
            try {
                this.options.ledger.update(id, row => ({ ...row, observationError: nativeError(error) }));
            }
            catch (storageError) {
                this.options.log(`dispatch store unavailable for ${id}: ${nativeError(storageError)}`);
            }
            this.retry(id);
        }).finally(() => {
            this.flights.delete(id);
            if (this.dirty.delete(id))
                this.kick(id);
        });
        this.flights.set(id, flight);
    }
    retry(id, delay = this.options.retryMs ?? 30000) {
        if (this.options.signal.aborted || this.closed || this.retries.has(id))
            return;
        const timer = setTimeout(() => { this.retries.delete(id); this.kick(id); }, delay);
        timer.unref();
        this.retries.set(id, timer);
    }
    async reconcile(id) {
        const { ledger, native, signal } = this.options;
        signal.throwIfAborted();
        if (this.closed)
            return;
        let row = ledger.get(id);
        if (row?.kind !== 'execution' || isFinished(row.state))
            return;
        let sessionId = row.executionSessionId ?? row.sessionId;
        let snapshot = await native.observe(sessionId);
        signal.throwIfAborted();
        if (this.closed)
            return;
        row = ledger.get(id);
        let receipt = receiptOf(snapshot?.events ?? [], row.requestId, row.id);
        if (snapshot && snapshot.cwd !== row.work.cwd)
            throw new Error('Worker session belongs to another directory');
        if (receipt.otherInput && !receipt.accepted)
            throw new Error('Worker session contains unrelated input');
        if (receipt.accepted) {
            if (!row.admitted || row.state === 'submitted' || row.observationError) {
                row = ledger.update(id, current => ({ ...current, admitted: true, state: 'working', observationError: undefined }));
            }
            if (snapshot?.running) {
                if (row.cancelRequested && !receipt.otherInput)
                    await native.cancel(sessionId);
                this.retry(id, 120000);
                return;
            }
            if (receipt.ending === 'completed' && receipt.goalPhase !== 'active' && !receipt.queued) {
                const state = receipt.goalPhase === 'blocked' || receipt.goalPhase === 'paused' ? 'input_required' : 'completed';
                const artifacts = state === 'completed' ? await artifactEvidence(row.work.cwd, row.work.artifacts) : [];
                signal.throwIfAborted();
                ledger.update(id, current => ({ ...current, state, summary: receipt.summary, artifacts, observationError: undefined }));
                return;
            }
            if (receipt.ending === 'aborted' || receipt.ending === 'canceled' || receipt.canceled && !receipt.consumed) {
                ledger.update(id, current => ({ ...current, state: 'canceled', summary: receipt.summary, reason: receipt.ending ?? 'Cancelled before claim' }));
                return;
            }
            if (receipt.queued) {
                if (row.cancelRequested) {
                    if (receipt.otherInput)
                        throw new Error('Cancellation requires separate handling of unrelated session input');
                    await native.cancel(sessionId);
                }
                else
                    await native.resumePending(sessionId);
                this.retry(id);
                return;
            }
            if (row.cancelRequested && !receipt.otherInput && receipt.ending === 'interrupted') {
                await native.cancel(sessionId);
                const after = await native.observe(sessionId);
                if (after && !after.running && !receiptOf(after.events, row.requestId, row.id).queued) {
                    ledger.update(id, current => ({ ...current, state: 'canceled', reason: 'Native continuation cancelled', summary: receipt.summary }));
                }
                else
                    this.retry(id);
                return;
            }
            if (receipt.ending === 'blocked' || receipt.ending === 'interrupted' || receipt.ending === 'max-tokens' || receipt.goalPhase === 'active') {
                // A recovered crash closer or active goal is not evidence of success or cancellation.
                if (receipt.goalPhase !== 'active' && receipt.ending !== 'interrupted') {
                    ledger.update(id, current => ({ ...current, state: 'input_required', summary: receipt.summary, reason: receipt.ending }));
                }
                else {
                    ledger.update(id, current => ({ ...current, observationError: 'Execution awaits native continuation or reconciliation' }));
                    this.retry(id);
                }
                return;
            }
            if (receipt.ending) {
                ledger.update(id, current => ({ ...current, state: 'failed', reason: receipt.ending, summary: receipt.summary }));
            }
            else {
                // Accepted input may be parked on boot or blocked before a model step.
                ledger.update(id, current => ({ ...current, observationError: 'Accepted input has no definitive terminal event' }));
                this.retry(id);
            }
            return;
        }
        if (row.admitted)
            throw new Error('Previously accepted input is not currently observable');
        if (row.cancelRequested) {
            ledger.update(id, current => ({ ...current, state: 'canceled', reason: 'Cancelled before admission' }));
            return;
        }
        // Validate the configured directory again before any new admission.
        try {
            if ((await this.validate(row.work)).cwd !== row.work.cwd)
                throw new WorkInputError('Workspace identity changed');
        }
        catch (error) {
            if (!(error instanceof WorkInputError))
                throw error;
            ledger.update(id, current => ({ ...current, state: 'rejected', reason: error.message }));
            return;
        }
        signal.throwIfAborted();
        if (this.closed)
            return;
        row = ledger.get(id);
        if (row.cancelRequested) {
            this.kick(id);
            return;
        }
        if (!row.admitted) {
            const allowed = this.options.canAdmit ? this.options.canAdmit(row) : !row.principal.startsWith('steward:');
            if (!allowed) {
                ledger.update(id, current => ({ ...current, state: 'rejected', reason: 'Admission is no longer authorized' }));
                return;
            }
        }
        // Prepare never sends input. For an ACP engine a fresh Session may replace the staging Session.
        if (!row.executionSessionId) {
            sessionId = await native.prepare(row);
            signal.throwIfAborted();
            if (this.closed)
                return;
            row = ledger.update(id, current => ({ ...current, executionSessionId: sessionId }));
        }
        if (row.cancelRequested) {
            this.kick(id);
            return;
        }
        if (!row.admitted) {
            const allowed = this.options.canAdmit ? this.options.canAdmit(row) : !row.principal.startsWith('steward:');
            if (!allowed) {
                ledger.update(id, current => ({ ...current, state: 'rejected', reason: 'Admission is no longer authorized' }));
                return;
            }
        }
        if (this.closed)
            return;
        const isAuthorized = () => {
            try {
                const latest = ledger.get(id);
                if (latest?.kind !== 'execution')
                    return false;
                if (latest.cancelRequested || latest.state === 'canceled' || latest.state === 'rejected')
                    return false;
                if (latest.executionSessionId !== row.executionSessionId)
                    return false;
                if (!latest.admitted) {
                    const allowed = this.options.canAdmit ? this.options.canAdmit(latest) : !latest.principal.startsWith('steward:');
                    if (!allowed)
                        return false;
                }
                return true;
            }
            catch {
                return false;
            }
        };
        await native.prompt(row, isAuthorized);
        // The receipt (including a prompt that completed before the call returned) is read on the same identity.
        this.kick(id);
    }
    /** Append one follow-up input as a single write; callers retry by calling again after observing progress. */
    async append(principal, taskId, input) {
        const normalized = this.normalizeInput(input);
        return this.serial(taskId, () => this.appendInput(principal, taskId, normalized));
    }
    normalizeInput(input) {
        const validId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f\u007f]/u.test(value);
        if (!validId(input.inputId))
            throw new WorkInputError('Input identity is invalid');
        if (input.questionId !== undefined && !validId(input.questionId))
            throw new WorkInputError('Question identity is invalid');
        if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 100000)
            throw new WorkInputError('Input prompt is invalid');
        if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0)
            throw new WorkInputError('Expected revision is invalid');
        if (input.artifacts !== undefined) {
            if (!Array.isArray(input.artifacts) || input.artifacts.length > 16)
                throw new WorkInputError('Input artifacts are invalid');
            for (const artifact of input.artifacts) {
                if (typeof artifact !== 'string' || !artifact || artifact.length > 4096 || artifact.includes('\0'))
                    throw new WorkInputError('Input artifacts are invalid');
            }
        }
        if (input.previousRequestId !== undefined && !validId(input.previousRequestId))
            throw new WorkInputError('Previous request identity is invalid');
        if (input.retry !== undefined && typeof input.retry !== 'boolean')
            throw new WorkInputError('Retry option is invalid');
        if (input.isAuthorized !== undefined && typeof input.isAuthorized !== 'function')
            throw new WorkInputError('Authorization option is invalid');
        return {
            inputId: input.inputId,
            prompt: input.prompt.trim(),
            expectedRevision: input.expectedRevision,
            ...(input.questionId === undefined ? {} : { questionId: input.questionId }),
            ...(input.artifacts === undefined ? {} : { artifacts: [...new Set(input.artifacts)] }),
            ...(input.previousRequestId === undefined ? {} : { previousRequestId: input.previousRequestId }),
            ...(input.retry === undefined ? {} : { retry: input.retry }),
            ...(input.isAuthorized === undefined ? {} : { isAuthorized: input.isAuthorized }),
        };
    }
    serial(taskId, run) {
        const previous = this.inputChains.get(taskId) ?? Promise.resolve();
        const result = previous.then(run, run);
        const tail = result.then(() => { }, () => { });
        this.inputChains.set(taskId, tail);
        return result.finally(() => {
            if (this.inputChains.get(taskId) === tail)
                this.inputChains.delete(taskId);
        });
    }
    async appendInput(principal, taskId, input) {
        const { ledger, native } = this.options;
        let row = ledger.get(taskId);
        if (row?.kind !== 'execution' || row.principal !== principal)
            throw new Error('Task not found');
        const requestId = inputRequestId(taskId, input.inputId);
        const currentRow = () => {
            const current = ledger.get(taskId);
            return current?.kind === 'execution' ? current : row;
        };
        const outcome = (status, reason, extra = {}) => {
            const current = currentRow();
            return {
                status,
                inputId: input.inputId,
                requestId,
                taskRevision: current.revision,
                resultRevision: current.revision,
                ...(reason === undefined ? {} : { reason }),
                ...extra,
            };
        };
        if (input.expectedRevision !== row.revision)
            return outcome('conflict', 'revision');
        if (row.cancelRequested || row.state === 'canceled')
            return outcome('conflict', 'finished');
        const boundSession = row.executionSessionId;
        if (!boundSession) {
            if (isFinished(row.state))
                return outcome('conflict', 'session');
            return outcome('queued', 'session');
        }
        let snapshot;
        try {
            snapshot = await native.observe(boundSession);
        }
        catch {
            return outcome('unknown', 'observation');
        }
        if (!snapshot || snapshot.cwd !== row.work.cwd)
            return outcome('conflict', 'session');
        const content = encodeTaskInput(input);
        const existing = requestContent(snapshot.events, requestId, content);
        if (existing === 'conflict')
            return outcome('conflict', 'content');
        const latest = latestTurnRequestId(snapshot.events);
        const known = knownTaskInputs(snapshot.events, { taskId, requestId, questionId: input.questionId });
        const own = known.find(entry => entry.rpcId === requestId);
        if (own) {
            this.kick(taskId);
            return outcome('admitted', undefined, {
                stale: own.stale,
                ...(own.turn === undefined ? {} : { turn: own.turn }),
                ...(own.ending === undefined ? {} : { ending: own.ending }),
                ...(own.summary === undefined ? {} : { summary: own.summary }),
            });
        }
        if (existing === 'same')
            return outcome('conflict', 'content');
        if (hasQueuedWebInput(snapshot.events, taskId))
            return outcome('conflict', 'question');
        const previous = input.previousRequestId ?? row.requestId;
        const latestIsTaskInput = latest !== undefined && snapshot.events.some(e => e.type === 'user/message' &&
            e.data.source?.rpcId === latest && isAuthorizedTaskInput(e.data, taskId));
        const latestIsWeb = latest !== undefined && latest !== row.requestId && !latestIsTaskInput;
        const waiting = sessionWaiting(snapshot);
        if (input.questionId !== undefined) {
            const answered = known.find(entry => entry.rpcId !== requestId && entry.questionId === input.questionId && (entry.accepted || entry.consumed || entry.queued));
            if (answered)
                return outcome('conflict', 'question');
            if (waiting && latestIsWeb)
                return outcome('conflict', 'question');
            if (!waiting || latest !== previous) {
                if (previous === row.requestId && !row.admitted)
                    return outcome('queued', 'previous');
                return outcome('conflict', 'previous');
            }
        }
        else if (waiting) {
            return outcome('conflict', 'question');
        }
        if (previous === row.requestId) {
            if (!row.admitted)
                return outcome('queued', 'previous');
        }
        else {
            const prior = inspectTurn(snapshot, previous);
            if (prior.canceled || prior.state === 'canceled')
                return outcome('conflict', 'previous');
            if (!prior.accepted || !prior.consumed)
                return outcome('queued', 'previous');
        }
        if (snapshot.running || inboxSize(snapshot.events) > 0)
            return outcome('queued', 'busy');
        const current = currentRow();
        row = current;
        if (input.expectedRevision !== row.revision)
            return outcome('conflict', 'revision');
        if (row.cancelRequested || row.state === 'canceled')
            return outcome('conflict', 'finished');
        if (row.executionSessionId !== boundSession)
            return outcome('conflict', 'session');
        const isAuthorized = () => {
            try {
                const latest = ledger.get(taskId);
                if (latest?.kind !== 'execution' || latest.principal !== principal)
                    return false;
                if (latest.cancelRequested || latest.state === 'canceled')
                    return false;
                if (input.expectedRevision !== latest.revision)
                    return false;
                if (latest.executionSessionId !== boundSession)
                    return false;
                return input.isAuthorized ? input.isAuthorized() === true : true;
            }
            catch {
                return false;
            }
        };
        if (!isAuthorized())
            return outcome('conflict', 'unauthorized');
        if (!native.append)
            return outcome('unknown', 'delivery');
        const observedThrough = snapshot.events.reduce((latestSeq, event) => Math.max(latestSeq, event.seq), -1);
        try {
            await native.append(row, {
                requestId,
                content,
                isAuthorized,
                previousRequestId: previous,
                observedThrough,
                ...(input.questionId === undefined ? {} : { questionId: input.questionId }),
            });
        }
        catch (error) {
            const message = error instanceof Error ? error.message.toLowerCase() : '';
            if (error instanceof NativeInputError)
                return outcome('conflict', error.code);
            if (message.includes('unrelated input') || message.includes('owns the execution session'))
                return outcome('conflict', 'question');
            if (message.includes('busy'))
                return outcome('queued', 'busy');
            if (message.includes('unauthorized') || message.includes('no longer authorized'))
                return outcome('conflict', 'unauthorized');
            return outcome('unknown', 'delivery');
        }
        this.kick(taskId);
        let after;
        try {
            after = await native.observe(boundSession);
        }
        catch {
            return outcome('unknown', 'observation');
        }
        if (!after || after.cwd !== row.work.cwd)
            return outcome('unknown', 'observation');
        if (requestContent(after.events, requestId, content) === 'conflict')
            return outcome('conflict', 'content');
        const [receipt] = knownTaskInputs(after.events, { taskId, requestId });
        if (!receipt || !receipt.accepted)
            return outcome('unknown', 'observation');
        return outcome('admitted', undefined, {
            stale: receipt.stale,
            ...(receipt.turn === undefined ? {} : { turn: receipt.turn }),
            ...(receipt.ending === undefined ? {} : { ending: receipt.ending }),
            ...(receipt.summary === undefined ? {} : { summary: receipt.summary }),
        });
    }
    async close() {
        this.closed = true;
        this.unsubscribe();
        for (const timer of this.retries.values())
            clearTimeout(timer);
        this.retries.clear();
        await Promise.allSettled([...this.flights.values(), ...this.inputChains.values()]);
    }
}
function nativeError(error) {
    const code = error?.code;
    return typeof code === 'string' ? code.slice(0, 120) : error instanceof Error ? error.message.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').slice(0, 250) : 'Operation unavailable';
}
