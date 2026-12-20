import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { openWorkLedger } from '../modules/dispatch/ledger.mjs';
import { ExecutionController, NativeInputError } from '../modules/dispatch/execution.mjs';
import { createNativeExecutor, CallbackDeferred } from '../modules/dispatch/native.mjs';
import { inputRequestId, encodeTaskInput, inspectTurn, knownTaskInputs, hasQueuedWebInput, sessionWaiting, latestTurnRequestId } from '../modules/dispatch/continuation.mjs';

const worker = {id: 'local', description: 'Test worker', provider: 'fixture', model: 'test', reasoningEffort: 'high'};

async function eventually(condition: () => boolean, label: string, timeout = 3000) {
  const until = Date.now() + timeout;
  while (!condition()) {
    if (Date.now() > until) assert.fail(`Timed out waiting for ${label}`);
    await delay(5);
  }
}

const seqEvent = (events: unknown[], type: string, data: unknown) => {
  events.push({type, data, seq: events.length + 1});
};
const webMessage = (rpcId?: string) => ({source: {kind: 'user', ...(rpcId === undefined ? {} : {rpcId})}, content: [{type: 'text', text: 'web'}]});
const startTurn = (events: unknown[], turn: number, rpcId: string, text = 'run') => {
  seqEvent(events, 'turn/start', {turn});
  seqEvent(events, 'user/message', {turn, source: {kind: 'user', rpcId}, content: [{type: 'text', text}]});
};
const finishTurn = (events: unknown[], turn: number, kind: string, text = 'done') => {
  seqEvent(events, 'assistant/message', {turn, message: {content: [{type: 'text', text}]}});
  seqEvent(events, 'turn/end', {turn, reason: {kind}});
};

function fixture(options: {
  events?: unknown[]; header?: Record<string, unknown>; active?: boolean; withAgent?: boolean;
  flush?: boolean; inherited?: number; storedInherited?: number; stored?: Map<string, {session: Record<string, unknown>; events: unknown[]}>;
  readEvents?: (events: unknown[]) => Promise<unknown[]>; invoke?: (method: string, request: Record<string, unknown>, namespace?: string) => Promise<unknown>;
} = {}) {
  const events = options.events ?? [];
  const header = options.header ?? {id: 'sid', cwd: '/work'};
  const active = options.active ?? true;
  const stored = options.stored ?? new Map([['sid', {session: header, events}]]);
  const session = active ? {
    id: 'sid', header, events,
    ...(options.inherited === undefined ? {} : {inheritedEventCount: options.inherited}),
    readEvents: options.readEvents ?? (async () => events),
    snapshotEvents: () => events,
    append() {},
  } : undefined;
  const agent = active && (options.withAgent ?? true) ? {id: 'sid', session, status: 'idle', model: {select() {}}, followup() {}} : undefined;
  const sessions = new Map<string, unknown>();
  if (session) sessions.set('sid', session);
  const agents = new Map<string, unknown>();
  if (agent) agents.set('sid', agent);
  const calls: {method: string; request: Record<string, unknown>; namespace?: string}[] = [];
  const ctx = {
    sessions: {get: (id: string) => sessions.get(id), flush: async () => options.flush ?? true},
    agents: {get: (id: string) => agents.get(id)},
    sessionQuery: {readSession: async (id: string) => {
      const entry = stored.get(id);
      if (!entry) { const error = new Error('not found') as Error & {code?: string}; error.code = 'SESSION_QUERY_SESSION_NOT_FOUND'; throw error; }
      return {session: entry.session, events: entry.events, ...(options.storedInherited === undefined ? {} : {inheritedEventCount: options.storedInherited})};
    }},
    workspaceRegistry: {
      archivedSessionIds: [] as string[],
      resolveByPath: async (_path: string): Promise<{id: string; path: string} | undefined> => undefined,
    },
    llm: {resolveCallConfig: async () => ({})},
    get: () => undefined,
  };
  const invoke = async (method: string, request: Record<string, unknown>, namespace?: string) => {
    calls.push({method, request, ...(namespace === undefined ? {} : {namespace})});
    if (options.invoke) return options.invoke(method, request, namespace);
    return {accepted: true, sessionId: request.sessionId ?? request.childSessionId};
  };
  const native = createNativeExecutor(ctx, invoke) as ReturnType<typeof createNativeExecutor> & {deliverCallback(row: any, text: string): Promise<void>};
  return {native, ctx, calls, events, stored, agent, session};
}

