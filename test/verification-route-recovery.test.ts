import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import type { GoalVerificationGateDeps } from '../vendor/task-board/src/host/verification-gate.ts';
import type { ExecutionVerification, ModelCatalogView } from '../vendor/task-board/src/core/verification.ts';

// The vendored sources use parameter properties, which Node's strip-only mode cannot load.
const sourceRoot = new URL('../vendor/task-board/src/', import.meta.url).href;
const hook = registerHooks({ load(url, context, nextLoad) {
  if (!url.startsWith(sourceRoot) || !url.endsWith('.ts')) return nextLoad(url, context);
  return { format: 'module', shortCircuit: true, source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' }) };
} });
const { HostExecutionRunner } = await import('../vendor/task-board/src/host-runner.ts');
const { createGoalVerificationGate } = await import('../vendor/task-board/src/host/verification-gate.ts');
hook.deregister();

const route = { provider: 'judge-provider', model: 'judge-model' };
const catalog: ModelCatalogView = {
  default: route,
  groups: [{ id: route.provider, models: [{ id: route.model, reasoning: { efforts: [{ id: 'low' }], defaultEffort: 'low' } }] }],
};

const request = { name: 'update_goal', arguments: { action: 'complete' }, agent: { id: 'session-existing' }, signal: new AbortController().signal };

function gateFixture(verificationCatalog: GoalVerificationGateDeps['verificationCatalog'], llm?: GoalVerificationGateDeps['llm']) {
  const contract = { enabled: true, modelSource: 'inherit', requestedEffort: 'low', preset: 'coding', threshold: 0.9 } as const;
  let verification: ExecutionVerification = { contract, applicability: 'enforced', attempts: [] };
  const ledger = {
    findOpenExecutionBySession: () => ({ task: { id: 'card', title: 'Existing report', prompt: '' }, execution: { id: 'existing-run', sessionId: 'session-existing', verification } }),
    setVerification: (_task: string, _execution: string, next: ExecutionVerification) => { verification = next; return true; },
  } as unknown as GoalVerificationGateDeps['ledger'];
  const gate = createGoalVerificationGate({ ledger, verificationCatalog, llm, logger: { warn: () => {} } });
  return { gate, read: () => verification, reset: () => { verification = { ...verification, attempts: [] }; } };
}

test('catalog uses the current zero-argument endpoint and falls back only when unavailable', async () => {
  const calls: unknown[] = [];
  let mode = 'modern';
  const runner = new HostExecutionRunner({ invoke: async ({ namespace, method, args }) => {
    calls.push({ namespace, method, args });
    if (namespace === 'models' && mode === 'legacy') throw Object.assign(new Error('missing endpoint'), { code: 'gateway/invocation-unavailable' });
    if (mode === 'forbidden') throw Object.assign(new Error('permission denied'), { code: 'gateway/forbidden' });
    return catalog;
  } });
  assert.equal(await runner.modelCatalog(), catalog);
  assert.deepEqual(calls.splice(0), [{ namespace: 'models', method: 'catalog', args: {} }]);
  mode = 'legacy';
  assert.equal(await runner.modelCatalog(), catalog);
  assert.deepEqual(calls.splice(0), [{ namespace: 'models', method: 'catalog', args: {} }, { namespace: 'session', method: 'modelCatalog', args: {} }]);
  mode = 'forbidden';
  assert.equal(await runner.modelCatalog(), undefined);
  assert.deepEqual(calls, [{ namespace: 'models', method: 'catalog', args: {} }]);
});

test('an existing execution recovers its frozen inherited settings and still requires a judge', async () => {
  let available = false;
  let lookups = 0;
  const fixture = gateFixture(async () => { lookups++; return available ? catalog : undefined; });
  assert.equal((await fixture.gate(request))?.kind, 'deny');
  assert.equal(fixture.read().attempts.length, 1);
  available = true;
  const decisions = await Promise.all([fixture.gate(request), fixture.gate(request)]);
  assert.deepEqual(decisions.map(decision => decision?.kind), ['deny', 'deny']);
  assert.equal(lookups, 2);
  assert.deepEqual(fixture.read().contract.route, { ...route, reasoningEffort: 'low' });
  assert.equal(fixture.read().contract.threshold, 0.9);
  assert.deepEqual(fixture.read().attempts.map(attempt => attempt.stage), ['exception', 'exception']);
  await fixture.gate(request);
  assert.equal(lookups, 2);
  fixture.reset();
  await fixture.gate(request);
  assert.equal(lookups, 2);
  assert.equal(fixture.read().attempts.length, 1);
});

test('recovered route certifies the existing execution only after the judge passes it', async () => {
  let available = false;
  let calls = 0;
  type Runtime = NonNullable<ReturnType<NonNullable<GoalVerificationGateDeps['llm']>>>;
  const llm = {
    async *stream(options: { provider: string; model: string; reasoningEffort: string }) {
      assert.equal(options.provider, route.provider);
      assert.equal(options.model, route.model);
      assert.equal(options.reasoningEffort, 'low');
      const swapped = calls++ % 2 === 1;
      yield { type: 'text-delta', text: swapped
        ? '<score_A>T</score_A><score_B>A</score_B>'
        : '<score_A>A</score_A><score_B>T</score_B>' };
    },
  } as unknown as Runtime;
  const fixture = gateFixture(async () => available ? catalog : undefined, () => llm);
  assert.equal((await fixture.gate(request))?.kind, 'deny');
  assert.equal(calls, 0);
  available = true;
  assert.equal((await fixture.gate(request))?.kind, 'allow');
  assert.ok(calls > 0);
  assert.deepEqual(fixture.read().attempts.map(attempt => [attempt.stage, attempt.passed]), [['exception', false], ['quality', true]]);
  const callsAfterPass = calls;
  assert.equal((await fixture.gate(request))?.kind, 'allow');
  assert.equal(calls, callsAfterPass);
});

test('a reset during catalog lookup is not overwritten by the interrupted completion', async () => {
  let complete!: (catalog: ModelCatalogView) => void;
  const fixture = gateFixture(() => new Promise(resolve => { complete = resolve; }));
  const pending = fixture.gate(request);
  fixture.reset();
  complete(catalog);
  assert.equal((await pending)?.kind, 'deny');
  assert.equal(fixture.read().contract.route, undefined);
  assert.deepEqual(fixture.read().attempts, []);
});
