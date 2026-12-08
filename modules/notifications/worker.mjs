import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const script = fileURLToPath(new URL('./dsh_card_notify.py', import.meta.url));
const redact = (value) => String(value || '').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').slice(-2000);
/** One worker per plugin instance; Python's existing flock also fences old cron/reloads. */
export function createNotificationWorker({ config, getBoard, logger = () => { }, spawnProcess = spawn }) {
    let closed = false, timer, active, child, killTimer, timeoutTimer;
    let last = { startedAt: null, finishedAt: null, exit: null, error: null };
    const interval = Math.max(1000, Number(config.pollMs) || 3000);
    const timeout = Math.max(100, Number(config.timeoutMs) || 180000);
    function signalChild(signal) {
        if (!child)
            return;
        try {
            if (process.platform !== 'win32' && child.pid)
                process.kill(-child.pid, signal);
            else
                child.kill(signal);
        }
        catch {
            try {
                child.kill(signal);
            }
            catch { }
        }
    }
    function terminate() {
        signalChild('SIGTERM');
        if (!killTimer)
            killTimer = setTimeout(() => signalChild('SIGKILL'), 1000);
    }
    function tick() {
        if (closed || config.enabled === false)
            return Promise.resolve({ skipped: true });
        if (active)
            return active;
        active = (async () => {
            last = { ...last, startedAt: Date.now(), error: null };
            try {
                const board = await getBoard();
                if (closed)
                    return { skipped: true };
                const payload = JSON.stringify(board);
                return await new Promise(resolve => {
                    let settled = false, stderr = '', timedOut = false;
                    const finish = (exit, error) => {
                        if (settled)
                            return;
                        settled = true;
                        clearTimeout(timeoutTimer);
                        clearTimeout(killTimer);
                        killTimer = undefined;
                        child = undefined;
                        last = { ...last, finishedAt: Date.now(), exit, error: redact(error || (timedOut ? 'notification-worker-timeout' : exit !== 0 ? stderr || 'worker-failed' : '')) || null };
                        if (last.error)
                            logger(last.error);
                        resolve({ ...last });
                    };
                    const args = ['-B', script, '--board-stdin', '--routes', config.routesFile, '--state-file', config.statePath, '--session-root', config.sessionRoot];
                    if (config.dryRun === true)
                        args.push('--dry-run');
                    child = spawnProcess(config.pythonBinary || 'python3', args, { shell: false, detached: process.platform !== 'win32', stdio: ['pipe', 'ignore', 'pipe'] });
                    child.stderr.on('data', (data) => { stderr = (stderr + data).slice(-4000); });
                    child.stdin.on('error', () => { });
                    child.once('error', error => finish(null, error.message));
                    child.once('close', code => finish(code));
                    timeoutTimer = setTimeout(() => { timedOut = true; terminate(); }, timeout);
                    child.stdin.end(payload);
                });
            }
            catch (error) {
                // `catch` values are `unknown`: the notifier has always surfaced the raw
                // `.message` (including the throw for a non-object rejection), so the
                // access is kept verbatim instead of being reshaped.
                const message = redact(error.message);
                last = { ...last, finishedAt: Date.now(), exit: null, error: message };
                logger(message);
                return { ...last };
            }
        })().finally(() => { active = undefined; });
        return active;
    }
    async function snapshot() {
        let state = {}, stateError = null;
        try {
            state = JSON.parse(await readFile(config.statePath, 'utf8'));
        }
        catch (error) {
            if (error.code !== 'ENOENT')
                stateError = redact(error.message);
        }
        const pending = (Array.isArray(state.pending) ? state.pending : []);
        return { enabled: config.enabled !== false, running: !!active, dryRun: config.dryRun === true,
            pollMs: interval, statePath: config.statePath, routesFile: config.routesFile, ...last, stateError,
            counts: { seen: state.seen?.length || 0, pending: pending.length, delivered: Object.keys(state.delivered || {}).length,
                uncertain: pending.filter(row => row.inFlight).length }, pendingSince: state.pendingSince || null,
            pending: pending.map(row => ({ id: row.id, taskId: row.taskId, executionId: row.executionId, topic: row.topic,
                attempts: row.attempts || 0, uncertain: !!row.inFlight, lastError: redact(row.lastError) || null })) };
    }
    return { tick, snapshot, start() {
            if (closed || timer || config.enabled === false)
                return;
            void tick();
            timer = setInterval(() => { void tick(); }, interval);
            timer.unref?.();
        }, async close() {
            closed = true;
            clearInterval(timer);
            timer = undefined;
            terminate();
            await active;
            clearTimeout(killTimer);
            clearTimeout(timeoutTimer);
        } };
}