const rowFor = (requestId = 'req', sid = 'sid') => ({id: 'task', executionSessionId: sid, work: {prompt: 'run', cwd: '/work', worker: 'local', artifacts: []}, requestId} as any);

test('new dispatch sessions use the exact registered workspace and keep unregistered directories ungrouped', async () => {
  for (const registered of [true, false]) {
    let created = false;
    const f = fixture({stored: new Map(), invoke: async (method, request) => {
      assert.equal(method, 'create');
      assert.deepEqual(request, {sessionId: 'sid', agentPreset: 'review', ...(registered ? {workspaceId: 'repo'} : {cwd: '/work'})});
      created = true;
      return {sessionId: 'sid'};
    }});
    const getSession = f.ctx.sessions.get;
    f.ctx.sessions.get = id => created ? getSession(id) : undefined;
    let lookups = 0;
    f.ctx.workspaceRegistry.resolveByPath = async path => {
      assert.equal(path, '/work');
      lookups++;
      return registered ? {id: 'repo', path} : undefined;
    };
    const row = {...rowFor(), sessionId: 'sid', route: {...worker, agentPreset: 'review'}};
    assert.equal(await f.native.prepare(row), 'sid');
    assert.equal(await f.native.prepare(row), 'sid');
    assert.equal(lookups, 1);
    assert.equal(f.calls.length, 1);
  }
});

test('a changed directory or failed lookup cannot create an ungrouped replacement', async () => {
  const f = fixture({active: false, stored: new Map()});
  const row = {...rowFor(), sessionId: 'sid', route: worker};
  f.ctx.workspaceRegistry.resolveByPath = async () => ({id: 'other', path: '/elsewhere'});
  await assert.rejects(() => f.native.prepare(row), /directory changed/);
  f.ctx.workspaceRegistry.resolveByPath = async () => { throw new Error('lookup failed'); };
  await assert.rejects(() => f.native.prepare(row), /lookup failed/);
  assert.equal(f.calls.length, 0);
});

test('native observe validates identity, slices inherited events and enforces durability', async () => {
  const ok = fixture({events: [{type: 'x', data: {}, seq: 1}, {type: 'y', data: {}, seq: 2}], inherited: 1, header: {id: 'sid', cwd: '/work', origin: 'subagent'}});
  const observed = await ok.native.observe('sid');
  assert.equal(observed?.cwd, '/work');
  assert.equal(observed?.events.length, 1);
  assert.equal(observed?.events[0]?.type, 'y');
  assert.equal(observed?.running, false);

  const badActive = fixture({header: {id: 'other', cwd: '/work'}});
  await assert.rejects(() => badActive.native.observe('sid'), /identity does not match/);

  const badQuery = fixture({active: false, stored: new Map([['sid', {session: {id: 'other', cwd: '/work'}, events: []}]])});
  await assert.rejects(() => badQuery.native.observe('sid'), /identity does not match/);

  const queryInherited = fixture({active: false, events: [{type: 'a', data: {}, seq: 1}, {type: 'b', data: {}, seq: 2}], storedInherited: 1});
  const queried = await queryInherited.native.observe('sid');
  assert.equal(queried?.events.length, 1);
  assert.equal(queried?.events[0]?.type, 'b');

  const noFlush = fixture({flush: false});
  await assert.rejects(() => noFlush.native.observe('sid'), /did not confirm durability/);

  const missing = fixture({active: false, stored: new Map()});
  assert.equal(await missing.native.observe('sid'), null);
});

