/**
 * Remote card dispatch, without a device: the bridge is a fake that records the
 * calls and publishes the remote task ledger the dispatcher polls.
 *
 * Run with: pnpm test (globs `test/*.test.ts`)
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {createRemoteDispatcher} from '../lib/remote-dispatch.mjs'

const SESSION = 'session-4f9c2a10-8b7d-4e21-9c3a-5d6e7f8a9b0c'

interface FakeBridge {
  readonly calls: unknown[][]
  create(device: string, cwd: string | undefined, options?: Record<string, unknown>): Promise<{sessionId: string}>
  prompt(device: string, sessionId: string, text: string, options?: Record<string, unknown>): Promise<{accepted?: boolean; taskId?: string}>
  tasks(): Promise<readonly unknown[]>
  cancel(device: string, sessionId: string): Promise<unknown>
}

/** A bridge whose first poll already reports a settled remote turn. */
function settledBridge(task: Record<string, unknown>): FakeBridge {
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
