import { createHash } from 'node:crypto';
/** Native observation only. Delivery ticks never await this single-flight sampler. */
export function createLocalSessionSampler({ load, intervalMs = 15000, timeoutMs = 12000, now = Date.now, schedule = setTimeout, cancel = (timer) => clearTimeout(timer), formatError = (error) => String(error?.message ?? error).slice(0, 500) }) {
    let items = [], observedAt = null, lastAttemptAt = null, error = '', flight, closed = false;
    const snapshot = () => ({ items, observation: { source: 'native session/list', observedAt, lastAttemptAt, error,
            stale: observedAt === null || !!error || now() - Date.parse(observedAt) >= intervalMs * 2,
            sampling: !!flight, intervalMs } });
    function sample() {
        if (closed)
            return Promise.resolve(false);
        if (flight)
            return flight.wait;
        const entry = { controller: new AbortController(), expired: false };
        entry.wait = new Promise(resolve => { entry.resolve = resolve; });
        flight = entry;
        lastAttemptAt = new Date(now()).toISOString();
        entry.timer = schedule(() => {
            if (closed || flight !== entry)
                return;
            entry.expired = true;
            error = 'Local session observation timed out';
            entry.controller.abort();
            entry.resolve(false);
            // Retain single-flight ownership until load really settles, even if it ignores abort.
        }, timeoutMs);
        entry.timer?.unref?.();
        Promise.resolve().then(() => closed ? undefined : load(entry.controller.signal)).then(result => {
            if (closed || entry.expired)
                return;
            const listed = result;
            if (!Array.isArray(listed?.items))
                throw new Error('Native session list returned invalid items');
            items = listed.items;
            observedAt = new Date(now()).toISOString();
            error = '';
            entry.success = true;
        }).catch(reason => {
            if (!closed && !entry.expired)
                error = formatError(reason);
        }).finally(() => {
            cancel(entry.timer);
            if (flight === entry)
                flight = undefined;
            entry.resolve(!!entry.success);
        });
        return entry.wait;
    }
    return { sample, snapshot, close() {
            if (closed)
                return;
            closed = true;
            if (flight) {
                cancel(flight.timer);
                flight.controller.abort();
                flight.resolve(false);
            }
        } };
}
export const PANEL_SECTIONS = Object.freeze(['tasks', 'sessions', 'devices', 'remoteSessions', 'notifications', 'followups']);
const array = (value) => Array.isArray(value) ? value : [];
const text = (value, max = 200) => typeof value === 'string' ? value.slice(0, max) : undefined;
const time = (value) => typeof value === 'string' ? value.slice(0, 64) : Number.isFinite(value) ? value : undefined;
const errorText = (value) => text(typeof value === 'string' ? value : value?.message, 500);
const fieldOf = (value) => value !== null && typeof value === 'object' ? value : undefined;
const efficiency = (row) => {
    const source = fieldOf(row?.efficiency);
    if (!source)
        return { efficiency: undefined, binding: undefined };
    const waits = fieldOf(source.waits) || {};
    const fields = ['modelWaitMs', 'toolWaitMs', 'externalWaitMs'];
    const safeWaits = {};
    for (const key of fields) {
        const value = waits[key];
        if (value === null || (typeof value === 'number' && Number.isFinite(value)))
            safeWaits[key] = value;
    }
    const unknown = array(source.unknown).filter((key) => typeof key === 'string' && key.length <= 64).slice(0, 16);
    return { efficiency: { version: Number.isSafeInteger(source.version) ? source.version : 1, waits: safeWaits,
            firstArtifactAt: typeof source.firstArtifactAt === 'string' ? source.firstArtifactAt.slice(0, 64) : null,
            reworkCount: source.reworkCount === null || Number.isSafeInteger(source.reworkCount) ? source.reworkCount ?? null : null,
            checkpoint: null, unknown }, binding: fieldOf(row.binding) ? {
            requestId: text(fieldOf(row.binding)?.requestId, 256), executionId: text(fieldOf(row.binding)?.executionId, 256), sessionId: text(fieldOf(row.binding)?.sessionId, 256)
        } : undefined };
};
const session = (row) => ({ sessionId: text(row.sessionId || row.id), title: text(row.title || fieldOf(row.projections)?.values?.title),
    running: typeof row.running === 'boolean' ? row.running : undefined, status: text(row.status, 64),
    updatedAt: time(row.updatedAt), startedAt: time(row.startedAt), endedAt: time(row.endedAt) });
