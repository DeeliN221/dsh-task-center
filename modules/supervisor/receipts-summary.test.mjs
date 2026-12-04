// What a status read costs when the outbox holds real receipts.
//
// Each delivery receipt composes a multi-kilobyte message (the report a
// supervisor session is sent). A status or panel read that cloned every
// receipt made one poll cost more than the 1 MB board document it accompanies,
// so both surfaces now answer summaries and resolve a full record only for the
// detail view that renders it. These cases hold that line end to end: unit
// level on the outbox, and over the actual routes the panel and the probe use.
//
// Run with: node --import ./modules/supervisor/test-support/register.mjs --test modules/supervisor/receipts-summary.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

import {apply} from '../../lib/index.mjs';
import {apply as applySupervisor} from './index.mjs';
import {createNotificationOutbox} from './notifications.mjs';
import {createFollowUpQueue} from './followups.mjs';

const MESSAGE_BODY = '本次执行的结果资料：'.repeat(120);

/** A receipt as the worker persists it once an execution settled. */
const receipt = (index, extra = {}) => ({
  id: `notice-${index}`,
  taskId: `task-${index % 3}`,
  executionId: `run-${index}`,
  title: `任务 ${index}`,
  startedAt: 1_700_000_000_000 + index,
  endedAt: 1_700_000_100_000 + index,
  result: 'succeeded',
  summary: 'done',
  message: `[任务自动回报 notice-${index}]\n${MESSAGE_BODY}`,
  chat: {status: 'sent', attempts: 1, acceptedAt: 1_700_000_200_000},
  push: {status: 'skipped', reason: 'push-disabled'},
  ...extra,
});

async function outboxWith(records) {
  const root = await mkdtemp(join(tmpdir(), 'receipts-'));
  const path = join(root, 'notifications.json');
  await writeFile(path, JSON.stringify({version: 1, activatedAt: 1_700_000_000_000, baselineDone: true,
    records: Object.fromEntries(records.map(row => [row.id, row]))}));
  const outbox = await createNotificationOutbox({statePath: path, listTasks: () => []});
  return {outbox, root, path, async close() {await outbox.close(); await rm(root, {recursive: true, force: true})}};
}

test('a receipt summary keeps delivery state and drops the composed message', async () => {
  const records = Array.from({length: 200}, (_, index) => receipt(index));
  const {outbox, close} = await outboxWith(records);
  try {
    const full = outbox.snapshot();
    const summary = outbox.snapshot({full: false});
    assert.equal(summary.records.length, 200);
    assert.deepEqual(summary.counts, full.counts, 'the counts never depend on the shape');
    assert.equal(summary.counts.sent, 200);
    const row = summary.records[0];
    assert.equal(row.id, 'notice-0');
    assert.equal(row.result, 'succeeded');
    assert.deepEqual(row.chat, {status: 'sent'});
    assert.deepEqual(row.push, {status: 'skipped'});
    assert.equal(row.message, undefined, 'the message is what made a status read expensive');
    for (const entry of summary.records) assert.equal(entry.message, undefined);
    // The saving is the payload itself, not a rounding difference.
    const fullBytes = Buffer.byteLength(JSON.stringify(full));
    const summaryBytes = Buffer.byteLength(JSON.stringify(summary));
    assert.ok(summaryBytes * 10 < fullBytes, `${summaryBytes} vs ${fullBytes}`);
  } finally {
    await close();
  }
});

test('one record is available complete, and counts need no records at all', async () => {
  const {outbox, close} = await outboxWith([receipt(0), receipt(1)]);
  try {
    const full = outbox.record('notice-1');
    assert.equal(full.id, 'notice-1');
    assert.ok(full.message.includes('[任务自动回报 notice-1]'));
    assert.equal(outbox.record('missing'), undefined, 'an unknown id answers undefined, not an empty row');
    // The returned record is a copy: a caller cannot edit the stored receipt.
    full.chat.status = 'failed';
    assert.equal(outbox.record('notice-1').chat.status, 'sent');
    assert.deepEqual(outbox.counts(), {watching: 0, pending: 0, retry: 0, uncertain: 0, failed: 0, sent: 2, skipped: 2, archived: 0});
  } finally {
    await close();
  }
});

