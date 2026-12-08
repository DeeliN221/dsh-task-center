import { guard, writeJson } from '../modules/cron/routes.mjs';
import { createBoardDeltaLog } from './board-delta.mjs';
export const BOARD_EVENTS_PATH = '/plugins/dsh-task-center/board-events';
export const BOARD_DELTA_PATH = '/plugins/dsh-task-center/board-delta';
/** Comment-only keepalive; the browser reconnects on silence and this keeps the socket warm. */
const HEARTBEAT_MS = 15000;
/** The message of an unknown thrown value, as the log lines say it. */
function errorMessage(error) {
    return String(error?.message ?? error);
}
/**
 * A revision as a query string value.
 * @param value - the raw `since` parameter.
 * @returns the revision, or undefined when the value is not one.
 */
function revisionParam(value) {
    if (typeof value !== 'string' || !/^(?:0|[1-9][0-9]{0,15})$/.test(value))
        return undefined;
    const revision = Number(value);
    return Number.isSafeInteger(revision) ? revision : undefined;
}
/**
 * Register the delta read and the event stream on this plugin's own paths.
 *
 * The routes are registered once per mount and share one change log, so the
 * stream and the read always describe the same history. Every socket holds one
 * board subscription and is released on close, on error, and on dispose.
 * @param options - the registering context.
 * @param options.register - `(path, handler)` registering an exact route.
 * @param options.getBoard - resolves the live board service (may answer undefined).
 * @param options.getConnection - resolves the Host connection service for auth.
 * @param options.logger - receives transport warnings.
 * @returns `{dispose, log}` — the log is exposed for tests and diagnostics.
 */
export function registerBoardRoutes({ register, getBoard, getConnection, logger = () => { } }) {
    if (typeof register !== 'function')
        throw new TypeError('register is required');
    if (typeof getBoard !== 'function')
        throw new TypeError('getBoard is required');
    const log = createBoardDeltaLog({ limit: 64 });
    const streams = new Set();
    let release;
    const board = () => {
        try {
            const service = getBoard();
            return service !== null && typeof service === 'object' && typeof service.snapshot === 'function'
                ? service
                : undefined;
        }
        catch {
            return undefined;
        }
    };
    /** Observe the current document and publish a frame when it moved. */
    const publish = () => {
        const service = board();
        if (service === undefined)
            return undefined;
        let entry;
        try {
            entry = log.observe(service.snapshot());
        }
        catch (error) {
            logger(`board delta observation failed: ${errorMessage(error)}`);
            return undefined;
        }
        if (entry === undefined)
            return undefined;
        // Changed ids only: the announcement stays tiny, and the rows travel on the
        // delta read where the client asks for exactly the revision gap it has.
        const frame = JSON.stringify({ revision: entry.revision, etag: entry.etag,
            changed: entry.changed.map(task => task.id), removed: entry.removed });
        for (const stream of streams)
            stream.write(frame);
        return entry;
    };
    // Prime the log and keep it current for the whole mount: the stream and the
    // read answer from this one history.
    publish();
    const service = board();
    if (service !== undefined && typeof service.subscribe === 'function') {
        const unsubscribe = service.subscribe(() => {
            try {
                publish();
            }
            catch (error) {
                logger(`board delta publish failed: ${errorMessage(error)}`);
            }
        });
        if (typeof unsubscribe === 'function')
            release = unsubscribe;
    }
    const deltaHandler = (req, res, peer) => {
        if (req.method !== 'GET')
            return writeJson(res, 405, { ok: false, error: 'method-not-allowed' }, { allow: 'GET' });
        if (!guard(req, res, getConnection, peer))
            return;
        let since;
        try {
            since = new URL(req.url ?? '/', 'http://localhost').searchParams.get('since');
        }
        catch {
            since = null;
        }
        const revision = revisionParam(since);
        if (revision !== undefined) {
            const delta = log.since(revision);
            if (delta !== undefined)
                return writeJson(res, 200, { ok: true, ...delta }, { 'cache-control': 'no-store' });
        }
        // Unknown, unusable or prehistory revision: say so instead of answering a
        // partial document. The client then reads the state document, which is a
        // 304 when it is already current — the fallback is still a cheap round trip.
        return writeJson(res, 200, { ok: true, fallback: true, revision: log.revision ?? null }, { 'cache-control': 'no-store' });
    };
    const eventsHandler = (req, res, peer) => {
        if (req.method !== 'GET') {
            res.writeHead(405, { allow: 'GET' });
            res.end();
            return;
        }
        if (!guard(req, res, getConnection, peer))
            return;
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache',
            connection: 'keep-alive', 'x-accel-buffering': 'no' });
        let closed = false;
        let heartbeat;
        const stream = {
            write(frame) {
                if (closed || res.writableEnded || res.destroyed)
                    return;
                try {
                    res.write(`data: ${frame}\n\n`, error => {
                        if (error !== null && error !== undefined)
                            stream.close();
                    });
                }
                catch {
                    stream.close();
                }
            },
            close() {
                if (closed)
                    return;
                closed = true;
                streams.delete(stream);
                if (heartbeat !== undefined)
                    clearInterval(heartbeat);
                try {
                    res.destroy();
                }
                catch { /* the socket is already gone */ }
            },
        };
        streams.add(stream);
        heartbeat = setInterval(() => {
            if (closed || res.writableEnded || res.destroyed)
                return;
            try {
                res.write(': ping\n\n');
            }
            catch {
                stream.close();
            }
        }, HEARTBEAT_MS);
        heartbeat.unref?.();
        req.once('close', stream.close);
        res.once('close', stream.close);
        res.on('error', stream.close);
        // The first frame names the revision the Host serves right now, so a client
        // that just (re)connected learns whether it needs to read at all.
        const current = board();
        if (current !== undefined) {
            try {
                const snapshot = current.snapshot();
                stream.write(JSON.stringify({ revision: snapshot.revision, etag: log.since(snapshot.revision)?.etag,
                    changed: [], removed: [], hello: true }));
            }
            catch (error) {
                logger(`board delta hello frame failed: ${errorMessage(error)}`);
            }
        }
    };
    const disposers = [register(BOARD_EVENTS_PATH, eventsHandler), register(BOARD_DELTA_PATH, deltaHandler)];
    return {
        log,
        dispose() {
            for (const disposer of disposers.reverse())
                disposer?.();
            release?.();
            release = undefined;
            for (const stream of [...streams])
                stream.close();
        },
    };
}
