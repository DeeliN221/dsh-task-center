// Conversation task list for the Session panel section: strict selection by
// source Session, lineage, ordering and the minimal summary fields it renders.
//
// Run with: node --test modules/board/session-tasks.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

import {SESSION_TASK_LIMITS, buildSessionTasks} from '../../lib/session-tasks.mjs';

const SESSION = 'session-aaaaaaaa-1111-4222-8333-444444444444';
const OTHER = 'session-bbbbbbbb-1111-4222-8333-444444444444';

const base = (id, extra = {}) => ({
  id,
  title: `Title ${id}`,
  description: `DESC-${id}`,
  prompt: `PROMPT-${id}`,
  status: 'todo',
  createdAt: 100,
  updatedAt: 100,
  executions: [],
  ...extra,
});

test('only task cards dispatched by this Conversation are listed', () => {
  const tasks = [
    base('root', {sourceSessionId: SESSION, status: 'running', updatedAt: 300}),
    base('child', {sourceSessionId: SESSION, parentId: 'root', status: 'todo', updatedAt: 200}),
    // Subtasks created by an execution Session are not this Conversation's own cards.
    base('child-other', {sourceSessionId: OTHER, parentId: 'root', status: 'done', updatedAt: 100}),
    base('unrelated', {sourceSessionId: OTHER, status: 'running', updatedAt: 999}),
    base('hidden', {sourceSessionId: SESSION, hidden: true, status: 'running', updatedAt: 120}),
    base('archived', {sourceSessionId: SESSION, archivedAt: 1, status: 'done', updatedAt: 50}),
    base('orphan', {sourceSessionId: SESSION, parentId: 'not-listed', status: 'todo', updatedAt: 50}),
  ];
  const list = buildSessionTasks({tasks}, SESSION, {env: {}});
  assert.deepEqual(Object.keys(list), ['ok', 'sessionId', 'tasks']);
  assert.equal(list.ok, true);
  assert.equal(list.sessionId, SESSION);
  assert.deepEqual(list.tasks.map(row => row.id), ['root', 'child', 'orphan']);
  const byId = new Map(list.tasks.map(row => [row.id, row]));
  assert.equal(byId.get('root').depth, 0);
  assert.equal(byId.get('root').parentId, undefined);
  assert.equal(byId.get('child').depth, 1);
  assert.equal(byId.get('child').parentId, 'root');
  // A parent that is not listed leaves the child a root with no dangling link.
  assert.equal(byId.get('orphan').depth, 0);
  assert.equal(byId.get('orphan').parentId, undefined);
  // Every row carries only the compact fields the panel draws.
  const allowed = new Set(['id', 'title', 'status', 'sessionId', 'parentId', 'depth']);
  for (const row of list.tasks) {
    for (const key of Object.keys(row)) assert.equal(allowed.has(key), true, `unexpected field ${key}`);
  }
});

test('rows put active work first and keep each subtree together', () => {
  const tasks = [
    base('done-root', {sourceSessionId: SESSION, status: 'done', updatedAt: 900}),
    base('todo-root', {sourceSessionId: SESSION, status: 'todo', updatedAt: 200}),
    base('todo-root-b', {sourceSessionId: SESSION, status: 'backlog', updatedAt: 200}),
    base('failed-root', {sourceSessionId: SESSION, status: 'failed', updatedAt: 150}),
    base('run-root', {sourceSessionId: SESSION, status: 'running', updatedAt: 100}),
    base('run-child-done', {sourceSessionId: SESSION, parentId: 'run-root', status: 'done', updatedAt: 500}),
    base('run-child-failed', {sourceSessionId: SESSION, parentId: 'run-root', status: 'failed', updatedAt: 50}),
  ];
  const list = buildSessionTasks({tasks}, SESSION, {env: {}});
  // run-root sorts by its subtree's running card; its failed child leads its done sibling.
  assert.deepEqual(list.tasks.map(row => [row.id, row.depth]), [
    ['run-root', 0], ['run-child-failed', 1], ['run-child-done', 1],
    ['failed-root', 0], ['todo-root', 0], ['todo-root-b', 0], ['done-root', 0],
  ]);
});

