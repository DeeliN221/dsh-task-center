import { normalizeCheckpoint } from './efficiency.mjs';
const UNKNOWN = ['modelWaitMs', 'toolWaitMs', 'externalWaitMs', 'firstArtifactAt', 'reworkCount', 'checkpoint'];
const cloneEfficiency = (value) => structuredClone(value);
/** Read-only adapter for board/remote task observations; it never mutates task state. */
export function localExecutionObservation(task, execution, checkpoint = null) {
    const sourceEfficiency = execution?.efficiency ?? task?.efficiency;
    const efficiency = sourceEfficiency && typeof sourceEfficiency === 'object' ? cloneEfficiency(sourceEfficiency) : { version: 1 };
    const unknown = new Set(Array.isArray(efficiency.unknown) ? efficiency.unknown : []);
    const waits = efficiency.waits && typeof efficiency.waits === 'object' ? efficiency.waits : {};
    for (const field of ['modelWaitMs', 'toolWaitMs', 'externalWaitMs']) {
        if (waits[field] === null || waits[field] === undefined)
            unknown.add(field);
    }
    for (const field of ['firstArtifactAt', 'reworkCount']) {
        if (efficiency[field] === null || efficiency[field] === undefined)
            unknown.add(field);
    }
    const normalizedCheckpoint = normalizeCheckpoint(execution?.checkpoint || efficiency.checkpoint || checkpoint);
    if (normalizedCheckpoint) {
        efficiency.checkpoint = normalizedCheckpoint;
        unknown.delete('checkpoint');
    }
    else {
        efficiency.checkpoint = null;
        unknown.add('checkpoint');
    }
    efficiency.unknown = UNKNOWN.filter(field => unknown.has(field));
    const artifacts = Array.isArray(execution?.artifacts) ? execution.artifacts.filter(item => typeof item === 'string' && item.length <= 500).slice(0, 64) : null;
    const requestId = execution?.requestId || task?.requestId;
    return { efficiency, artifacts, binding: requestId && execution?.sessionId ? {
            requestId, executionId: execution.id, sessionId: execution.sessionId,
        } : null, source: 'task-center-execution-observation' };
}
/** The panel/status projection of one task; safe scalars only. */
export function renderTaskView(task, checkpoint = null, deviceName = 'home') {
    const execution = task.executions?.at(-1);
    const observed = localExecutionObservation(task, execution, checkpoint);
    return { id: task.id, title: task.title, status: task.observationError ? 'unknown' : task.status,
        error: task.observationError?.message, device: task.deviceId || deviceName,
        sessionId: execution?.sessionId, result: execution?.result, summary: execution?.summary?.text,
        startedAt: execution?.startedAt, endedAt: execution?.endedAt, executions: task.executions?.length || 0,
        efficiency: observed.efficiency, artifacts: observed.artifacts, binding: observed.binding };
}
