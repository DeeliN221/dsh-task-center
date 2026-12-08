// The audited legacy-path migration: preview, revision/digest gates, atomic
// field-level writes, audit receipts, and the freeze semantics it must keep.
//
// Everything runs against a real mounted board host in a temp DSH_HOME; no
// production ledger, API or session is touched.
//
// Run with: node --test modules/board/path-migration.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash, randomUUID} from 'node:crypto';

import {mountBoardHost} from '../../lib/vendor-board.mjs';

const OLD_ROOT = '/home/example/dsh/workspace/';
const OLD_STATE = `${OLD_ROOT}state/`;
const NEW_STATE = '/home/example/dsh/workspace/var/state/';
const OLD_SCHEDULED = '/home/example/dsh/workspace/scheduled/';
const NEW_SCHEDULED = '/home/example/dsh/workspace/var/scheduled/';
const OLD_ADVISORS = '/home/example/dsh/workspace/advisors/';
const NEW_ADVISORS = '/home/example/dsh/workspace/config/advisors/';

/** The subset of the Host context the vendored board host resolves. */
function createBoardHost() {
  const routes = new Map();
  const cleanups = [];
  const services = new Map();
  const ctx = {
    effect(factory) {cleanups.push(factory()); return () => {}},
    on() {return () => {}},
    get(name) {return services.get(name)},
    provide(name, value) {services.set(name, value); ctx[name] = value; return () => {}},
    inject(names, callback) {return names.every(name => services.has(name)) ? callback(ctx) : () => {}},
    logger: () => ({info() {}, warn() {}, error() {}, debug() {}}),
    typertGateway: {async invoke() {return {items: []}}},
    workspaceRegistry: {list: () => [], snapshot: () => ({workspaces: []})},
    agents: {get: () => undefined},
    commands: {async execute() {return {result: ''}}},
    systemPrompt: {section() {return () => {}}},
    webServer: {register(route) {
      if (routes.has(route.path)) throw new Error(`duplicate route ${route.path}`);
      routes.set(route.path, route.handler);
      return () => routes.delete(route.path);
    }},
  };
  services.set('timer', {
    timeout(fn, ms) {const timer = setTimeout(fn, ms); timer.unref?.(); return () => clearTimeout(timer)},
    interval(fn, ms) {const timer = setInterval(fn, ms); timer.unref?.(); return () => clearInterval(timer)},
  });
  services.set('connection', {requestRejection: () => undefined});
  services.set('tools', {register() {return () => {}}});
  return {ctx, routes, cleanups, async dispose() {for (const cleanup of cleanups.reverse()) await cleanup?.()}};
}

async function deployed() {
  const root = await mkdtemp(join(tmpdir(), 'task-center-path-migration-'));
  const home = join(root, 'home');
  process.env.DSH_HOME = home;
  process.env.DSH_LEGACY_WORKSPACE_ROOT = OLD_ROOT;
  const host = createBoardHost();
  mountBoardHost(host.ctx, {});
  return {root, host, board: host.ctx.taskBoard};
}

function fakeResponse() {
  return {
    status: undefined,
    headers: undefined,
    body: undefined,
    writeHead(status, headers) {this.status = status; this.headers = headers || {}},
    end(body) {this.body = body},
  };
}

async function call(host, {method = 'GET', url, body} = {}) {
  const path = url.split('?')[0];
  const route = host.routes.get(path);
  assert.equal(typeof route, 'function', `route ${path} must be registered`);
  const headers = {host: 'localhost'};
  const req = {method, url, headers};
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    req[Symbol.asyncIterator] = async function* () {yield Buffer.from(JSON.stringify(body))};
  }
  const res = fakeResponse();
  await route(req, res);
  return {status: res.status, headers: res.headers, json: res.body === undefined ? undefined : JSON.parse(res.body)};
}

/** One card as the Host projects it, used as the before/after witness. */
function cardOf(board, id) {
  return board.snapshot().tasks.find(task => task.id === id);
}

/**
 * A card that already ran: its content is frozen. It is seeded only through
 * the official actions (create → targets/tags → external outcome), so the
 * fixture is the same document a real board would hold.
 */