test('native append rejects subagent origin and callback restores a subagent receipt idempotently', async () => {
  const origin = fixture({header: {id: 'sid', cwd: '/work', origin: 'subagent'}});
  await assert.rejects(() => origin.native.append(rowFor('req'), {requestId: 'req-next', content: encodeTaskInput({inputId: 'i1', prompt: 'next'}), previousRequestId: 'req'}), /origin is not supported/);
  assert.equal(origin.calls.length, 0);

  const childEvents: unknown[] = [];
  const parentEvents: unknown[] = [];
  const stored = new Map([
    ['sid', {session: {id: 'sid', cwd: '/work', origin: 'subagent', parentSession: 'par'}, events: childEvents}],
    ['par', {session: {id: 'par', cwd: '/work'}, events: parentEvents}],
  ]);
  const created = fixture({active: false, stored, invoke: async (_method, request) => {
    const id = String(request.childSessionId);
    const entry = stored.get(id);
    assert.ok(entry);
    seqEvent(entry.events, 'user/message', {source: {kind: 'user', rpcId: request.requestId}, content: request.content});
    return {accepted: true, sessionId: id};
  }});
  const row = {id: 'dispatch-1', ownerSessionId: 'sid'} as any;
  await created.native.deliverCallback(row, 'result');
  assert.equal(created.calls.length, 1);
  assert.equal(created.calls[0]?.method, 'prompt');
  assert.equal(created.calls[0]?.namespace, 'subagents');
  assert.equal(created.calls[0]?.request.childSessionId, 'sid');
  assert.equal(created.calls[0]?.request.delivery, 'queue');
  await created.native.deliverCallback(row, 'result');
  assert.equal(created.calls.length, 1);

  const orphan = fixture({active: false, stored: new Map([['sid', {session: {id: 'sid', origin: 'subagent'}, events: []}]])});
  await assert.rejects(() => orphan.native.deliverCallback({id: 'd2', ownerSessionId: 'sid'}, 'x'), (error: unknown) => error instanceof CallbackDeferred);

  const archivedChild = fixture({active: false, stored, events: []});
  archivedChild.ctx.workspaceRegistry.archivedSessionIds.push('sid');
  await assert.rejects(() => archivedChild.native.deliverCallback({id: 'd3', ownerSessionId: 'sid'}, 'x'), (error: unknown) => error instanceof CallbackDeferred);

  const archivedParent = fixture({active: false, stored: new Map([
    ['sid', {session: {id: 'sid', origin: 'subagent', parentSession: 'par'}, events: []}],
    ['par', {session: {id: 'par'}, events: []}],
  ])});
  archivedParent.ctx.workspaceRegistry.archivedSessionIds.push('par');
  await assert.rejects(() => archivedParent.native.deliverCallback({id: 'd4', ownerSessionId: 'sid'}, 'x'), (error: unknown) => error instanceof CallbackDeferred);

  const cycle = fixture({active: false, stored: new Map([
    ['sid', {session: {id: 'sid', origin: 'subagent', parentSession: 'par'}, events: []}],
    ['par', {session: {id: 'par', origin: 'subagent', parentSession: 'sid'}, events: []}],
  ])});
  await assert.rejects(() => cycle.native.deliverCallback({id: 'd5', ownerSessionId: 'sid'}, 'x'), (error: unknown) => error instanceof CallbackDeferred);
});

