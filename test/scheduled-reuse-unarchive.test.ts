import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';

// The vendored sources use parameter properties, which Node's strip-only mode cannot load.
const sourceRoot = new URL('../vendor/task-board/src/', import.meta.url).href;
const hook = registerHooks({ load(url, context, nextLoad) {
  if (!url.startsWith(sourceRoot) || !url.endsWith('.ts')) return nextLoad(url, context);
  return { format: 'module', shortCircuit: true, source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' }) };
} });
const { HostExecutionRunner } = await import('../vendor/task-board/src/host-runner.ts');
hook.deregister();

function fixture(scheduled: boolean) {
  const calls: { namespace: string; method: string; args: unknown }[] = [];
  const runner = new HostExecutionRunner({
    invoke: async (request) => {
      calls.push({ namespace: request.namespace, method: request.method, args: request.args });
      return {};
    },
  });
  const task = { id: 'card-1', title: 'Scheduled card', prompt: 'do the thing', createdAt: 1, updatedAt: 1 };
  return { runner, task, calls, scheduled };
}

test('a scheduled run lifts the archive on its reused session before prompting', async () => {
  const { runner, task, calls } = fixture(true);
  const sessionId = await runner.launch(task as never, { reuseSessionId: 'session-latest', scheduled: true });
  assert.equal(sessionId, 'session-latest');
  const unarchive = calls.findIndex(c => c.namespace === 'workspace' && c.method === 'unarchiveSession');
  const prompt = calls.findIndex(c => c.namespace === 'session' && c.method === 'prompt');
  assert.notEqual(unarchive, -1, 'scheduled reuse must unarchive first');
  assert.notEqual(prompt, -1, 'scheduled reuse must still prompt');
  assert.ok(unarchive < prompt, 'unarchive happens before the prompt');
  assert.deepEqual(calls[unarchive].args, { request: { sessionId: 'session-latest' } });
});

test('an ordinary run does not lift a manual archive', async () => {
  const { runner, task, calls } = fixture(false);
  await runner.launch(task as never, { reuseSessionId: 'session-latest' });
  assert.equal(calls.some(c => c.namespace === 'workspace' && c.method === 'unarchiveSession'), false);
  assert.equal(calls.some(c => c.namespace === 'session' && c.method === 'prompt'), true);
});