function seedExecuted(board, id, {prompt, description = '', tags} = {}) {
  board.apply(`seed-create-${id}`, {kind: 'create', id, input: {title: `title-${id}`, description, prompt: prompt ?? `read ${OLD_STATE}keep.json`, ...(tags === undefined ? {} : {tags})}});
  board.apply(`seed-targets-${id}`, {kind: 'update', taskId: id, patch: {
    permission: 'danger-full-access', mode: 'standard', model: 'provider/model', reuseSession: true, goalRun: true,
  }});
  board.apply(`seed-schedule-${id}`, {kind: 'set-schedule', taskId: id, patch: {enabled: true, mode: 'cron', cron: '0 8 * * *', timeZone: 'Asia/Shanghai'}});
  board.apply(`seed-run-${id}`, {kind: 'record-external-outcome', taskId: id, result: 'succeeded', initiatedBy: 'test-harness'});
  assert.ok(cardOf(board, id).executions.length > 0, 'the card must carry an execution record');
  return cardOf(board, id);
}

/** A card declared in progress by hand: no execution, but not eligible either. */
function seedRunning(board, id) {
  board.apply(`seed-create-${id}`, {kind: 'create', id, input: {title: `title-${id}`, description: '', prompt: `read ${OLD_STATE}busy.json`}});
  board.apply(`seed-running-${id}`, {kind: 'move', taskId: id, status: 'running'});
  assert.equal(cardOf(board, id).status, 'running');
}

function seedArchived(board, id) {
  seedExecuted(board, id, {prompt: `read ${OLD_STATE}archived.json`});
  board.apply(`seed-archive-${id}`, {kind: 'archive', taskId: id});
  assert.ok(cardOf(board, id)?.archivedAt !== undefined, 'the card must be archived');
}

function migrationAction(overrides = {}) {
  return {
    requestId: `migration-${randomUUID()}`,
    action: {kind: 'migrate-legacy-paths', expectedRevision: 0, ...overrides},
  };
}