test('native append enforces the observation window, races and waiting-question rules', async () => {
  const completed: unknown[] = [];
  startTurn(completed, 1, 'req');
  finishTurn(completed, 1, 'completed');
  const webSeq = completed.length + 1;
  seqEvent(completed, 'user/message', {...webMessage('web-1'), turn: 2});
  const observed = fixture({events: completed});
  const next = {requestId: 'steward-input-i1', content: encodeTaskInput({inputId: 'i1', prompt: 'next'})};
  await assert.rejects(() => observed.native.append(rowFor('req'), {...next, observedThrough: webSeq - 1}), (error: unknown) => error instanceof NativeInputError && error.code === 'question');
  assert.equal(observed.calls.length, 0);
  await observed.native.append(rowFor('req'), {...next, observedThrough: completed.length});
  assert.equal(observed.calls.length, 1);

  const racedEvents: unknown[] = [];
  startTurn(racedEvents, 1, 'req');
  finishTurn(racedEvents, 1, 'completed');
  let reads = 0;
  const raced = fixture({events: racedEvents, readEvents: async () => {
    reads += 1;
    return reads === 3 ? [...racedEvents, {type: 'user/message', data: {source: {kind: 'user'}, content: []}, seq: racedEvents.length + 1}] : racedEvents;
  }});
  await assert.rejects(() => raced.native.append(rowFor('req'), next), /unrelated input owns/);
  assert.equal(raced.calls.length, 0);

  const queued: unknown[] = [{type: 'agent/inbox/spliced', data: {target: 'agent', start: 0, removedCount: 0, inserted: [webMessage('webq')]}, seq: 1}];
  const queuedNative = fixture({events: queued});
  await assert.rejects(() => queuedNative.native.append(rowFor('req'), next), /unrelated input owns/);
  assert.equal(queuedNative.calls.length, 0);

  const waiting: unknown[] = [];
  startTurn(waiting, 1, 'prev');
  seqEvent(waiting, 'turn/end', {turn: 1, reason: {kind: 'blocked'}});
  const waitingNative = fixture({events: waiting});
  await assert.rejects(() => waitingNative.native.append(rowFor('req'), next), (error: unknown) => error instanceof NativeInputError && error.code === 'question');
  await waitingNative.native.append(rowFor('req'), {...next, previousRequestId: 'prev', questionId: 'q1'});
  assert.equal(waitingNative.calls.length, 1);

  const staleWaiting: unknown[] = [];
  startTurn(staleWaiting, 1, 'old');
  seqEvent(staleWaiting, 'turn/end', {turn: 1, reason: {kind: 'blocked'}});
  startTurn(staleWaiting, 2, 'prev');
  seqEvent(staleWaiting, 'turn/end', {turn: 2, reason: {kind: 'blocked'}});
  await assert.rejects(() => fixture({events: staleWaiting}).native.append(rowFor('req'), {...next, previousRequestId: 'old', questionId: 'q1'}), (error: unknown) => error instanceof NativeInputError && error.code === 'question');

  const completedPrior: unknown[] = [];
  startTurn(completedPrior, 1, 'req');
  finishTurn(completedPrior, 1, 'completed');
  const completedNative = fixture({events: completedPrior});
  await assert.rejects(() => completedNative.native.append(rowFor('req'), {...next, previousRequestId: 'req', questionId: 'q1'}), (error: unknown) => error instanceof NativeInputError && error.code === 'previous');

  const canceledPrior: unknown[] = [];
  startTurn(canceledPrior, 1, 'prev');
  seqEvent(canceledPrior, 'turn/end', {turn: 1, reason: {kind: 'canceled'}});
  await assert.rejects(() => fixture({events: canceledPrior}).native.append(rowFor('req'), {...next, previousRequestId: 'prev'}), (error: unknown) => error instanceof NativeInputError && error.code === 'previous');

  const own = encodeTaskInput({inputId: 'i2', prompt: 'same'});
  const ownEvents: unknown[] = [];
  startTurn(ownEvents, 1, next.requestId, own);
  const ownNative = fixture({events: ownEvents});
  await ownNative.native.append(rowFor('req'), {...next, requestId: next.requestId, content: own});
  await assert.rejects(ownNative.native.append(rowFor('req'), {...next, content: 'different'}), {code: 'content'});
  assert.equal(ownNative.calls.length, 0);
  const inbox: unknown[] = [];
  seqEvent(inbox, 'agent/inbox/spliced', {inserted: [webMessage(next.requestId)]});
  const race = fixture({events: inbox});
  await assert.rejects(race.native.append(rowFor('req'), {...next, content: own}), {code: 'content'});
  assert.equal(race.calls.length, 0);

  const busy: unknown[] = [];
  seqEvent(busy, 'agent/inbox/spliced', {target: 'agent', start: 0, removedCount: 0, inserted: [{source: {kind: 'user', rpcId: inputRequestId('task', 'i0')}, content: [{type: 'text', text: encodeTaskInput({inputId: 'i0', prompt: 'queued'})}]}]});
  await assert.rejects(() => fixture({events: busy}).native.append(rowFor('req'), {...next, content: encodeTaskInput({inputId: 'i1', prompt: 'next'})}), /busy/);

  const wrongDir = fixture({events: []});
  wrongDir.session!.header.cwd = '/elsewhere';
  await assert.rejects(() => wrongDir.native.append(rowFor('req'), next), /directory changed/);

  const running = fixture({events: [], withAgent: true});
  running.agent!.status = 'working';
  await assert.rejects(() => running.native.append(rowFor('req'), next), /busy/);
});