const times = (row) => ({ createdAt: time(row.createdAt), startedAt: time(row.startedAt), endedAt: time(row.endedAt) });
/**
 * Sessions a panel table may list. The host's own conversation list hides
 * subagent children (`origin === 'subagent'`, at any depth) and the blank
 * "new session" placeholder before it renders, so a table fed straight from
 * `session/list` has to apply the same rule — otherwise every delegated child
 * becomes its own row and one dispatch reads as a burst of new conversations.
 * An item that cannot be classified is dropped rather than guessed visible.
 */
export const panelSessions = (items) => array(items).filter((row) => {
    if (row === null || typeof row !== 'object')
        return false;
    const entry = row;
    return entry.origin !== 'subagent' && (typeof entry.parentSessionId !== 'string' || entry.parentSessionId === '')
        && entry.blank !== true;
});
/** Strict query schema: no filesystem paths or arbitrary section names. */
export function parsePanelQuery(url) {
    const params = new URL(url, 'http://supervisor.invalid').searchParams;
    for (const key of params.keys()) {
        if (!['section', 'page', 'limit', 'device', 'id'].includes(key) || params.getAll(key).length !== 1)
            throw new Error('Invalid panel query');
    }
    const section = params.get('section') ?? 'all';
    if (section !== 'all' && !PANEL_SECTIONS.includes(section))
        throw new Error('Invalid panel section');
    if (params.has('id')) {
        const id = params.get('id') ?? '';
        if (!['followups', 'notifications'].includes(section) || !id.trim() || id.length > 200 || /\p{Cc}/u.test(id)
            || ['page', 'limit', 'device'].some(key => params.has(key)))
            throw new Error('Invalid panel detail query');
        return { section, id };
    }
    const integer = (key, fallback, max) => {
        const value = params.get(key);
        if (value === null)
            return fallback;
        if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > max)
            throw new Error(`Invalid panel ${key}`);
        return Number(value);
    };
    const device = params.get('device');
    if (device !== null && (section !== 'remoteSessions' || !/^[A-Za-z0-9_-]{1,64}$/.test(device)))
        throw new Error('Invalid panel device');
    return { section, page: integer('page', 1, 100000), limit: integer('limit', 20, 50), ...(device === null ? {} : { device }) };
}
const localObservation = (state) => ({ source: text(state.localSessionsObservation?.source, 64) || 'native session/list',
    observedAt: time(state.localSessionsObservation?.observedAt) ?? null,
    stale: state.localSessionsObservation ? !!state.localSessionsObservation.stale : true,
    error: errorText(state.localSessionsObservation?.error) || '' });