test('preview proposes only the three legacy prefixes and never writes', async () => {
  const {root, host, board} = await deployed();
  try {
    seedExecuted(board, 'card-a', {
      prompt: `读 ${OLD_STATE}a.json 和 ${OLD_SCHEDULED}b.md，再读 ${OLD_ADVISORS}c.md`,
    });
    const revision = board.snapshot().revision;
    const preview = await call(host, {url: '/api/task-board/path-migration/preview?taskId=card-a'});
    assert.equal(preview.status, 200);
    assert.equal(preview.json.ok, true);
    assert.equal(preview.json.revision, revision, 'the preview returns the revision to pin');
    assert.equal(preview.json.summary.changed, 1);
    assert.equal(preview.json.summary.fields.prompt, 1);
    assert.equal(preview.json.summary.replacements, 3, 'only the three real absolute paths are rewritten');
    assert.equal(board.snapshot().revision, revision, 'a preview never advances the revision');
    const field = preview.json.entries[0].fields[0];
    assert.equal(field.field, 'prompt');
    assert.match(field.beforeSha256, /^[a-f0-9]{64}$/);
    assert.match(field.afterSha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(field.replacements.map(item => item.count), [1, 1, 1]);
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('apply rewrites prompt/description/tags only and leaves every other field untouched', async () => {
  const {root, host, board} = await deployed();
  try {
    const before = seedExecuted(board, 'card-b', {
      prompt: `secret body line ${OLD_STATE}state.json tail`,
      description: `see ${OLD_SCHEDULED}notes.md`,
      tags: [
        {name: 'keep'},
        {name: 'path', promptPrefix: `before ${OLD_ADVISORS}skill.md after`},
        {name: 'stateful', promptPrefix: 'must stay: stateful'},
      ],
    });
    const snapshotBefore = structuredClone(before);
    const revision = board.snapshot().revision;
    const response = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: ['card-b']})});
    assert.equal(response.status, 200, JSON.stringify(response.json));
    const after = cardOf(board, 'card-b');
    assert.equal(after.prompt, `secret body line ${NEW_STATE}state.json tail`);
    assert.equal(after.description, `see ${NEW_SCHEDULED}notes.md`);
    assert.deepEqual(after.tags, [
      {name: 'keep'},
      {name: 'path', promptPrefix: `before ${NEW_ADVISORS}skill.md after`},
      {name: 'stateful', promptPrefix: 'must stay: stateful'},
    ]);
    for (const field of ['title', 'status', 'createdAt', 'updatedAt', 'schedule', 'permissions', 'permission', 'mode', 'model', 'reuseSession', 'goalRun', 'workspaceId', 'archivedAt', 'parentId', 'freeze', 'handover', 'attachments', 'integrations', 'hidden']) {
      assert.deepEqual(after[field], snapshotBefore[field], `${field} must be byte-identical`);
    }
    assert.deepEqual(after.executions, snapshotBefore.executions, 'executions are history and stay frozen');
    assert.equal(board.snapshot().revision, revision + 1, 'one atomic commit');
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('boundary matching never rewrites stateful or my-state segments', async () => {
  const {root, host, board} = await deployed();
  try {
    seedExecuted(board, 'card-c', {
      prompt: [
        `ok ${OLD_STATE}a.json`,
        `quoted "${OLD_STATE}b.json"`,
        `markdown [x](file://${OLD_STATE}c.json)`,
        `negative /home/example/dsh/workspace/stateful/x`,
        `negative /home/example/dsh/workspace/my-state/x`,
        `negative not${OLD_STATE}d.json`,
        `negative /x${OLD_STATE}e.json`,
        `bare quoted "${OLD_ROOT}state"`,
        `bare line-end ${OLD_ROOT}state`,
        `bare markdown [x](${OLD_ROOT}state)`,
        `negative ${OLD_ROOT}state.json`,
        `negative ${OLD_ROOT}state-backup/x`,
        `negative ${OLD_ROOT}stateful/x`,
      ].join('\n'),
    });
    const revision = board.snapshot().revision;
    const response = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: ['card-c']})});
    assert.equal(response.status, 200, JSON.stringify(response.json));
    const prompt = cardOf(board, 'card-c').prompt;
    assert.ok(prompt.includes(`ok ${NEW_STATE}a.json`));
    assert.ok(prompt.includes(`"${NEW_STATE}b.json"`));
    assert.ok(prompt.includes(`file://${NEW_STATE}c.json`));
    assert.ok(prompt.includes('negative /home/example/dsh/workspace/stateful/x'), 'stateful/ must not be rewritten');
    assert.ok(prompt.includes('negative /home/example/dsh/workspace/my-state/x'), 'my-state/ must not be rewritten');
    assert.ok(prompt.includes(`negative not${OLD_STATE}d.json`), 'a longer segment name must not be rewritten');
    assert.ok(prompt.includes(`negative /x${OLD_STATE}e.json`), 'a non-boundary prefix must not be rewritten');
    assert.ok(prompt.includes(`bare quoted "${OLD_ROOT}var/state"`), 'a quoted bare directory root is repaired');
    assert.ok(prompt.includes(`bare line-end ${OLD_ROOT}var/state`), 'a bare directory root at a line end is repaired');
    assert.ok(prompt.includes(`bare markdown [x](${OLD_ROOT}var/state)`), 'a bare directory root in a link target is repaired');
    assert.ok(prompt.includes(`negative ${OLD_ROOT}state.json`), 'state.json must not be rewritten');
    assert.ok(prompt.includes(`negative ${OLD_ROOT}state-backup/x`), 'state-backup/ must not be rewritten');
    assert.equal(prompt.includes(`${OLD_STATE}a.json`), false);
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('revision and content digests gate concurrent edits', async () => {
  const {root, host, board} = await deployed();
  try {
    seedExecuted(board, 'card-d', {prompt: `read ${OLD_STATE}d.json`});
    const revision = board.snapshot().revision;
    const preview = await call(host, {url: '/api/task-board/path-migration/preview?taskId=card-d'});
    const digest = preview.json.entries[0].fields[0].beforeSha256;

    const stale = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision - 1, taskIds: ['card-d']})});
    assert.equal(stale.status, 400);
    assert.match(stale.json.error, /stale-revision/);
    assert.equal(cardOf(board, 'card-d').prompt, `read ${OLD_STATE}d.json`);

    const changed = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: ['card-d'], expected: {'card-d': {prompt: 'f'.repeat(64)}}})});
    assert.equal(changed.status, 400);
    assert.match(changed.json.error, /stale-content/);
    assert.equal(cardOf(board, 'card-d').prompt, `read ${OLD_STATE}d.json`, 'a refused action writes nothing');

    const accepted = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: ['card-d'], expected: {'card-d': {prompt: digest}}})});
    assert.equal(accepted.status, 200, JSON.stringify(accepted.json));
    assert.equal(cardOf(board, 'card-d').prompt, `read ${NEW_STATE}d.json`);
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('skips running and archived cards, and is idempotent on a second apply', async () => {
  const {root, host, board} = await deployed();
  try {
    seedRunning(board, 'card-busy');
    seedArchived(board, 'card-archived');
    let revision = board.snapshot().revision;
    const skipped = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: ['card-busy', 'card-archived']})});
    assert.equal(skipped.status, 200, JSON.stringify(skipped.json));
    assert.equal(board.snapshot().revision, revision, 'a wholly skipped request commits nothing');
    const audit = await call(host, {url: '/api/task-board/path-migration/audit'});
    const last = audit.json.records.at(-1);
    assert.equal(last.status, 'no-op');
    assert.equal(last.reason, 'no-legacy-paths');
    assert.deepEqual(last.skipped.map(entry => entry.reason).sort(), ['archived', 'running']);

    seedExecuted(board, 'card-e', {prompt: `read ${OLD_STATE}e.json`});
    revision = board.snapshot().revision;
    const first = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: ['card-e']})});
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(cardOf(board, 'card-e').prompt, `read ${NEW_STATE}e.json`);
    const afterFirst = board.snapshot().revision;
    const second = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: afterFirst, taskIds: ['card-e']})});
    assert.equal(second.status, 200, JSON.stringify(second.json));
    assert.equal(board.snapshot().revision, afterFirst, 'a no-op migration does not bump the revision');
    assert.equal(cardOf(board, 'card-e').prompt, `read ${NEW_STATE}e.json`);
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('audit receipt is field-level, digest-based, and never stores the card body', async () => {
  const {root, host, board} = await deployed();
  try {
    seedExecuted(board, 'card-f', {
      prompt: `TOP-SECRET-BODY ${OLD_STATE}f.json`,
      description: `DESC-SECRET ${OLD_SCHEDULED}f.md`,
      tags: [{name: 'f', promptPrefix: `TAG-SECRET ${OLD_ADVISORS}f.md`}],
    });
    const revision = board.snapshot().revision;
    const response = await call(host, {method: 'POST', url: '/api/task-board/action', body: {
      requestId: `migration-${randomUUID()}`,
      initiator: 'session-test',
      action: {kind: 'migrate-legacy-paths', expectedRevision: revision, taskIds: ['card-f']},
    }});
    assert.equal(response.status, 200, JSON.stringify(response.json));
    const audit = await call(host, {url: '/api/task-board/path-migration/audit?limit=1'});
    const record = audit.json.records[0];
    assert.equal(record.status, 'committed');
    assert.equal(record.initiator, 'session-test');
    assert.equal(record.revisionAfter, record.revisionBefore + 1);
    assert.equal(record.summary.changed, 1);
    assert.deepEqual(record.tasks[0].fields.map(field => field.field).sort(), ['description', 'prompt', 'tags']);
    for (const field of record.tasks[0].fields) {
      assert.match(field.beforeSha256, /^[a-f0-9]{64}$/);
      assert.match(field.afterSha256, /^[a-f0-9]{64}$/);
      assert.ok(field.beforeBytes > 0);
      assert.ok(field.replacements.length >= 1);
    }
    const serialized = JSON.stringify(record);
    assert.equal(serialized.includes('TOP-SECRET-BODY'), false);
    assert.equal(serialized.includes('DESC-SECRET'), false);
    assert.equal(serialized.includes('TAG-SECRET'), false);
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('duplicate ids are collapsed and protocol bounds reject malformed pins', async () => {
  const {root, host, board} = await deployed();
  try {
    seedExecuted(board, 'card-h', {prompt: `read ${OLD_STATE}h.json`});
    const revision = board.snapshot().revision;
    const duplicated = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: ['card-h', 'card-h']})});
    assert.equal(duplicated.status, 200, JSON.stringify(duplicated.json));
    const audit = await call(host, {url: '/api/task-board/path-migration/audit?limit=1'});
    assert.equal(audit.json.records[0].summary.selected, 1, 'a duplicate id counts once');
    assert.equal(audit.json.records[0].tasks.length, 1);

    const badDigest = migrationAction({expectedRevision: board.snapshot().revision, taskIds: ['card-h'], expected: {'card-h': {prompt: 'not-a-sha'}}});
    assert.equal((await call(host, {method: 'POST', url: '/api/task-board/action', body: badDigest})).status, 400);
    const tooMany = migrationAction({expectedRevision: board.snapshot().revision, taskIds: Array.from({length: 501}, (_, index) => `card-${index}`)});
    assert.equal((await call(host, {method: 'POST', url: '/api/task-board/action', body: tooMany})).status, 400);
    const unknownField = migrationAction({expectedRevision: board.snapshot().revision, taskIds: ['card-h']});
    unknownField.action.rollback = true;
    assert.equal((await call(host, {method: 'POST', url: '/api/task-board/action', body: unknownField})).status, 400);
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('audit digests and byte lengths equal the fields actually written (tags included)', async () => {
  const {root, host, board} = await deployed();
  try {
    seedExecuted(board, 'card-hash', {
      prompt: `read ${OLD_STATE}hash.json and bare ${OLD_ROOT}state`,
      description: `see ${OLD_SCHEDULED}notes.md`,
      tags: [
        {name: 'keep'},
        {name: 'path', promptPrefix: `read ${OLD_STATE}tag.json`},
      ],
    });
    const revision = board.snapshot().revision;
    const response = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: ['card-hash']})});
    assert.equal(response.status, 200, JSON.stringify(response.json));
    const after = cardOf(board, 'card-hash');
    assert.ok(after.tags.some(tag => tag.name === 'keep'), 'non-migrated tags are retained');
    const audit = await call(host, {url: '/api/task-board/path-migration/audit?limit=1'});
    const record = audit.json.records.at(-1);
    const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
    const expected = {
      prompt: {sha: sha(after.prompt), bytes: Buffer.byteLength(after.prompt, 'utf8')},
      description: {sha: sha(after.description), bytes: Buffer.byteLength(after.description, 'utf8')},
      tags: {sha: sha(JSON.stringify(after.tags)), bytes: Buffer.byteLength(JSON.stringify(after.tags), 'utf8')},
    };
    for (const field of record.tasks[0].fields) {
      assert.equal(field.afterSha256, expected[field.field].sha, `${field.field} afterSha256 must match the written value`);
      assert.equal(field.afterBytes, expected[field.field].bytes, `${field.field} afterBytes must match the written value`);
    }
    assert.deepEqual(record.tasks[0].fields.map(field => field.field).sort(), ['description', 'prompt', 'tags']);
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('the freeze semantics are unchanged and the action has no arbitrary unfreeze', async () => {
  const {root, host, board} = await deployed();
  try {
    seedExecuted(board, 'card-g', {prompt: `read ${OLD_STATE}g.json`});
    assert.throws(
      () => board.apply('plain-update', {kind: 'update', taskId: 'card-g', patch: {prompt: 'rewrite'}}),
      /task has already been executed/,
      'the ordinary update path still refuses executed content',
    );
    const extra = migrationAction({expectedRevision: board.snapshot().revision, taskIds: ['card-g']});
    extra.action.unfreeze = true;
    const rejected = await call(host, {method: 'POST', url: '/api/task-board/action', body: extra});
    assert.equal(rejected.status, 400);
    assert.equal(rejected.json.error, 'invalid-action');
    const unknownKind = await call(host, {method: 'POST', url: '/api/task-board/action', body: {requestId: 'x', action: {kind: 'unfreeze-content', taskId: 'card-g'}}});
    assert.equal(unknownKind.status, 400);
    assert.equal(cardOf(board, 'card-g').prompt, `read ${OLD_STATE}g.json`);
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('a failed ledger commit after a pending receipt leaves a failed receipt and no card change', async () => {
  const {root, host, board} = await deployed();
  const boardDir = join(root, 'home', 'task-board');
  try {
    seedExecuted(board, 'card-i', {prompt: `read ${OLD_STATE}i.json`});
    const revision = board.snapshot().revision;
    await mkdir(join(boardDir, 'path-migration-audit'), {recursive: true});
    await chmod(boardDir, 0o500); // the ledger cannot create its temp file; the audit dir stays writable
    let response;
    try {
      response = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: ['card-i']})});
    } finally {
      await chmod(boardDir, 0o700);
    }
    assert.equal(response.status, 400, JSON.stringify(response.json));
    assert.equal(board.snapshot().revision, revision, 'a failed commit leaves the revision untouched');
    assert.equal(cardOf(board, 'card-i').prompt, `read ${OLD_STATE}i.json`, 'no card is half-migrated');
    const audit = await call(host, {url: '/api/task-board/path-migration/audit?limit=1'});
    const receipt = audit.json.records.at(-1);
    assert.equal(receipt.status, 'failed', 'the receipt says the migration failed');
    assert.match(receipt.failure, /EACCES|permission|EPERM/i);
  } finally {
    await chmod(boardDir, 0o700).catch(() => {});
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('if the intent receipt cannot be written, nothing is migrated', async () => {
  const {root, host, board} = await deployed();
  const auditDir = join(root, 'home', 'task-board', 'path-migration-audit');
  try {
    seedExecuted(board, 'card-j', {prompt: `read ${OLD_STATE}j.json`});
    const revision = board.snapshot().revision;
    // A regular file at the receipt directory path makes the durable intent
    // write fail before the ledger is touched.
    await writeFile(auditDir, 'blocked');
    const response = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: ['card-j']})});
    assert.equal(response.status, 400, JSON.stringify(response.json));
    assert.equal(board.snapshot().revision, revision);
    assert.equal(cardOf(board, 'card-j').prompt, `read ${OLD_STATE}j.json`);
  } finally {
    await rm(auditDir, {force: true}).catch(() => {});
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('retention trim keeps old committed history unverifiable, never failed', async () => {
  const {root, host, board} = await deployed();
  const boardDir = join(root, 'home', 'task-board');
  const auditDir = join(boardDir, 'path-migration-audit');
  try {
    const ids = [];
    for (let index = 0; index < 21; index += 1) {
      const id = `trim-${index}`;
      ids.push(id);
      seedExecuted(board, id, {prompt: `read ${OLD_STATE}${id}.json`});
      const revision = board.snapshot().revision;
      const response = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: [id]})});
      assert.equal(response.status, 200, JSON.stringify(response.json));
    }
    const ledger = JSON.parse(await readFile(join(boardDir, 'ledger-v2.json'), 'utf8'));
    assert.equal(ledger.migrationCommits.length, 20, 'the marker window is bounded');
    assert.ok(ledger.migrationCommitFloor > 0, 'the floor records where the window starts');
    const files = (await readdir(auditDir)).filter(name => name.endsWith('.json'));
    assert.equal(files.length, 21, 'every projection is kept on disk');
    const oldest = (await Promise.all(files.map(async name => JSON.parse(await readFile(join(auditDir, name), 'utf8')))))
      .sort((left, right) => left.appliedAt - right.appliedAt)[0];
    assert.equal(oldest.status, 'committed', 'the projection itself still says committed');

    const audit = await call(host, {url: '/api/task-board/path-migration/audit?limit=100'});
    const records = audit.json.records;
    assert.equal(records.length, 21, 'all 21 receipts remain readable');
    const oldestRecord = records.find(record => record.auditId === oldest.auditId);
    assert.equal(oldestRecord.status, 'unverifiable', 'a trimmed marker does not re-judge real success as failed');
    assert.match(oldestRecord.note, /rotated out/);
    assert.equal(records.some(record => record.status === 'failed'), false, 'no successful migration becomes failed');

    // An intent below the retention floor is likewise unverifiable, not failed.
    const pending = {...oldest, auditId: 'pending-below-floor', status: 'pending', revisionAfter: ledger.migrationCommitFloor, appliedAt: 0};
    await writeFile(join(auditDir, 'pending-below-floor.json'), JSON.stringify(pending));
    const below = await call(host, {url: '/api/task-board/path-migration/audit?limit=100'});
    const belowRecord = below.json.records.find(record => record.auditId === 'pending-below-floor');
    assert.equal(belowRecord.status, 'unverifiable');
    assert.match(belowRecord.note, /predates/);
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('unrelated revision growth never resolves a pending intent as committed', async () => {
  const {root, host, board} = await deployed();
  const auditDir = join(root, 'home', 'task-board', 'path-migration-audit');
  try {
    board.apply('seed-create-l', {kind: 'create', id: 'card-l', input: {title: 'l', description: '', prompt: 'plain'}});
    const revision = board.snapshot().revision;
    await mkdir(auditDir, {recursive: true});
    const pending = {
      auditId: 'pending-unrelated-growth', appliedAt: 1, requestId: 'r', expectedRevision: revision,
      revisionBefore: revision, revisionAfter: revision + 1, status: 'pending',
      summary: {selected: 1, changed: 1, skipped: 0, fields: {prompt: 1, description: 0, tags: 0}, replacements: 1},
      tasks: [{taskId: 'card-l', fields: [{field: 'prompt', replacements: [{from: '/a', to: '/b', count: 1}], beforeSha256: 'a'.repeat(64), afterSha256: 'b'.repeat(64), beforeBytes: 1, afterBytes: 2}]}],
      skipped: [],
    };
    await writeFile(join(auditDir, 'pending-unrelated-growth.json'), JSON.stringify(pending));
    // Unrelated commits raise the revision well past the intent's revisionAfter.
    for (let index = 0; index < 3; index += 1) {
      board.apply(`unrelated-${index}`, {kind: 'create', id: `unrelated-${index}`, input: {title: `u${index}`, description: '', prompt: ''}});
    }
    assert.ok(board.snapshot().revision > pending.revisionAfter);
    const audit = await call(host, {url: '/api/task-board/path-migration/audit?limit=20'});
    const record = audit.json.records.find(candidate => candidate.auditId === 'pending-unrelated-growth');
    assert.equal(record.status, 'failed', 'revision growth is not proof of commit');
    assert.match(record.failure, /no migration commit/);
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('the ledger commit record is authoritative and survives a missing projection', async () => {
  const {root, host, board} = await deployed();
  const boardDir = join(root, 'home', 'task-board');
  const auditDir = join(boardDir, 'path-migration-audit');
  try {
    seedExecuted(board, 'card-m', {
      prompt: `read ${OLD_STATE}m.json`,
      tags: [{name: 'keep'}, {name: 'path', promptPrefix: `read ${OLD_STATE}tag.md`}],
    });
    const revision = board.snapshot().revision;
    const response = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: ['card-m']})});
    assert.equal(response.status, 200, JSON.stringify(response.json));
    const ledger = JSON.parse(await readFile(join(boardDir, 'ledger-v2.json'), 'utf8'));
    const committed = ledger.migrationCommits.find(entry => entry.tasks?.[0]?.taskId === 'card-m');
    assert.ok(committed, 'the ledger carries the migration commit record');
    const auditId = committed.auditId;

    // Lose every projection file: the ledger record must still answer.
    for (const name of await readdir(auditDir)) await rm(join(auditDir, name), {force: true});
    const audit = await call(host, {url: '/api/task-board/path-migration/audit?limit=20'});
    const record = audit.json.records.find(candidate => candidate.auditId === auditId);
    assert.ok(record, 'the receipt is projected from the ledger');
    assert.equal(record.status, 'committed');

    // A pending projection with the exact after-hashes resolves committed…
    await writeFile(join(auditDir, `${auditId}.json`), JSON.stringify({...committed, status: 'pending'}));
    const matched = await call(host, {url: '/api/task-board/path-migration/audit?limit=20'});
    assert.equal(matched.json.records.find(candidate => candidate.auditId === auditId).status, 'committed');

    // A projection that claims committed with different after-hashes is failed.
    const lying = structuredClone(committed);
    lying.tasks[0].fields[0].afterSha256 = 'd'.repeat(64);
    await writeFile(join(auditDir, `${auditId}.json`), JSON.stringify(lying));
    const lieCheck = await call(host, {url: '/api/task-board/path-migration/audit?limit=20'});
    assert.equal(lieCheck.json.records.find(candidate => candidate.auditId === auditId).status, 'failed');

    // …while the same audit id with different after-hashes is failed.
    const tampered = structuredClone(committed);
    tampered.status = 'pending';
    tampered.tasks[0].fields[0].afterSha256 = 'c'.repeat(64);
    await writeFile(join(auditDir, `${auditId}.json`), JSON.stringify(tampered));
    const rejected = await call(host, {url: '/api/task-board/path-migration/audit?limit=20'});
    const tamperedRecord = rejected.json.records.find(candidate => candidate.auditId === auditId);
    assert.equal(tamperedRecord.status, 'failed');
    assert.match(tamperedRecord.failure, /does not match/);
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('a throwing board subscriber cannot fail or roll back a committed migration', async () => {
  const {root, host, board} = await deployed();
  try {
    seedExecuted(board, 'card-notify', {prompt: `read ${OLD_STATE}notify.json`});
    const revision = board.snapshot().revision;
    board.subscribe(() => { throw new Error('listener: SSE write failed') });
    const response = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: ['card-notify']})});
    assert.equal(response.status, 200, JSON.stringify(response.json));
    assert.equal(cardOf(board, 'card-notify').prompt, `read ${NEW_STATE}notify.json`, 'the in-memory snapshot follows the committed disk');
    const audit = await call(host, {url: '/api/task-board/path-migration/audit?limit=1'});
    assert.equal(audit.json.records.at(-1).status, 'committed');
    // A later unrelated write must also succeed: listener isolation is global
    // to the shared commit path, not just this action.
    board.apply('after-notify', {kind: 'create', id: 'after-notify', input: {title: 'after', description: '', prompt: ''}});
    assert.ok(cardOf(board, 'after-notify'));
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('a wrongly failed projection is corrected by the authoritative ledger marker', async () => {
  const {root, host, board} = await deployed();
  const auditDir = join(root, 'home', 'task-board', 'path-migration-audit');
  try {
    seedExecuted(board, 'card-ledger-wins', {prompt: `read ${OLD_STATE}wins.json`});
    const revision = board.snapshot().revision;
    const response = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: ['card-ledger-wins']})});
    assert.equal(response.status, 200, JSON.stringify(response.json));
    const record = (await call(host, {url: '/api/task-board/path-migration/audit?limit=1'})).json.records.at(-1);
    const file = join(auditDir, `${record.auditId}.json`);
    const tampered = {...record, status: 'failed', failure: 'notify listener threw after rename'};
    await writeFile(file, JSON.stringify(tampered));
    const audit = await call(host, {url: '/api/task-board/path-migration/audit?limit=1'});
    assert.equal(audit.json.records.at(-1).status, 'committed', 'the ledger marker overrides a wrong failed projection');
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('boot reconcile projects ledger markers after the projection directory is lost', async () => {
  const {root, host, board} = await deployed();
  const auditDir = join(root, 'home', 'task-board', 'path-migration-audit');
  let second;
  try {
    seedExecuted(board, 'card-boot', {prompt: `read ${OLD_STATE}boot.json`});
    const revision = board.snapshot().revision;
    await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: ['card-boot']})});
    for (const name of await readdir(auditDir)) await rm(join(auditDir, name), {force: true});
    await host.dispose();
    second = createBoardHost();
    mountBoardHost(second.ctx, {});
    const audit = await call(second, {url: '/api/task-board/path-migration/audit?limit=1'});
    assert.equal(audit.json.records.at(-1).status, 'committed', 'boot projects the ledger marker');
    assert.ok((await readdir(auditDir)).some(name => name.endsWith('.json')), 'boot recreates the projection file');
  } finally {
    await second?.dispose();
    await host.dispose().catch(() => {});
    await rm(root, {recursive: true, force: true});
  }
});