test('native append and prompt require an explicit true authorization result', async () => {
  const baseEvents: unknown[] = [];
  startTurn(baseEvents, 1, 'req');
  finishTurn(baseEvents, 1, 'completed');
  const next = {requestId: 'steward-input-i1', content: encodeTaskInput({inputId: 'i1', prompt: 'next'})};
  for (const check of [() => 1, () => undefined, () => { throw new Error('revoked'); }]) {
    const native = fixture({events: baseEvents});
    await assert.rejects(() => native.native.append(rowFor('req'), {...next, isAuthorized: check as () => boolean}), /authorized/i);
    assert.equal(native.calls.length, 0);
  }
  const allowed = fixture({events: baseEvents});
  let checks = 0;
  await allowed.native.append(rowFor('req'), {...next, isAuthorized: () => { checks += 1; return true; }});
  assert.equal(allowed.calls.length, 1);
  assert.equal(checks, 1);

  for (const check of [() => 1, () => undefined, () => { throw new Error('revoked'); }]) {
    const native = fixture({events: []});
    await assert.rejects(() => native.native.prompt(rowFor('req'), check as () => boolean), /no longer authorized/);
    assert.equal(native.calls.length, 0);
  }
  const promptNative = fixture({events: []});
  await promptNative.native.prompt(rowFor('req'), () => true);
  assert.equal(promptNative.calls.length, 1);
  assert.equal(promptNative.calls[0]?.request.requestId, 'req');
});

function executorFixture(t: any, options: {autoFinish?: boolean; appendError?: Error; observeError?: Error; withAppend?: boolean; promptOther?: boolean; promptNoOwn?: boolean; cancelFinishes?: boolean; canAdmit?: (row: any) => boolean; observeOverride?: (state: any) => any} = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'continuation-test-')));
  const lifetime = new AbortController();
  const ledger = openWorkLedger(dir);
  const events: unknown[] = [];
  const session = {running: false, prepared: false, cwd: dir, events, turn: 0};
  const calls = {prompts: 0, appends: 0, cancels: 0, observe: 0, promptAuth: undefined as undefined | (() => boolean)};
  const appends: any[] = [];
  const begin = (requestId: string, text: string) => {
    session.running = true;
    session.turn += 1;
    startTurn(session.events, session.turn, requestId, text);
  };
  const finish = (kind = 'completed') => {
    finishTurn(session.events, session.turn, kind);
    session.running = false;
  };
  const native: any = {
    async observe() {
      calls.observe += 1;
      if (options.observeError) throw options.observeError;
      if (!session.prepared) return null;
      if (options.observeOverride) return options.observeOverride(session);
      return {cwd: session.cwd, events: session.events, running: session.running};
    },
    async prepare() {
      session.prepared = true;
      return 'sid-1';
    },
    async prompt(row: any, isAuthorized?: () => boolean) {
      calls.prompts += 1;
      calls.promptAuth = isAuthorized;
      assert.equal(isAuthorized?.(), true);
      if (options.promptNoOwn) {
        session.running = true;
        session.turn += 1;
        seqEvent(session.events, 'user/message', {...webMessage('web-x'), turn: session.turn});
      } else {
        begin(row.requestId, row.work.prompt);
      }
      if (options.promptOther) {
        seqEvent(session.events, 'user/message', {...webMessage('web-x'), turn: session.turn});
      }
      if (options.autoFinish !== false && !options.promptNoOwn) finish('completed');
    },
    async cancel() {
      calls.cancels += 1;
      if (options.cancelFinishes) finish('canceled');
    },
  };
  if (options.withAppend !== false) {
    native.append = async (row: any, input: any) => {
      calls.appends += 1;
      appends.push({row, input});
      assert.equal(input.isAuthorized?.(), true);
      if (options.appendError) throw options.appendError;
      begin(input.requestId, input.content);
      finish('completed');
    };
  }
  const controller = new ExecutionController({ledger, native, roots: [dir], workers: [worker], signal: lifetime.signal, log: () => {}, retryMs: 5, ...(options.canAdmit ? {canAdmit: options.canAdmit} : {})});
  t.after(async () => { lifetime.abort(); await controller.close(); rmSync(dir, {recursive: true, force: true}); });
  const work = {prompt: 'run it', cwd: dir, worker: 'local', artifacts: []};
  const submit = () => controller.submit('owner', 'msg-1', 'ctx-1', work);
  const current = (id: string) => ledger.get(id);
  const append = (id: string, extra: Record<string, unknown> = {}) => controller.append('owner', id, {inputId: 'i1', prompt: 'next', expectedRevision: current(id).revision, retry: false, ...extra});
  return {dir, lifetime, ledger, controller, native, session, calls, appends, work, submit, current, append};
}