/** Explicit scalar allowlists: never serialize native projections or delivery payloads. */
export function panelSummary(state) {
    const devices = array(fieldOf(state.devices)?.devices ?? state.devices);
    const sections = {
        tasks: array(state.tasks).map(raw => {
            const row = raw;
            return { id: text(row.id), title: text(row.title), status: text(row.status, 64),
                device: text(row.device), sessionId: text(row.sessionId), result: text(row.result, 64),
                executions: Number.isSafeInteger(row.executions) ? row.executions : 0, ...times(row), ...efficiency(row) };
        }),
        sessions: array(state.sessions).map(raw => session(raw)),
        devices: devices.map(raw => {
            const row = raw;
            const listError = fieldOf(row.listError);
            return { id: text(row.id || row.deviceId || row.device), label: text(row.label || row.device || row.id),
                online: typeof row.online === 'boolean' ? row.online : undefined, status: text(row.status, 64),
                authFailed: row.authFailed === true ? true : undefined,
                sessionsAvailable: typeof row.sessionsAvailable === 'boolean' ? row.sessionsAvailable : undefined,
                listState: text(row.listState, 32), lastSuccessfulListAt: time(row.lastSuccessfulListAt),
                listError: listError ? { code: text(listError.code, 64), message: errorText(listError), at: time(listError.at) } : undefined,
                error: errorText(row.error), workspaceRoots: array(row.workspaceRoots).filter((root) => typeof root === 'string'),
                sessionCount: Number.isInteger(row.sessionCount) ? row.sessionCount : array(row.sessions || row.items).length };
        }),
        remoteSessions: devices.flatMap(raw => {
            const row = raw;
            return array(row.sessions || row.items).map(item => ({
                device: text(row.id || row.deviceId || row.device), ...session(item)
            }));
        }),
        notifications: array(fieldOf(state.notifications)?.records).slice().reverse().map(raw => {
            const row = raw;
            return { id: text(row.id), taskId: text(row.taskId),
                title: text(row.title), result: text(row.result, 64), chat: { status: text(fieldOf(row.chat)?.status, 64) },
                push: { status: text(fieldOf(row.push)?.status, 64) }, ...times(row) };
        }),
        followups: array(fieldOf(state.followups)?.records).slice().reverse().map(raw => {
            const row = raw;
            return { id: text(row.id), taskId: text(row.taskId),
                text: text(row.text, 300), status: text(row.status, 64), lastError: errorText(row.lastError), ...times(row),
                dispatchedAt: time(row.dispatchedAt), failedAt: time(row.failedAt) };
        }),
    };
    return { device: text(state.device), automaticNotifications: !!state.automaticNotifications,
        pushEnabled: !!state.pushEnabled, error: errorText(state.error), localSessionsObservation: localObservation(state),
        counts: Object.fromEntries(PANEL_SECTIONS.map(key => [key, sections[key].length])), sections };
}
const fullText = (value) => typeof value === 'string' ? value : undefined;
/**
 * One record as the detail view shows it.
 *
 * The summary state a panel poll reads carries delivery state but not the
 * composed payload, so the surface asks the record's owner for the complete
 * row by id and passes it in here; which fields the view exposes is still
 * decided by the allowlists below, never by the record's own shape.
 * @param state - the (possibly summary) panel state.
 * @param section - the section the record belongs to.
 * @param id - the record id.
 * @param complete - the full record when the caller could resolve one.
 * @returns the projected detail, or undefined when the record does not exist.
 */
