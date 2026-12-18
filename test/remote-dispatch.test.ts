/**
 * Remote card dispatch, without a device: the bridge is a fake that records the
 * calls and publishes the remote task ledger the dispatcher polls.
 *
 * Run with: pnpm test (globs `test/*.test.ts`)
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {createRemoteDispatcher} from '../lib/remote-dispatch.mts'
import type {RemoteTaskView} from '../lib/remote-dispatch.mts'

const SESSION = 'session-4f9c2a10-8b7d-4e21-9c3a-5d6e7f8a9b0c'

interface FakeBridge {
  readonly calls: unknown[][]
  create(device: string, cwd: string | undefined, options?: Record<string, unknown>): Promise<{sessionId: string}>
  prompt(device: string, sessionId: string, text: string, options?: Record<string, unknown>): Promise<{accepted?: boolean; taskId?: string}>
  tasks(): Promise<readonly RemoteTaskView[]>
  cancel(device: string, sessionId: string): Promise<unknown>
}

/** A bridge whose first poll already reports a settled remote turn. */
function settledBridge(task: RemoteTaskView): FakeBridge {
  const calls: unknown[][] = []
  return {
    calls,
    async create(device, cwd, options) { calls.push(['create', device, cwd, options]); return {sessionId: SESSION} },
    async prompt(device, sessionId, text, options) { calls.push(['prompt', device, sessionId, text, options]); return {accepted: true, taskId: 'remote:mac:board-prompt-e1'} },
    async tasks() { calls.push(['tasks']); return [task] },
    async cancel() { calls.push(['cancel']); return {} },
  }
}

test('a device card is created, prompted and settled from the remote task ledger', async () => {
  const bridge = settledBridge({id: 'remote:mac:board-prompt-e1', sessionId: SESSION, status: 'done',
    executions: [{endedAt: 1700000000000, result: 'succeeded', summary: {text: 'OK'}}]})
  const dispatcher = createRemoteDispatcher({bridge, machines: [{id: 'mac', workspaceRoots: ['/Users/xbugs/projects']}]})
  const settled: unknown[][] = []
  let attached: string | undefined
  await dispatcher.run({id: 'task-1', title: 'hello', prompt: '只回复 OK', device: 'mac'}, {
    executionId: 'e1',
    onSession(sessionId) { attached = sessionId },
    settle(outcome, summary, error) { settled.push([outcome, summary, error]) },
  })
  assert.equal(attached, SESSION, 'the device session is attached before settlement')
  assert.deepEqual(bridge.calls[0], ['create', 'mac', '/Users/xbugs/projects', {requestId: 'board-create-e1', supervisorSessionId: 'board:e1'}])
  assert.deepEqual(bridge.calls[1], ['prompt', 'mac', SESSION, '只回复 OK', {requestId: 'board-prompt-e1', supervisorSessionId: 'board:e1'}])
  // The settlement poll is detached from the launch; one tick is enough here.
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(settled, [['succeeded', 'OK', undefined]])
  dispatcher.dispose()
})

test('a device card keeps the card source session as the notify target', async () => {
  const bridge = settledBridge({id: 'remote:work:board-prompt-e1', sessionId: SESSION, status: 'done',
    executions: [{endedAt: 1, result: 'succeeded'}]})
  const dispatcher = createRemoteDispatcher({bridge, machines: [{id: 'work', workspaceRoots: ['/home/zzl/projects']}]})
  await dispatcher.run({id: 'task-2', title: 'hello', prompt: 'hi', device: 'work', sourceSessionId: 'session-11111111-1111-4111-8111-111111111111'}, {
    executionId: 'e1', onSession() {}, settle() {},
  })
  const create = bridge.calls.find(call => call[0] === 'create') as unknown[]
  assert.equal((create[3] as {supervisorSessionId: string}).supervisorSessionId, 'session-11111111-1111-4111-8111-111111111111')
  dispatcher.dispose()
})