test('follow-up summaries preserve counts while full records retain instructions and execution evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'followup-summaries-'));
  const statePath = join(root, 'followups.json');
  const row = {id: 'follow-0', taskId: 'task-0', initiatedBy: 'owner', baselineExecutionId: 'baseline',
    text: 'complete follow-up request '.repeat(100), instructions: 'private full dispatch instructions',
    status: 'cancelled', createdAt: 100, failedAt: 200, reason: 'cancelled', executionId: 'run-0',
    execution: {started: true, terminationConfirmed: true}};
  let followups;
  try {
    await writeFile(statePath, JSON.stringify({version: 1, records: [row]}));
    followups = await createFollowUpQueue({statePath, getTask: () => undefined, rework() {}});
    const summary = followups.snapshot({full: false});
    assert.deepEqual(summary.counts, followups.snapshot().counts);
    assert.deepEqual(followups.counts(), summary.counts);
    assert.equal(summary.counts.cancelled, 1);
    assert.equal(summary.records[0].text, row.text.slice(0, 300));
    assert.equal(summary.records[0].instructions, undefined);
    assert.equal(summary.records[0].execution, undefined);
    assert.equal(summary.records[0].executionId, 'run-0');
    assert.equal(summary.records[0].failedAt, 200);
    const complete = followups.record('follow-0');
    assert.deepEqual(complete, row);
    complete.execution.terminationConfirmed = false;
    summary.records[0].status = 'failed';
    assert.equal(followups.record('follow-0').execution.terminationConfirmed, true);
    assert.equal(followups.record('follow-0').status, 'cancelled');
    assert.equal(followups.record('missing'), undefined);
  } finally {
    await followups?.close();
    await rm(root, {recursive: true, force: true});
  }
});

test('supervisor delivery keeps full failure text and nested execution evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'receipt-delivery-'));
  const cleanups = [];
  try {
    const statePath = join(root, 'notifications.json');
    const endedAt = Date.now();
    await writeFile(statePath, JSON.stringify({version: 1, activatedAt: 0, baselineDone: true, records: {}}));
    const common = {taskId: 'task-0', initiatedBy: 'owner', baselineExecutionId: 'baseline', instructions: 'private instructions'};
    await writeFile(join(root, 'followups.json'), JSON.stringify({version: 1, records: [
      {...common, id: 'completed', status: 'completed', executionId: 'run-0', execution: {terminationConfirmed: true}},
      {...common, id: 'failed', status: 'not_delivered', text: 'full failure instruction '.repeat(100), failedAt: endedAt},
    ]}));
    const task = {id: 'task-0', title: 'Completed task', status: 'done', executions: [
      {id: 'run-0', result: 'succeeded', startedAt: endedAt - 100, endedAt},
    ]};
    const ctx = {
      effect(factory) {cleanups.push(factory());}, get: () => ({requestRejection: () => 0}),
      taskBoard: {snapshot: () => ({tasks: [task]}), subscribe: () => () => {}, registerExtension(extension) {
        extension.start({tasks: {get: () => task}, publish() {}, registerTool: () => () => {}});
        return () => extension.stop();
      }},
      typertGateway: {async invoke() {return {items: []}}},
      systemPrompt: {section: () => () => {}},
      webServer: {register: () => () => {}},
    };
    const supervisor = await applySupervisor(ctx, {statePath, pollMs: 600000,
      settingsOverrides: {coordination: {enabled: false}}});
    const records = supervisor.status().notifications.records;
    assert.equal(records.find(row => row.taskId === 'task-0').terminationConfirmed, true,
      'delivery must read the full follow-up execution evidence');
    const failure = records.find(row => row.taskId === 'followup:failed');
    assert.ok(failure.summary.length > 300, 'delivery must retain failure text beyond the table preview');
    assert.ok(failure.message.includes(failure.summary));
    assert.equal(supervisor.summaryStatus().notifications.records.find(row => row.id === failure.id).message, undefined);
    assert.equal(supervisor.detailRecord('notifications', failure.id).message, failure.message);
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup?.();
    await rm(root, {recursive: true, force: true});
  }
});

/** One authenticated same-origin GET against a registered exact route. */
async function get(routes, path) {
  const route = routes.get(path.split('?')[0]);
  assert.equal(typeof route, 'function', `route ${path} must be registered`);
  const res = {writeHead(status, headers) {this.status = status; this.headers = headers || {}},
    end(body) {this.body = body;}};
  await route({method: 'GET', url: path, headers: {host: 'localhost'}}, res);
  return res;
}

