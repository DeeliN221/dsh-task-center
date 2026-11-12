import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, open, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';

export const MAX_FOLLOWUP_TEXT = 3800;
const copy = value => structuredClone(value);
const valid = value => typeof value === 'string' && value.trim() !== '' && value.length <= 512;
const message = error => String(error?.message ?? error).slice(0, 500);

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
    await handle.sync(); await handle.close(); handle = undefined;
    await rename(temp, path);
    const directory = await open(dirname(path), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  } finally {
    if (handle) await handle.close();
    await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

/**
 * One active owner per statePath. getTask and rework MUST be synchronous board
 * capability calls. Board rework commits execution.rework.instructions before
 * returning; this durable marker closes the crash window between two stores.
 * Errors are visible and terminal: no automatic repeat of a refused delivery.
 */
export async function createFollowUpQueue({statePath, getTask, rework, now = Date.now, save = atomicSave}) {
  if (!statePath || typeof getTask !== 'function' || typeof rework !== 'function') throw new TypeError('statePath, getTask and synchronous rework are required');
  let state;
  try {
    state = JSON.parse(await readFile(statePath, 'utf8'));
    if (state?.version !== 1 || !Array.isArray(state.records) || state.records.some(row =>
      !valid(row?.id) || !valid(row.taskId) || !valid(row.initiatedBy) || typeof row.instructions !== 'string' || !valid(row.baselineExecutionId)
      || !['waiting', 'dispatching', 'dispatched', 'uncertain', 'failed'].includes(row.status))) {
      throw new Error('invalid follow-up state; refusing to reset delivery receipts');
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    state = {version: 1, records: []};
  }
  let closed = false, queue = Promise.resolve();
  const persist = () => save(statePath, state);
  const serialize = operation => {
    const next = queue.then(operation);
    queue = next.catch(() => {});
    return next;
  };
  const snapshot = () => {
    const counts = {waiting: 0, dispatching: 0, dispatched: 0, uncertain: 0, failed: 0};
    for (const row of state.records) if (row.status in counts) counts[row.status]++;
    return {counts, records: copy(state.records)};
  };
  const readTask = id => {
    const task = getTask(id);
    if (task?.then) throw new Error('getTask must be the synchronous board ledger read');
    return task;
  };
  const matching = (task, row) => task?.executions?.find(execution =>
    execution.rework?.instructions?.trim() === row.instructions && execution.initiatedBy === row.initiatedBy);
  async function acknowledge(row, execution) {
    Object.assign(row, {status: 'dispatched', executionId: execution.id, dispatchedAt: now(), lastError: undefined});
    await persist();
  }
  async function fail(row, error) {
    Object.assign(row, {status: 'failed', lastError: message(error), failedAt: now()});
    await persist();
  }
  return {
    snapshot,
    enqueue({id = randomUUID(), taskId, text, initiatedBy}) {
      return serialize(async () => {
        if (closed) throw new Error('follow-up queue is closed');
        if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(id || '') || !valid(taskId) || !valid(initiatedBy)) throw new Error('A valid request ID, task ID and supervisor session ID are required');
        if (typeof text !== 'string' || !text.trim() || text.trim().length > MAX_FOLLOWUP_TEXT) throw new Error(`Follow-up text must contain 1 to ${MAX_FOLLOWUP_TEXT} characters`);
        const cleaned = text.trim();
        const prior = state.records.find(row => row.id === id);
        if (prior) {
          if (prior.taskId !== taskId || prior.text !== cleaned || prior.initiatedBy !== initiatedBy) throw new Error('Follow-up request ID belongs to different input');
          return copy(prior);
        }
        const task = readTask(taskId);
        if (!task || task.archivedAt !== undefined) throw new Error('Task is missing or archived');
        const execution = task.executions?.at(-1);
        if (!valid(execution?.id)) throw new Error('Task has no execution to continue');
        const row = {id, taskId, text: cleaned, initiatedBy, status: 'waiting', createdAt: now(),
          baselineExecutionId: execution.id, instructions: `[dsh-supervisor-follow-up:${id}]\n${cleaned}`};
        state.records.push(row);
        try { await persist(); } catch (error) { state.records.pop(); throw error; }
        return copy(row);
      });
    },
    tick() {
      return serialize(async () => {
        if (closed) return snapshot();
        const occupied = new Set();
        for (const row of state.records) {
          if (closed) break;
          if (row.status === 'dispatched' || row.status === 'failed') continue;
          if (occupied.has(row.taskId)) continue;
          occupied.add(row.taskId);
          let task;
          try { task = readTask(row.taskId); }
          catch (error) {
            // An unavailable ledger cannot establish whether admission happened.
            if (row.lastError !== message(error)) { row.lastError = message(error); await persist(); }
            continue;
          }
          const admitted = matching(task, row);
          if (admitted) { await acknowledge(row, admitted); continue; }
          if (row.status === 'uncertain') continue; // Non-contract async adapter: never replay blindly.
          if (!task || task.archivedAt !== undefined) { await fail(row, 'Task was removed or archived before follow-up delivery'); continue; }
          if (!task.executions?.some(execution => execution.id === row.baselineExecutionId)) { await fail(row, 'Execution history changed; cannot safely establish follow-up admission'); continue; }
          if (task.executions.some(execution => execution.endedAt === undefined)) continue;
          if (!task.executions.some(execution => execution.endedAt !== undefined && valid(execution.sessionId))) { await fail(row, 'Task has no settled execution session to continue'); continue; }
          // Persist BEFORE calling the synchronous, commit-before-return board face.
          row.status = 'dispatching'; row.lastAttemptAt = now();
          await persist();
          let dispatchError, asyncResult = false;
          try {
            const result = rework(row.taskId, row.instructions, row.initiatedBy);
            if (result?.then) {
              asyncResult = true;
              Promise.resolve(result).catch(() => {});
            }
          } catch (error) { dispatchError = error; }
          let committed;
          try { committed = matching(readTask(row.taskId), row); }
          catch (error) { row.status = 'uncertain'; row.lastError = message(error); await persist(); continue; }
          if (committed) { await acknowledge(row, committed); continue; }
          if (asyncResult) {
            row.status = 'uncertain'; row.lastError = 'rework returned a Promise; admission cannot be safely replayed'; await persist();
          } else await fail(row, dispatchError || 'Board returned without a durable rework execution');
        }
        return snapshot();
      });
    },
    async close() { closed = true; await queue; },
  };
}
