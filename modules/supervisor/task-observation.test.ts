import test from 'node:test';
import assert from 'node:assert/strict';
import { localExecutionObservation, renderTaskView } from './task-observation.mjs';

test('remote task view exposes task efficiency and precise binding', () => {
  const result = renderTaskView({id: 'remote:work:req-1', title: 'remote', status: 'done', requestId: 'req-1', deviceId: 'work',
    efficiency: {version: 1, waits: {modelWaitMs: 10, toolWaitMs: 20, externalWaitMs: 30}, firstArtifactAt: null, reworkCount: null,
      unknown: ['firstArtifactAt', 'reworkCount', 'checkpoint']},
    executions: [{id: 'req-1', requestId: 'req-1', sessionId: 'session-1', startedAt: 1, endedAt: 2}]});
  assert.deepEqual(result.efficiency.waits, {modelWaitMs: 10, toolWaitMs: 20, externalWaitMs: 30});
  assert.deepEqual(result.binding, {requestId: 'req-1', executionId: 'req-1', sessionId: 'session-1'});
});

test('partial legacy efficiency records add unknown for every missing field', () => {
  const result = localExecutionObservation({}, {id: 'run-1', efficiency: {version: 1, unknown: []}});
  assert.deepEqual(result.efficiency.unknown, ['modelWaitMs', 'toolWaitMs', 'externalWaitMs', 'firstArtifactAt', 'reworkCount', 'checkpoint']);
});

test('checkpoint stays unknown without a coordination checkpoint mapping', () => {
  const result = localExecutionObservation({efficiency: {version: 1, waits: {modelWaitMs: 1, toolWaitMs: 2, externalWaitMs: 3}, firstArtifactAt: null, reworkCount: null}}, {id: 'run-1', sessionId: 'session-1'});
  assert.equal(result.efficiency.checkpoint, null);
  assert.ok(result.efficiency.unknown.includes('checkpoint'));
});
