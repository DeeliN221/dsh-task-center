import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { TaskState } from '@a2a-js/sdk';
import { ClientFactory, DefaultAgentCardResolver, JsonRpcTransportFactory } from '@a2a-js/sdk/client';
import { createA2AHandler, createPeerClient, taskOf } from './protocol.mjs';
import type { ExecutionRecord, ExecutionService, WorkerRoute } from './types.mjs';

const route: WorkerRoute = { id: 'worker-1', description: 'test worker', provider: 'local', model: 'test' };
const work = { prompt: 'Run the task', cwd: '/workspace', worker: route.id, artifacts: ['result.txt'] };

function record(id: string, extra: Partial<ExecutionRecord> = {}): ExecutionRecord {
  return {
    kind: 'execution',
    id,
    principal: 'alice',
    messageId: `message-${id}`,
    contextId: `context-${id}`,
    work,
    sessionId: `session-${id}`,
    requestId: `request-${id}`,
    route,
    state: 'submitted',
    admitted: true,
    cancelRequested: false,
    artifacts: [],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    revision: 1,
    ...extra,
  };
}

function makeService(): ExecutionService {
  const rows = new Map<string, ExecutionRecord>();
  const listeners = new Set<(row: ExecutionRecord) => void>();
  let nextId = 1;
  const publish = (row: ExecutionRecord) => {
    for (const listener of listeners) listener(row);
  };
  return {
    async submit(principal, messageId, contextId, submittedWork) {
      const id = `task-${nextId++}`;
      const row = record(id, {
        principal,
        messageId,
        contextId: contextId ?? `context-${id}`,
        work: submittedWork,
        state: submittedWork.prompt === 'finish without polling' ? 'completed' : 'submitted',
      });
      rows.set(id, row);
      return row;
    },
    get(principal, id) {
      const row = rows.get(id);
      return row?.principal === principal ? row : undefined;
    },
    list(principal) {
      return [...rows.values()].filter(row => row.principal === principal);
    },
    async cancel(principal, id) {
      const previous = rows.get(id);
      if (!previous || previous.principal !== principal) throw new Error('not found');
      const row = { ...previous, state: 'canceled' as const, updatedAt: previous.updatedAt + 1, revision: previous.revision + 1 };
      rows.set(id, row);
      publish(row);
      return row;
    },
    subscribe(principal, id, signal) {
      return (async function* () {
        const queue: ExecutionRecord[] = [];
        let wake: (() => void) | undefined;
        const enqueue = (row: ExecutionRecord) => {
          if (row.id !== id || row.principal !== principal) return;
          queue.push(row);
          wake?.();
        };
        listeners.add(enqueue);
        const initial = rows.get(id);
        if (initial?.principal === principal) queue.push(initial);
        const abort = () => wake?.();
        signal.addEventListener('abort', abort);
        try {
          while (!signal.aborted) {
            const row = queue.shift();
            if (row) {
              yield row;
              continue;
            }
            await new Promise<void>(resolve => { wake = resolve; });
            wake = undefined;
          }
        } finally {
          signal.removeEventListener('abort', abort);
          listeners.delete(enqueue);
        }
      })();
    },
  };
}