test('execution append covers idempotency, conflicts and structured native failures', async t => {
  const f = executorFixture(t);
  const submitted = await f.submit();
  const id = submitted.id;
  await eventually(() => f.current(id)?.state === 'completed', 'initial completion');
  const first = await f.append(id);
  assert.equal(first.status, 'admitted');
  assert.equal(first.inputId, 'i1');
  assert.equal(first.requestId, inputRequestId(id, 'i1'));
  assert.equal(f.calls.appends, 1);
  assert.equal(f.appends[0]?.input.previousRequestId, submitted.requestId);

  const same = await f.append(id);
  assert.equal(same.status, 'admitted');
  assert.equal(f.calls.appends, 1);
  const artifacts = await f.append(id, {inputId: 'i2', prompt: 'with artifacts', artifacts: []});
  assert.equal(artifacts.status, 'admitted');
  const sameArtifacts = await f.append(id, {inputId: 'i2', prompt: 'with artifacts', artifacts: []});
  assert.equal(sameArtifacts.status, 'admitted');
  assert.equal(f.calls.appends, 2);
  const changed = await f.append(id, {inputId: 'i2', prompt: 'different'});
  assert.equal(changed.status, 'conflict');
  assert.equal(changed.reason, 'content');
  assert.equal(f.calls.appends, 2);
  const stale = await f.append(id, {expectedRevision: f.current(id).revision + 1});
  assert.equal(stale.status, 'conflict');
  assert.equal(stale.reason, 'revision');

  const parallel = await Promise.all([f.append(id, {inputId: 'i3', prompt: 'parallel'}), f.append(id, {inputId: 'i3', prompt: 'parallel'})]);
  assert.deepEqual(parallel.map(outcome => outcome.status), ['admitted', 'admitted']);
  assert.equal(f.calls.appends, 3);

  const unauthorized = await f.append(id, {inputId: 'i4', prompt: 'auth', isAuthorized: () => 1});
  assert.equal(unauthorized.status, 'conflict');
  assert.equal(unauthorized.reason, 'unauthorized');
  assert.equal(f.calls.appends, 3);
});

test('a mismatched message cannot claim a follow-up id before or during append', async t => {
  for (const before of [true, false]) {
    const f = executorFixture(t);
    const {id} = await f.submit();
    await eventually(() => f.current(id)?.state === 'completed', 'completion');
    const occupy = () => seqEvent(f.session.events, 'user/message', webMessage(inputRequestId(id, 'i1')));
    if (before) occupy();
    else f.native.append = async () => { f.calls.appends++; occupy(); };
    const outcome = await f.append(id);
    assert.equal(outcome.status, 'conflict');
    assert.equal(outcome.reason, 'content');
    assert.equal(f.calls.appends, before ? 0 : 1);
  }
});