export function panelDetail(state, section, id, complete) {
    const row = (complete ?? array(fieldOf(state[section])?.records).find(entry => entry.id === id));
    if (!row)
        return undefined;
    const common = { id: text(row.id), taskId: text(row.taskId), ...times(row) };
    const execution = fieldOf(row.execution);
    const observation = { sessionId: text(row.sessionId), executionId: text(row.executionId), reason: text(row.reason, 500), action: text(row.action, 500),
        acceptance: 'not-assessed', started: execution?.started === true, turnEnded: execution?.turnEnded === true, terminationConfirmed: execution?.terminationConfirmed === true };
    if (section === 'followups')
        return { ...common, ...observation, text: fullText(row.text), status: text(row.status, 64),
            lastError: fullText(row.lastError), dispatchedAt: time(row.dispatchedAt), failedAt: time(row.failedAt) };
    const channel = (value) => {
        const entry = fieldOf(value);
        return { status: text(entry?.status, 64), lastError: fullText(entry?.lastError),
            acceptedAt: time(entry?.acceptedAt), confirmedAt: time(entry?.confirmedAt), action: text(entry?.action, 500) };
    };
    return { ...common, deliveryStatus: text(row.deliveryStatus, 64), deliveryReason: text(row.deliveryReason, 500), acceptance: 'not-assessed', terminationConfirmed: row.terminationConfirmed === true, title: fullText(row.title), result: text(row.result, 64), message: fullText(row.message),
        summary: fullText(row.summary), error: fullText(row.error), chat: channel(row.chat), push: channel(row.push) };
}
/** Cache bounded serialized pages. Only successful local source time is semantic; tick times stay in headers. */
export function createPanelHandler({ getState, getRecord, requestRejection, allowedDevices = [] }) {
    const deviceIds = new Set(allowedDevices);
    let semantic = '', revision = '', summary;
    const pages = new Map();
    return (req, res, peer) => {
        if (req.method !== 'GET') {
            res.writeHead(405, { allow: 'GET' });
            res.end();
            return;
        }
        const rejection = requestRejection(req, peer);
        if (rejection) {
            res.writeHead(rejection);
            res.end();
            return;
        }
        let query;
        try {
            // The HTTP server always sets `url`; the shape stays narrow so a test seam can omit it.
            query = parsePanelQuery(req.url);
            if (query.device !== undefined && !deviceIds.has(query.device))
                throw new Error('Device is not configured');
        }
        catch {
            res.writeHead(400, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
            res.end(JSON.stringify({ error: 'Invalid panel query' }));
            return;
        }
        const state = getState();
        let cached;
        const store = (key, body, semantic) => {
            const value = { body, semantic, etag: `"${createHash('sha256').update(body).digest('hex')}"` };
            if (pages.size >= 8)
                pages.delete(pages.keys().next().value);
            pages.set(key, value);
            return value;
        };
        if (query.id !== undefined) {
            // The full row is resolved by id on demand: the state behind a poll is a
            // summary, and cloning every receipt to answer one detail would undo it.
            const complete = typeof getRecord === 'function' ? getRecord(query.section, query.id) : undefined;
            const detail = panelDetail(state, query.section, query.id, complete);
            if (!detail) {
                res.writeHead(404, { 'cache-control': 'no-store' });
                res.end();
                return;
            }
            const data = { device: text(state.device), section: query.section, localSessionsObservation: localObservation(state), detail };
            const encoded = JSON.stringify(data);
            const key = JSON.stringify(['detail', query.section, query.id]);
            cached = pages.get(key);
            if (!cached || cached.semantic !== encoded) {
                const revision = createHash('sha256').update(encoded).digest('hex');
                cached = store(key, JSON.stringify({ version: 1, revision, ...data }), encoded);
            }
        }
        else {
            const next = panelSummary(state);
            const encoded = JSON.stringify(next);
            if (encoded !== semantic) {
                semantic = encoded;
                summary = next;
                revision = createHash('sha256').update(encoded).digest('hex');
                pages.clear();
            }
            // parsePanelQuery always answers a page and a limit on the summary branch.
            const page = query.page, limit = query.limit;
            const key = `${query.section}:${page}:${limit}:${query.device || ''}`;
            cached = pages.get(key);
            if (!cached) {
                const selected = query.section === 'all' ? PANEL_SECTIONS : [query.section];
                const doc = summary;
                const sections = Object.fromEntries(selected.map(name => {
                    const items = query.device === undefined ? doc.sections[name]
                        : doc.sections[name].filter(row => row.device === query.device);
                    return [name, { items: items.slice((page - 1) * limit, page * limit),
                            total: items.length, page, limit, pages: Math.ceil(items.length / limit),
                            ...(query.device === undefined ? {} : { device: query.device }) }];
                }));
                const { sections: _sections, ...meta } = doc;
                cached = store(key, JSON.stringify({ version: 1, revision, ...meta, sections }));
            }
        }
        const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-cache',
            etag: cached.etag, ...(state.refreshedAt ? { 'x-supervisor-sampled-at': String(state.refreshedAt) } : {}),
            ...(state.localSessionsObservation ? {
                'x-supervisor-local-sessions-stale': String(!!state.localSessionsObservation.stale),
                ...(state.localSessionsObservation.observedAt ? { 'x-supervisor-local-sessions-observed-at': String(state.localSessionsObservation.observedAt) } : {}),
            } : {}) };
        const condition = req.headers?.['if-none-match'];
        const matches = typeof condition === 'string' && condition.split(',').some(value => {
            const tag = value.trim();
            return tag === '*' || tag.replace(/^W\//, '') === cached?.etag;
        });
        res.writeHead(matches ? 304 : 200, headers);
        res.end(matches ? undefined : cached.body);
    };
}