async function localServer(t: { after(callback: () => void): void }, service = makeService()) {
  const controller = new AbortController();
  let handlers: ReturnType<typeof createA2AHandler>;
  let origin = '';
  const server: Server = createServer((req, res) => {
    if (new URL(req.url ?? '/', origin).pathname === '/.well-known/agent-card.json') handlers.card(req, res);
    else handlers.rpc(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  origin = `http://127.0.0.1:${address.port}`;
  const endpoint = `${origin}/rpc`;
  handlers = createA2AHandler({
    service,
    name: 'Local execution',
    endpoint,
    workers: [route],
    defaultCwd: '/workspace',
    defaultWorker: route.id,
    authenticate: authorization => authorization === 'Bearer test-token' ? 'alice' : undefined,
    signal: controller.signal,
  });
  t.after(async () => {
    controller.abort();
    server.close();
    await once(server, 'close');
  });
  const authenticatedFetch: typeof fetch = (input, init) => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('Authorization', 'Bearer test-token');
    return fetch(input, { ...init, headers });
  };
  return { origin, endpoint, service, authenticatedFetch };
}

test('taskOf maps state and metadata, preserves summary and bounded file evidence', () => {
  const bytes = Buffer.from('safe file contents');
  const task = taskOf(record('task-1', {
    state: 'completed',
    summary: 'Finished successfully.',
    artifacts: [{
      path: 'result.txt',
      bytes: bytes.length,
      sha256: 'a'.repeat(64),
      base64: bytes.toString('base64'),
    }],
  }));
  assert.equal(task.status?.state, TaskState.TASK_STATE_COMPLETED);
  assert.equal(task.status?.message?.parts[0]?.content?.$case, 'text');
  assert.equal(task.metadata?.dsh.sessionId, 'session-task-1');
  assert.equal(task.metadata?.dsh.requestId, 'request-task-1');
  assert.equal(task.metadata?.dsh.revision, 1);
  assert.equal(task.metadata?.dsh.acceptance, 'awaiting_acceptance');
  assert.equal(task.artifacts[0].metadata?.sha256, 'a'.repeat(64));
  assert.equal(task.artifacts[0].parts[0].content?.$case, 'raw');
  assert.deepEqual(task.artifacts[0].parts[0].content?.$case === 'raw' ? task.artifacts[0].parts[0].content.value : undefined, bytes);
});

test('peer client discovers the card lazily and uses scoped send, get, cancel, and SSE snapshots', async t => {
  const server = await localServer(t);
  const peer = createPeerClient(server.endpoint, server.authenticatedFetch);
  const signal = new AbortController();
  const submitted = await peer.send('stable-message-id', work, signal.signal);
  assert.equal(submitted.status?.state, TaskState.TASK_STATE_SUBMITTED);
  assert.equal(submitted.history[0].messageId, 'stable-message-id');
  assert.equal(submitted.metadata?.dsh.accepted, true);
  assert.equal((await peer.get(submitted.id, signal.signal)).id, submitted.id);

  const updates = peer.subscribe(submitted.id, signal.signal)[Symbol.asyncIterator]();
  assert.equal((await updates.next()).value?.status?.state, TaskState.TASK_STATE_SUBMITTED);
  const nextSnapshot = updates.next();
  await new Promise(resolve => setImmediate(resolve));
  const canceled = await peer.cancel(submitted.id, signal.signal);
  assert.equal(canceled.status?.state, TaskState.TASK_STATE_CANCELED);
  assert.equal((await nextSnapshot).value?.status?.state, TaskState.TASK_STATE_CANCELED);
  await updates.return?.();
});

test('SDK list operations are bounded and requests are authenticated and versioned', async t => {
  const server = await localServer(t);
  const resolver = new DefaultAgentCardResolver({ fetchImpl: server.authenticatedFetch });
  const card = await resolver.resolve(server.endpoint, '/.well-known/agent-card.json');
  assert.equal(card.capabilities?.streaming, true);
  assert.equal(card.capabilities?.pushNotifications, false);
  assert.equal(card.securitySchemes.httpBearer?.scheme?.$case, 'httpAuthSecurityScheme');
  const client = await new ClientFactory({
    transports: [new JsonRpcTransportFactory({ fetchImpl: server.authenticatedFetch })],
    cardResolver: resolver,
  }).createFromAgentCard(card);
  const request = await fetch(server.endpoint, {
    method: 'POST',
    headers: { Authorization: 'Bearer test-token', 'A2A-Version': '1.0', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ListTasks', params: { pageSize: 500 } }),
  });
  assert.equal(request.status, 200);
  const response = await request.json() as { result: { pageSize: number; tasks: unknown[] } };
  assert.equal(response.result.pageSize, 20);
  assert.deepEqual(response.result.tasks, []);

  const badVersion = await fetch(server.endpoint, {
    method: 'POST',
    headers: { Authorization: 'Bearer test-token', 'A2A-Version': '0.3', 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal((await badVersion.json() as { error: { code: number } }).error.code, -32009);

  const unauthenticated = await fetch(server.endpoint, {
    method: 'POST',
    headers: { 'A2A-Version': '1.0', 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(unauthenticated.status, 401);

  const listed = await client.listTasks({
    tenant: '',
    contextId: '',
    status: TaskState.TASK_STATE_UNSPECIFIED,
    pageSize: 10,
    pageToken: '',
    historyLength: 0,
    statusTimestampAfter: undefined,
    includeArtifacts: false,
  }, { signal: new AbortController().signal });
  assert.deepEqual(listed.tasks, []);

  const waited = await client.sendMessage({
    message: {
      messageId: 'waited-message',
      contextId: '',
      taskId: '',
      role: 1,
      parts: [{ content: { $case: 'text', value: 'finish without polling' }, metadata: undefined, filename: '', mediaType: 'text/plain' }],
      metadata: undefined,
      extensions: [],
      referenceTaskIds: [],
    },
    configuration: { acceptedOutputModes: [], taskPushNotificationConfig: undefined, returnImmediately: false },
    metadata: undefined,
    tenant: '',
  });
  assert.equal('status' in waited ? waited.status?.state : undefined, TaskState.TASK_STATE_COMPLETED);
});