test('execution append maps NativeInputError by type and retries only on a new outer call', async t => {
  for (const code of ['previous', 'question'] as const) {
    const f = executorFixture(t, {appendError: new NativeInputError(code, 'opaque wording')});
    const submitted = await f.submit();
    await eventually(() => f.current(submitted.id)?.state === 'completed', 'completion');
    const outcome = await f.append(submitted.id);
    assert.equal(outcome.status, 'conflict');
    assert.equal(outcome.reason, code);
    assert.equal(f.calls.appends, 1);
  }
  const legacy = executorFixture(t, {appendError: new Error('An unrelated turn owns the execution session')});
  const legacySubmitted = await legacy.submit();
  await eventually(() => legacy.current(legacySubmitted.id)?.state === 'completed', 'legacy completion');
  const legacyOutcome = await legacy.append(legacySubmitted.id);
  assert.equal(legacyOutcome.status, 'conflict');
  assert.equal(legacyOutcome.reason, 'question');
  assert.equal(legacy.calls.appends, 1);

  const delivery = executorFixture(t, {appendError: new Error('lost acknowledgement')});
  const deliverySubmitted = await delivery.submit();
  await eventually(() => delivery.current(deliverySubmitted.id)?.state === 'completed', 'delivery completion');
  const deliveryOutcome = await delivery.append(deliverySubmitted.id, {retry: true});
  assert.equal(deliveryOutcome.status, 'unknown');
  assert.equal(deliveryOutcome.reason, 'delivery');
  assert.equal(delivery.calls.appends, 1);
  await delay(30);
  assert.equal(delivery.calls.appends, 1);
  const retried = await delivery.append(deliverySubmitted.id, {retry: true});
  assert.equal(retried.status, 'unknown');
  assert.equal(delivery.calls.appends, 2);

  const observation = executorFixture(t, {autoFinish: false});
  const observationSubmitted = await observation.submit();
  await eventually(() => observation.calls.prompts === 1, 'observation prompt');
  observation.native.observe = async () => { throw new Error('offline'); };
  const outcome = await observation.controller.append('owner', observationSubmitted.id, {inputId: 'i9', prompt: 'next', expectedRevision: observation.current(observationSubmitted.id).revision});
  assert.equal(outcome.status, 'unknown');
  assert.equal(outcome.reason, 'observation');

  const missingAppend = executorFixture(t, {withAppend: false});
  const missingSubmitted = await missingAppend.submit();
  await eventually(() => missingAppend.current(missingSubmitted.id)?.state === 'completed', 'missing append completion');
  const missingOutcome = await missingAppend.append(missingSubmitted.id, {inputId: 'i5', prompt: 'next'});
  assert.equal(missingOutcome.status, 'unknown');
  assert.equal(missingOutcome.reason, 'delivery');
});

test('execution appends conflict when the session directory changes or the task is canceled', async t => {
  const changed = executorFixture(t, {autoFinish: false});
  const submitted = await changed.submit();
  await eventually(() => changed.calls.prompts === 1, 'changed cwd prompt');
  changed.session.cwd = changed.session.cwd + '/moved';
  const outcome = await changed.controller.append('owner', submitted.id, {inputId: 'i1', prompt: 'next', expectedRevision: changed.current(submitted.id).revision});
  assert.equal(outcome.status, 'conflict');
  assert.equal(outcome.reason, 'session');

  const canceled = executorFixture(t, {autoFinish: false, cancelFinishes: true});
  const row = await canceled.submit();
  await eventually(() => canceled.calls.prompts === 1, 'prompt');
  await canceled.controller.cancel('owner', row.id);
  await eventually(() => canceled.calls.cancels === 1, 'cancel call');
  canceled.controller.sessionChanged('sid-1');
  await eventually(() => canceled.current(row.id)?.state === 'canceled', 'canceled');
  const finishedOutcome = await canceled.append(row.id, {inputId: 'i1', prompt: 'next', expectedRevision: canceled.current(row.id).revision});
  assert.equal(finishedOutcome.status, 'conflict');
  assert.equal(finishedOutcome.reason, 'finished');
});

test('reconcile preserves unrelated queued input and applies terminal states', async t => {
  const protectedInput = executorFixture(t, {promptOther: true, autoFinish: false});
  const protectedRow = await protectedInput.submit();
  await eventually(() => protectedInput.current(protectedRow.id)?.admitted === true, 'admitted');
  await protectedInput.controller.cancel('owner', protectedRow.id);
  await delay(30);
  assert.equal(protectedInput.calls.cancels, 0);
  assert.equal(protectedInput.current(protectedRow.id)?.state, 'working');

  const unrelated = executorFixture(t, {promptNoOwn: true, autoFinish: false});
  const unrelatedRow = await unrelated.submit();
  await eventually(() => typeof unrelated.current(unrelatedRow.id)?.observationError === 'string', 'observation error');
  assert.match(unrelated.current(unrelatedRow.id)?.observationError ?? '', /unrelated/i);
  assert.equal(unrelated.current(unrelatedRow.id)?.admitted, false);

  const blocked = executorFixture(t, {autoFinish: false});
  const blockedRow = await blocked.submit();
  await eventually(() => blocked.calls.prompts === 1, 'blocked prompt');
  blocked.session.running = false;
  seqEvent(blocked.session.events, 'turn/end', {turn: blocked.session.turn, reason: {kind: 'blocked'}});
  blocked.controller.sessionChanged('sid-1');
  await eventually(() => blocked.current(blockedRow.id)?.state === 'input_required', 'input required');
  assert.equal(blocked.current(blockedRow.id)?.reason, 'blocked');

  const failed = executorFixture(t, {autoFinish: false});
  const failedRow = await failed.submit();
  await eventually(() => failed.calls.prompts === 1, 'failed prompt');
  failed.session.running = false;
  finishTurn(failed.session.events, failed.session.turn, 'failed');
  failed.controller.sessionChanged('sid-1');
  await eventually(() => failed.current(failedRow.id)?.state === 'failed', 'failed');
  assert.equal(failed.current(failedRow.id)?.reason, 'failed');

  const summary = executorFixture(t);
  const summaryRow = await summary.submit();
  await eventually(() => summary.current(summaryRow.id)?.state === 'completed', 'summary completed');
  assert.equal(summary.current(summaryRow.id)?.summary, 'done');
});