test('an unknown or read-only device fails the run before any session exists', async () => {
  const dispatcher = createRemoteDispatcher({bridge: settledBridge({id: 'x', sessionId: SESSION, status: 'done', executions: []}),
    machines: [{id: 'mac', workspaceRoots: ['/work']}, {id: 'nas', readOnly: true, workspaceRoots: ['/ro']}]})
  await assert.rejects(dispatcher.run({id: 't', title: 't', prompt: 'p', device: 'nope'}, {executionId: 'e', onSession() {}, settle() {}}), /未知远端设备/)
  await assert.rejects(dispatcher.run({id: 't', title: 't', prompt: 'p', device: 'nas'}, {executionId: 'e', onSession() {}, settle() {}}), /只读/)
  await assert.rejects(dispatcher.run({id: 't', title: 't', prompt: 'p'}, {executionId: 'e', onSession() {}, settle() {}}), /没有指定远端设备/)
  dispatcher.dispose()
})

test('a remote task that ends without a result is settled failed, never succeeded', async () => {
  const bridge = settledBridge({id: 'remote:mac:board-prompt-e1', sessionId: SESSION, status: 'done',
    executions: [{endedAt: 1, reason: 'device turn ended without a verdict'}]})
  const dispatcher = createRemoteDispatcher({bridge, machines: [{id: 'mac', workspaceRoots: ['/work']}]})
  const settled: unknown[][] = []
  await dispatcher.run({id: 't', title: 't', prompt: 'p', device: 'mac'}, {
    executionId: 'e1', onSession() {}, settle(outcome, summary, error) { settled.push([outcome, summary, error]) },
  })
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(settled, [['failed', undefined, 'device turn ended without a verdict']])
  dispatcher.dispose()
})

const TASK = {id: 'task', title: 'hello', prompt: 'hi', device: 'mac'}
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

test('a transient status failure never settles or cancels, and a later poll settles', async () => {
  const calls: unknown[][] = []
  const ledger: RemoteTaskView[] = []
  let failing = true
  const bridge = {
    calls,
    async create(device: string, cwd: string | undefined, options?: Record<string, unknown>) { calls.push(['create', device, cwd, options]); return {sessionId: SESSION} },
    async prompt(device: string, sessionId: string, text: string, options?: Record<string, unknown>) { calls.push(['prompt', device, sessionId, text, options]); return {accepted: true, taskId: 'remote:mac:board-prompt-e1'} },
    async tasks() { calls.push(['tasks']); if (failing) throw new Error('ssh offline'); return ledger },
    async cancel(device: string, sessionId: string) { calls.push(['cancel', device, sessionId]); return {} },
  }
  const dispatcher = createRemoteDispatcher({bridge, machines: [{id: 'mac', workspaceRoots: ['/work']}], pollMs: 1000, timeoutMs: 1, maxPollFailures: 1})
  const settled: unknown[][] = []
  await dispatcher.run(TASK, {executionId: 'e1', onSession() {}, settle(outcome, summary, error) { settled.push([outcome, summary, error]) }})
  await wait(30)
  assert.deepEqual(settled, [], 'the old timeout and failure cap no longer create a terminal state')
  assert.equal(calls.some(call => call[0] === 'cancel'), false)
  failing = false
  ledger.push({id: 'remote:mac:board-prompt-e1', sessionId: SESSION, status: 'done',
    executions: [{endedAt: 1, result: 'succeeded', summary: {text: 'reconnected'}}]})
  await wait(1100)
  assert.deepEqual(settled, [['succeeded', 'reconnected', undefined]])
  assert.equal(calls.some(call => call[0] === 'cancel'), false)
  dispatcher.dispose()
})