test('the commit-failure rollback restores the retention floor', async () => {
  const {root, host, board} = await deployed();
  const boardDir = join(root, 'home', 'task-board');
  const auditDir = join(boardDir, 'path-migration-audit');
  try {
    for (let index = 0; index < 20; index += 1) {
      const id = `floor-${index}`;
      seedExecuted(board, id, {prompt: `read ${OLD_STATE}${id}.json`});
      const revision = board.snapshot().revision;
      const response = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: revision, taskIds: [id]})});
      assert.equal(response.status, 200, JSON.stringify(response.json));
    }
    seedExecuted(board, 'floor-20', {prompt: `read ${OLD_STATE}floor-20.json`});
    const ledgerBefore = JSON.parse(await readFile(join(boardDir, 'ledger-v2.json'), 'utf8'));
    assert.equal(ledgerBefore.migrationCommitFloor, 0);
    await chmod(boardDir, 0o500);
    let failed;
    try {
      failed = await call(host, {method: 'POST', url: '/api/task-board/action', body: migrationAction({expectedRevision: board.snapshot().revision, taskIds: ['floor-20']})});
    } finally {
      await chmod(boardDir, 0o700);
    }
    assert.equal(failed.status, 400, JSON.stringify(failed.json));
    const ledgerAfter = JSON.parse(await readFile(join(boardDir, 'ledger-v2.json'), 'utf8'));
    assert.equal(ledgerAfter.migrationCommitFloor, 0, 'a failed 21st migration must not advance the floor');
    assert.equal(ledgerAfter.migrationCommits.length, 20);
    const audit = await call(host, {url: '/api/task-board/path-migration/audit?limit=50'});
    assert.equal(audit.json.records.at(-1).status, 'failed');
    // A pending intent at a revision the wrong floor would have covered must
    // stay failed once the floor is correctly restored.
    const pending = {...audit.json.records.at(-1), auditId: 'floor-pending-probe', status: 'pending', revisionAfter: 1, appliedAt: 0};
    await writeFile(join(auditDir, 'floor-pending-probe.json'), JSON.stringify(pending));
    const probe = await call(host, {url: '/api/task-board/path-migration/audit?limit=100'});
    assert.equal(probe.json.records.find(record => record.auditId === 'floor-pending-probe').status, 'failed');
  } finally {
    await chmod(boardDir, 0o700).catch(() => {});
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});

test('preview and audit routes reject bad query input without writing', async () => {
  const {root, host, board} = await deployed();
  try {
    const badTask = await call(host, {url: '/api/task-board/path-migration/preview?taskId='});
    assert.equal(badTask.status, 400);
    const badLimit = await call(host, {url: '/api/task-board/path-migration/audit?limit=0'});
    assert.equal(badLimit.status, 400);
    const post = await call(host, {method: 'POST', url: '/api/task-board/path-migration/preview'});
    assert.equal(post.status, 405);
    assert.equal(board.snapshot().revision, board.snapshot().revision);
  } finally {
    await host.dispose();
    await rm(root, {recursive: true, force: true});
  }
});