test('execution admission guard and controller close stop further native work', async t => {
  let allowed = true;
  const guarded = executorFixture(t, {autoFinish: false, canAdmit: () => allowed});
  const row = await guarded.submit();
  await eventually(() => guarded.calls.prompts === 1, 'guarded prompt');
  assert.equal(row.state, 'submitted');
  const denied = executorFixture(t, {canAdmit: () => false});
  const deniedRow = await denied.submit();
  await eventually(() => denied.current(deniedRow.id)?.state === 'rejected', 'rejected admission');
  assert.equal(denied.calls.prompts, 0);
  assert.equal(denied.current(deniedRow.id)?.reason, 'Admission is no longer authorized');

  const closed = executorFixture(t, {autoFinish: false});
  const closedRow = await closed.submit();
  await eventually(() => closed.calls.prompts === 1, 'closed prompt');
  await closed.controller.close();
  const before = closed.calls.observe;
  closed.controller.sessionChanged('sid-1');
  closed.controller.recover();
  await closed.controller.cancel('owner', closedRow.id);
  await delay(20);
  assert.equal(closed.calls.observe, before);
});

test('continuation helpers round-trip task input and classify waiting turns', () => {
  const id = inputRequestId('task-1', 'input-1');
  assert.equal(id, inputRequestId('task-1', 'input-1'));
  assert.ok(id.startsWith('steward-input-'));
  const encoded = encodeTaskInput({inputId: 'input-1', prompt: 'hello', questionId: 'q1', artifacts: ['a.txt'], previousRequestId: 'must-not-ser' as any});
  assert.ok(!encoded.includes('must-not-ser'));
  const events: unknown[] = [];
  startTurn(events, 1, 'prev');
  seqEvent(events, 'turn/end', {turn: 1, reason: {kind: 'blocked'}});
  assert.equal(sessionWaiting({cwd: '/work', events, running: false} as any), true);
  assert.equal(latestTurnRequestId(events as any), 'prev');
  assert.equal(inspectTurn({cwd: '/work', events, running: false} as any, 'prev').state, 'input_required');
  assert.equal(knownTaskInputs(events as any).length, 0);
  const ownEvents: unknown[] = [];
  startTurn(ownEvents, 1, id, encoded);
  assert.equal(knownTaskInputs(ownEvents as any).length, 1);
  assert.equal(knownTaskInputs(ownEvents as any)[0]?.questionId, 'q1');
  assert.equal(inspectTurn({cwd: '/work', events: ownEvents, running: true} as any, id).consumed, true);
});

test('a web input without a request ID supersedes a question in either inbox or history', () => {
  const events: unknown[] = [];
  startTurn(events, 1, 'prev');
  seqEvent(events, 'turn/end', {turn: 1, reason: {kind: 'blocked'}});
  seqEvent(events, 'agent/inbox/spliced', {inserted: [webMessage()]});
  assert.equal(hasQueuedWebInput(events as any, 'task-1'), true);
  seqEvent(events, 'agent/inbox/spliced', {removedCount: 1});
  seqEvent(events, 'user/message', webMessage());
  assert.equal(latestTurnRequestId(events as any), undefined);
  assert.equal(sessionWaiting({cwd: '/work', events, running: false} as any), false);
});