test('a resumed execution observes only its exact task id, never a shared session', async () => {
  const calls: unknown[][] = []
  const bridge = {
    async create(): Promise<{sessionId: string}> { calls.push(['create']); return {sessionId: SESSION} },
    async prompt() { calls.push(['prompt']); return {accepted: true} },
    async tasks() {
      calls.push(['tasks'])
      return [{id: 'remote:mac:board-prompt-other', sessionId: SESSION, status: 'done', executions: [{endedAt: 1, result: 'succeeded'}]}]
    },
    async cancel() { calls.push(['cancel']); return {} },
  }
  const dispatcher = createRemoteDispatcher({bridge, machines: [{id: 'mac', workspaceRoots: ['/work']}], pollMs: 1000})
  const settled: unknown[][] = []
  let attached = false
  await dispatcher.resume({id: 't', title: 't', prompt: 'p', device: 'mac'}, {
    executionId: 'e9', onSession() { attached = true }, settle(...args) { settled.push(args) },
  }, SESSION)
  await wait(30)
  assert.deepEqual(settled, [], 'an unrelated task on the same session remains invisible')
  assert.equal(attached, false)
  assert.equal(calls.some(call => call[0] === 'create' || call[0] === 'prompt' || call[0] === 'cancel'), false)
  assert.equal(calls.some(call => call[0] === 'tasks'), true)
  dispatcher.dispose()
})

test('a resumed execution settles from its exact task without creating or prompting', async () => {
  const calls: unknown[][] = []
  const bridge = {
    async create() { calls.push(['create']); return {sessionId: SESSION} },
    async prompt() { calls.push(['prompt']); return {accepted: true} },
    async tasks() {
      calls.push(['tasks'])
      return [{id: 'remote:mac:board-prompt-e9', sessionId: SESSION, status: 'done', executions: [{endedAt: 1, result: 'succeeded', summary: {text: 'old turn'}}]}]
    },
    async cancel() { calls.push(['cancel']); return {} },
  }
  const dispatcher = createRemoteDispatcher({bridge, machines: [{id: 'mac', workspaceRoots: ['/work']}], pollMs: 1000})
  const settled: unknown[][] = []
  await dispatcher.resume({id: 't', title: 't', prompt: 'p', device: 'mac'}, {
    executionId: 'e9', onSession() {}, settle(...args) { settled.push(args) },
  }, SESSION)
  await wait(30)
  assert.deepEqual(settled, [['succeeded', 'old turn', undefined]])
  assert.equal(calls.some(call => call[0] === 'create' || call[0] === 'prompt' || call[0] === 'cancel'), false)
  dispatcher.dispose()
})

test('a session mismatch leaves its execution open without blocking another one', async () => {
  const bridge = {
    async create() { return {sessionId: SESSION} },
    async prompt() { return {accepted: true} },
    async tasks() {
      return [
        {id: 'remote:mac:board-prompt-e1', sessionId: 'session-other', status: 'done', executions: [{endedAt: 1, result: 'succeeded'}]},
        {id: 'remote:mac:board-prompt-e2', sessionId: 'session-other', status: 'done', executions: [{endedAt: 1, result: 'succeeded', summary: {text: 'mine'}}]},
      ]
    },
    async cancel() { return {} },
  }
  const dispatcher = createRemoteDispatcher({bridge, machines: [{id: 'mac', workspaceRoots: ['/work']}], pollMs: 1000})
  const first: unknown[][] = []
  const second: unknown[][] = []
  await dispatcher.resume(TASK, {executionId: 'e1', onSession() {}, settle(...args) { first.push(args) }}, SESSION)
  await dispatcher.resume(TASK, {executionId: 'e2', onSession() {}, settle(...args) { second.push(args) }}, 'session-other')
  await wait(30)
  assert.deepEqual(first, [])
  assert.deepEqual(second, [['succeeded', 'mine', undefined]])
  dispatcher.dispose()
})