test('the status probe answers summaries, and full receipts only on request', async t => {
  const root = await mkdtemp(join(tmpdir(), 'receipts-routes-'));
  const cleanups = [];
  try {
    const statePath = join(root, 'notifications.json');
    await writeFile(statePath, JSON.stringify({version: 1, activatedAt: 1_700_000_000_000, baselineDone: true,
      records: Object.fromEntries(Array.from({length: 200}, (_, index) => [`notice-${index}`, receipt(index)]))}));
    await writeFile(join(root, 'followups.json'), JSON.stringify({version: 1, records: Array.from({length: 50}, (_, index) => ({
      id: `follow-${index}`, taskId: 'task-0', initiatedBy: 'owner', baselineExecutionId: 'baseline',
      instructions: 'private instructions', text: 'full follow-up instruction '.repeat(200), status: 'dispatched'}))}));
    const routes = new Map();
    // The host entry publishes `taskBoard` first and starts the consumers on a
    // child injection, so the fixture has to model `inject`: a fake that only
    // has the services would never reach the routes under test.
    let consumers;
    const ctx = {
      effect(factory) {cleanups.push(factory());},
      get(name) {return name === 'connection' ? {requestRejection: () => undefined} : services.get(name);},
      taskBoard: {snapshot: () => ({tasks: []}), subscribe: () => () => {}, registerExtension() {return () => {}}},
      typertGateway: {async invoke() {return {items: []}}},
      systemPrompt: {section: () => () => {}},
      workspaceRegistry: {list: () => [], snapshot: () => ({workspaces: []})},
      agents: {get: () => undefined},
      webServer: {register(route) {routes.set(route.path, route.handler); return () => routes.delete(route.path)}},
      inject(names, callback) {
        if (!names.every(name => name === 'taskBoard' ? ctx.taskBoard !== undefined : services.has(name))) return () => {};
        const child = Object.create(ctx);
        consumers = Promise.resolve(callback(child));
        return () => {};
      },
    };
    const services = new Map();
    await apply(ctx, {supervisor: {settingsFile: join(root, 'settings.json'), statePath, deviceName: 'nas', pollMs: 600000},
      cron: {dir: join(root, 'cron'), pollMs: 600000},
      notifications: {enabled: false, routesFile: join(root, 'routes.json'), statePath: join(root, 'managed.json'), sessionRoot: root}});
    await consumers;

    const summary = await get(routes, '/plugins/dsh-task-center/state');
    assert.equal(summary.status, 200);
    const summaryBody = JSON.parse(summary.body);
    assert.equal(summaryBody.supervisor.notifications.records.length, 200);
    for (const row of summaryBody.supervisor.notifications.records) assert.equal(row.message, undefined);
    for (const row of summaryBody.supervisor.followups.records) assert.ok(row.text.length <= 300, 'the instruction is clipped to what a table shows');
    assert.equal(summaryBody.supervisor.notifications.counts.sent, 200, 'the probe still reports delivery state');
    assert.deepEqual(Object.keys(summaryBody), ['supervisor', 'cron', 'notifications']);

    const full = await get(routes, '/plugins/dsh-task-center/state?records=1');
    assert.equal(full.status, 200);
    const fullBody = JSON.parse(full.body);
    assert.ok(fullBody.supervisor.notifications.records[0].message.includes('[任务自动回报 notice-0]'));
    assert.ok(fullBody.supervisor.followups.records[0].text.length > 300);
    const summaryBytes = Buffer.byteLength(summary.body), fullBytes = Buffer.byteLength(full.body);
    t.diagnostic(`receipt route fixture: summary=${summaryBytes} bytes; full=${fullBytes} bytes`);
    assert.ok(summaryBytes * 10 < fullBytes, `${summaryBytes} vs ${fullBytes}`);

    // The panel is the surface that shows receipts: its list stays paged, and
    // one detail read still resolves the full record it renders.
    const panel = await get(routes, '/plugins/dsh-task-center/panel?section=notifications&limit=10');
    assert.equal(panel.status, 200);
    const page = JSON.parse(panel.body);
    assert.equal(page.counts.notifications, 200);
    assert.equal(page.sections.notifications.items.length, 10);
    assert.equal(page.sections.notifications.items[0].message, undefined, 'a table never carries the payload');
    assert.equal(page.sections.notifications.items[0].id, 'notice-199');
    const secondPage = await get(routes, '/plugins/dsh-task-center/panel?section=notifications&page=2&limit=10');
    const next = JSON.parse(secondPage.body).sections.notifications;
    assert.equal(next.items[0].id, 'notice-189');
    assert.equal(next.total, 200);
    assert.equal(next.pages, 20);
    assert.equal((await get(routes, '/plugins/dsh-task-center/panel?section=notifications&id=missing')).status, 404);
    const detail = await get(routes, '/plugins/dsh-task-center/panel?section=notifications&id=notice-0');
    assert.equal(detail.status, 200);
    assert.ok(JSON.parse(detail.body).detail.message.includes('[任务自动回报 notice-0]'));
    const followDetail = await get(routes, '/plugins/dsh-task-center/panel?section=followups&id=follow-0');
    assert.equal(followDetail.status, 200);
    assert.ok(JSON.parse(followDetail.body).detail.text.length > 300, 'the full instruction is one id away');
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup?.();
    await rm(root, {recursive: true, force: true});
  }
});
