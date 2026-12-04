import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { executionEfficiency, normalizeCheckpoint, normalizeNativeMetrics, selectRequestEvents, applyCheckpoint } from './efficiency.mjs';

const fixture = JSON.parse(await readFile(new URL('./fixtures/efficiency-replay.json', import.meta.url), 'utf8'));

test('脱敏回放区分模型、工具、外部等待并记录首次结构化产物和原生指标', () => {
  const events = [...fixture.events, {seq: 8, time: '2026-11-14T12:00:10.500Z', type: 'artifact/created', data: {artifact: {ref: 'artifact.json'}}}];
  const result = executionEfficiency(events, {projection: fixture.projection, observedAt: fixture.observedAt, now: Date.parse('2026-11-14T12:00:11.000Z'), reworkObserved: true, reworkCount: 1,
    checkpoint: {cursor: 8, stage: '验证', summary: '已写入阶段产物', artifacts: ['artifact.json'], startedAt: fixture.observedAt, nextAt: '2026-11-14T12:05:00.000Z', continuationSummary: '从验证阶段继续'} });
  assert.deepEqual(result.waits, {modelWaitMs: 4000, toolWaitMs: 3000, externalWaitMs: 3000});
  assert.equal(result.firstArtifactAt, '2026-11-14T12:00:10.500Z');
  assert.equal(result.reworkCount, 1);
  assert.equal(result.checkpoint.cursor, 8);
  assert.deepEqual(result.metrics.tokenUsage, {input: 120, output: 80});
  assert.equal(result.metricsFreshness, 'observed');
  assert.deepEqual(result.unknown, []);
});

test('只分析精确 request 窗口，旧任务和后续 queued turn 不污染结果', () => {
  const records = [
    {seq: 1, time: 1000, type: 'user/message', data: {source: {rpcId: 'old'}}},
    {seq: 2, time: 9000, type: 'assistant/message', data: {message: {content: [{type: 'text', text: 'old'}]}}},
    {seq: 3, time: 10000, type: 'turn/end', data: {}},
    {seq: 4, time: 11000, type: 'user/message', data: {source: {rpcId: 'target'}}},
    {seq: 5, time: 12000, type: 'assistant/message', data: {message: {content: [{type: 'text', text: 'target'}]}}},
    {seq: 6, time: 13000, type: 'turn/end', data: {}},
    {seq: 7, time: 14000, type: 'user/message', data: {source: {rpcId: 'later'}}},
  ];
  const selected = selectRequestEvents(records, 'target', 3);
  assert.deepEqual(selected.map(event => event.seq), [4, 5, 6]);
  assert.equal(executionEfficiency(selected, {now: 20000}).eventRange.firstSeq, 4);
});

test('缺失配对、自由文本和敏感投影字段保持 unknown 且不落盘', () => {
  const result = executionEfficiency([
    {seq: 1, time: 1000, type: 'user/message', data: {source: {rpcId: 'x'}}},
    {seq: 2, time: 2000, type: 'tool/end', data: {}},
    {seq: 3, time: 3000, type: 'assistant/message', data: {message: {content: [{type: 'text', text: 'artifact.json will be used'}]}}},
    {seq: 4, time: 4000, type: 'turn/end', data: {}},
  ], {projection: {values: {tokenUsage: {total: 3, prompt: 'secret'}, provider: 'private'}} , observedAt: 1000, now: 2000});
  assert.equal(result.firstArtifactAt, null);
  assert.ok(result.unknown.includes('toolWaitMs'));
  assert.ok(result.unknown.includes('externalWaitMs'));
  assert.deepEqual(result.metrics, {tokenUsage: {total: 3}});
});

test('多次 assistant 输出分别计时并扣除工具区间', () => {
  const result = executionEfficiency([
    {seq: 1, time: 0, type: 'user/message'},
    {seq: 2, time: 1000, type: 'assistant/message'},
    {seq: 3, time: 1000, type: 'tool/start'},
    {seq: 4, time: 3000, type: 'tool/end'},
    {seq: 5, time: 5000, type: 'assistant/message'},
    {seq: 6, time: 6000, type: 'turn/end'},
  ]);
  assert.deepEqual(result.waits, {modelWaitMs: 3000, toolWaitMs: 2000, externalWaitMs: null});
  assert.ok(result.unknown.includes('externalWaitMs'));
});

test('未配对或异常时间保持 unknown，不补零', () => {
  const result = executionEfficiency([
    {seq: 1, time: 1000, type: 'user/message'},
    {seq: 2, time: 900, type: 'assistant/message'},
    {seq: 3, time: 2000, type: 'tool/start'},
    {seq: 4, time: 3000, type: 'turn/end'},
  ]);
  assert.equal(result.waits.modelWaitMs, null);
  assert.equal(result.waits.toolWaitMs, null);
  assert.ok(result.unknown.includes('modelWaitMs'));
  assert.ok(result.unknown.includes('toolWaitMs'));
});

test('无返工元数据保持 unknown，检查点要求有效时间和单调 cursor', () => {
  const result = executionEfficiency([], {reworkCount: 0, reworkObserved: false});
  assert.equal(result.reworkCount, null);
  assert.ok(result.unknown.includes('reworkCount'));
  assert.equal(normalizeCheckpoint({cursor: 1, stage: 'x', summary: 'x', artifacts: [], startedAt: 'bad'}), null);
  assert.throws(() => applyCheckpoint({cursor: 2}, {cursor: 1, stage: 'x', summary: 'x', artifacts: []}));
  assert.equal(normalizeNativeMetrics({values: {tokenUsage: {total: 3}}}, 1000, 62001).freshness, 'unknown');
});