test('duplicate run and resume calls share one observer and settle once', async () => {
  const calls: unknown[][] = []
  const bridge = {
    async create(device: string, cwd: string | undefined, options?: Record<string, unknown>) { calls.push(['create', device, cwd, options]); return {sessionId: SESSION} },
    async prompt(device: string, sessionId: string, text: string, options?: Record<string, unknown>) { calls.push(['prompt', device, sessionId, text, options]); return {accepted: true, taskId: 'remote:mac:board-prompt-e1'} },
    async tasks() { calls.push(['tasks']); return [{id: 'remote:mac:board-prompt-e1', sessionId: SESSION, status: 'done', executions: [{endedAt: 1, result: 'succeeded'}]}] },
    async cancel() { calls.push(['cancel']); return {} },
  }
  const dispatcher = createRemoteDispatcher({bridge, machines: [{id: 'mac', workspaceRoots: ['/work']}], pollMs: 1000})
  const settled: unknown[][] = []
  const hooks = {executionId: 'e1', onSession() {}, settle(...args: unknown[]) { settled.push(args) }}
  await dispatcher.run(TASK, hooks)
  await dispatcher.resume(TASK, hooks, SESSION)
  await wait(30)
  await dispatcher.resume(TASK, hooks, SESSION)
  await wait(30)
  assert.equal(settled.length, 1)
  assert.equal(calls.filter(call => call[0] === 'create').length, 1)
  assert.equal(calls.filter(call => call[0] === 'prompt').length, 1)
  assert.equal(calls.some(call => call[0] === 'cancel'), false)
  dispatcher.dispose()
})

test('dispose stops polling and prevents a later terminal state from settling', async () => {
  const ledger: RemoteTaskView[] = []
  const bridge = {
    async create() { return {sessionId: SESSION} },
    async prompt() { return {accepted: true, taskId: 'remote:mac:board-prompt-e1'} },
    async tasks() { return ledger },
    async cancel() { return {} },
  }
  const dispatcher = createRemoteDispatcher({bridge, machines: [{id: 'mac', workspaceRoots: ['/work']}], pollMs: 1000})
  const settled: unknown[][] = []
  await dispatcher.run(TASK, {executionId: 'e1', onSession() {}, settle(...args) { settled.push(args) }})
  await wait(30)
  ledger.push({id: 'remote:mac:board-prompt-e1', sessionId: SESSION, status: 'done', executions: [{endedAt: 1, result: 'succeeded'}]})
  dispatcher.dispose()
  await wait(30)
  await dispatcher.resume(TASK, {executionId: 'e1', onSession() {}, settle(...args) { settled.push(args) }}, SESSION)
  await wait(30)
  assert.deepEqual(settled, [])
})

test('an explicit prompt rejection still rejects, while an ambiguous create failure keeps observing', async () => {
  const rejected = {
    async create() { return {sessionId: SESSION} },
    async prompt() { return {accepted: false, delivery: 'rejected'} },
    async tasks() { throw new Error('must not poll') },
    async cancel() { throw new Error('must not cancel') },
  }
  const rejecting = createRemoteDispatcher({bridge: rejected, machines: [{id: 'mac', workspaceRoots: ['/work']}]})
  await assert.rejects(rejecting.run(TASK, {executionId: 'e1', onSession() {}, settle() {}}), /没有接受这次派发/)
  rejecting.dispose()

  const ambiguous = {
    async create(): Promise<{sessionId: string}> { throw new Error('ssh reset after request') },
    async prompt() { throw new Error('must not prompt') },
    async tasks() {
      return [{id: 'remote:mac:board-prompt-e1', sessionId: SESSION, status: 'done', executions: [{endedAt: 1, result: 'succeeded', summary: {text: 'arrived'}}]}]
    },
    async cancel() { throw new Error('must not cancel') },
  }
  const observing = createRemoteDispatcher({bridge: ambiguous, machines: [{id: 'mac', workspaceRoots: ['/work']}]})
  const settled: unknown[][] = []
  await observing.run(TASK, {executionId: 'e1', onSession() {}, settle(...args) { settled.push(args) }})
  await wait(30)
  assert.deepEqual(settled, [['succeeded', 'arrived', undefined]])
  observing.dispose()
})