test('status and execution Session come from the latest execution, nothing else does', () => {
  const tasks = [
    base('cancel', {sourceSessionId: SESSION, status: 'todo',
      executions: [{id: 'e1', sessionId: 'session-run', startedAt: 10, endedAt: 20, result: 'cancelled'}]}),
    base('backlog', {sourceSessionId: SESSION, status: 'backlog'}),
    base('open', {sourceSessionId: SESSION, status: 'running',
      executions: [{id: 'e2', sessionId: 'session-open', startedAt: 30}]}),
    base('fail', {sourceSessionId: SESSION, status: 'failed',
      executions: [{id: 'e3', sessionId: 'session-fail', startedAt: 30, endedAt: 40, result: 'failed',
        error: 'ERROR-SHOULD-NOT-APPEAR', summary: {text: 'SUMMARY-SHOULD-NOT-APPEAR'}}]}),
    base('ok', {sourceSessionId: SESSION, status: 'done', updatedAt: 777,
      executions: [
        {id: 'e4', sessionId: 'session-earlier', startedAt: 80, endedAt: 90, result: 'succeeded',
          summary: {text: 'OK-SUMMARY-SHOULD-NOT-APPEAR'}},
        {id: 'e5', external: true, startedAt: 95, endedAt: 99, result: 'succeeded'},
      ]}),
    base('never-run', {sourceSessionId: SESSION, status: 'todo'}),
  ];
  const list = buildSessionTasks({tasks}, SESSION, {env: {}});
  const byId = new Map(list.tasks.map(row => [row.id, row]));
  assert.equal(byId.get('cancel').status, 'cancelled');
  assert.equal(byId.get('cancel').sessionId, 'session-run');
  assert.equal(byId.get('backlog').status, 'backlog');
  assert.equal(byId.get('open').status, 'running');
  assert.equal(byId.get('open').sessionId, 'session-open');
  assert.equal(byId.get('fail').status, 'failed');
  assert.equal(byId.get('fail').sessionId, 'session-fail');
  assert.equal(byId.get('ok').status, 'done');
  // The latest record has no Session (external outcome); the last real one stays reachable.
  assert.equal(byId.get('ok').sessionId, 'session-earlier');
  assert.equal(byId.get('never-run').sessionId, undefined);
  const serialized = JSON.stringify(list);
  for (const forbidden of ['PROMPT-', 'DESC-', 'ERROR-SHOULD-NOT-APPEAR', 'SUMMARY-SHOULD-NOT-APPEAR', 'OK-SUMMARY', 'updatedAt', 'latest']) {
    assert.equal(serialized.includes(forbidden), false, forbidden);
  }
});

test('titles are the only free text: bounded, redacted, fallback for a blank title', () => {
  const secret = 'env-secret-ABCDEF1234567890';
  const tasks = [
    base('secret', {sourceSessionId: SESSION, title: `Fix ${secret} now`}),
    base('long', {sourceSessionId: SESSION, title: 'T'.repeat(400)}),
    base('blank', {sourceSessionId: SESSION, title: '   '}),
    base('missing', {sourceSessionId: SESSION, title: undefined}),
  ];
  const list = buildSessionTasks({tasks}, SESSION, {env: {GITHUB_TOKEN: secret}});
  const byId = new Map(list.tasks.map(row => [row.id, row]));
  assert.equal(byId.get('secret').title.includes(secret), false);
  assert.equal(byId.get('secret').title.includes('[redacted:env-secret]'), true);
  assert.equal(byId.get('long').title.length, SESSION_TASK_LIMITS.title);
  assert.ok(byId.get('long').title.endsWith('…'));
  assert.equal(byId.get('blank').title, '未命名任务');
  assert.equal(byId.get('missing').title, '未命名任务');
});

test('missing ids, duplicates, malformed rows and parent cycles are handled safely', () => {
  const list = buildSessionTasks({tasks: [
    null,
    'not-a-task',
    {id: '', title: 'no id', sourceSessionId: SESSION},
    {id: 'ok', title: '   ', status: 'running', sourceSessionId: SESSION, createdAt: 5},
    {id: 'ok', title: 'duplicate', status: 'failed', sourceSessionId: SESSION},
    {id: 'no-status', title: 'No status', sourceSessionId: SESSION},
    {id: 'cycle-a', title: 'A', status: 'todo', sourceSessionId: SESSION, parentId: 'cycle-b'},
    {id: 'cycle-b', title: 'B', status: 'running', sourceSessionId: SESSION, parentId: 'cycle-a'},
  ]}, SESSION, {env: {}});
  assert.deepEqual(list.tasks.map(row => row.id).sort(), ['cycle-a', 'cycle-b', 'no-status', 'ok']);
  const byId = new Map(list.tasks.map(row => [row.id, row]));
  assert.equal(byId.get('ok').title, '未命名任务');
  assert.equal(byId.get('ok').status, 'running');
  assert.equal(byId.get('no-status').status, 'todo');
  assert.equal(byId.get('cycle-a').parentId, 'cycle-b');
  assert.equal(list.tasks.length, 4);
});

test('an absent snapshot or another Session answers with an empty list and does not mutate input', () => {
  const empty = buildSessionTasks(undefined, SESSION, {env: {}});
  assert.deepEqual(empty, {ok: true, sessionId: SESSION, tasks: []});
  const snapshot = {revision: 3, tasks: [base('a', {sourceSessionId: SESSION, status: 'running', executions: [{id: 'e', sessionId: 'session-a', startedAt: 1}]})]};
  const before = JSON.stringify(snapshot);
  const other = buildSessionTasks(snapshot, OTHER, {env: {}});
  assert.equal(other.tasks.length, 0);
  const list = buildSessionTasks(snapshot, SESSION, {env: {}});
  assert.equal(list.tasks.length, 1);
  assert.equal(JSON.stringify(snapshot), before);
});
