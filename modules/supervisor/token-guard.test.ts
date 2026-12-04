import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createFollowUpQueue} from './followups.mjs';
import {createRemoteBridge} from './remote.mjs';
import {describeFindings, sanitizeForDispatch, scanSensitive, secretEnvValues} from './token-guard.mjs';

// Fabricated values only: this test must never depend on, print or persist a real credential.
// Assembled from short fragments so no long token-shaped literal exists in the file.
const ENV_SECRET = ['env', '0a1b2c3d4e5f6071'].join('-');
const PROMPT_SECRET = ['prompt', '9f8e7d6c5b4a3021'].join('-');
// 32 chars, mixed case and digits: exercises the bare-token rule, is not a hex digest.
const OPAQUE_TOKEN = ['xK9m', 'Q2wL', '5nR8', 'tB4v', 'C6dF', '1gH3', 'jK7p', 'S0qZ'].join('');
// Built at runtime so the literal template syntax never appears in this file verbatim.
const placeholder = (name = 'NAME') => ['{{', name, '}}'].join('');

test('a loaded credential and an opaque bearer token are masked; only kind and position are recorded', () => {
  const text = `请先用 ${ENV_SECRET} 登录，再带 Authorization: Bearer ${OPAQUE_TOKEN} 调用接口。`;
  const scan = scanSensitive(text, {env: {DSH_DEMO_API_KEY: ENV_SECRET}});
  assert.equal(scan.clean, false);
  const kinds = scan.findings.map(finding => finding.kind);
  assert.ok(kinds.includes('env-secret'));
  assert.ok(kinds.includes('bearer-token'));
  for (const finding of scan.findings) {
    assert.ok(Number.isInteger(finding.start) && Number.isInteger(finding.length));
    assert.equal(finding.end, finding.start + finding.length);
    assert.equal('value' in finding, false, 'findings never carry the matched value');
  }
  assert.ok(scan.findings.some(finding => finding.source === 'DSH_DEMO_API_KEY'), 'the variable name is safe to record');
  assert.ok(!scan.redacted.includes(ENV_SECRET));
  assert.ok(!scan.redacted.includes(OPAQUE_TOKEN));
  assert.ok(scan.redacted.includes('[redacted:env-secret]'));
  assert.ok(scan.redacted.includes('[redacted:bearer-token]'));
  assert.ok(!JSON.stringify(scan.findings).includes(ENV_SECRET));
  assert.ok(!JSON.stringify(scan.findings).includes(OPAQUE_TOKEN));
  assert.ok(!describeFindings(scan.findings).includes(ENV_SECRET));
});

test('ordinary instructions, sha256 checksums and workspace paths pass unchanged', () => {
  const text = '请核对 sha256 3f786850e387550fdab836ed7e6dc881de23001b 与 '
    + '/data/workspace/state/dsh-plugin-mainline-20261122/evidence/probe-token-fix.json，然后运行 node --test。';
  const scan = scanSensitive(text, {env: {PATH: '/usr/bin', HOME: '/root', DSH_AUTH_MODE: 'enabled'}});
  assert.equal(scan.clean, true);
  assert.deepEqual(scan.findings, []);
  assert.equal(scan.redacted, text);
});

test('an unresolved placeholder is refused at dispatch while plain text is sent untouched', () => {
  const blocked = sanitizeForDispatch(`请执行 ${placeholder('TASK_TEXT')} 并回报。`);
  assert.equal(blocked.blocked, true);
  assert.ok(blocked.findings.some(finding => finding.kind === 'placeholder'));
  assert.ok(!JSON.stringify(blocked.findings).includes(placeholder('TASK_TEXT')));
  const pass = sanitizeForDispatch('请执行任务并把结果写进证据文件。');
  assert.equal(pass.blocked, false);
  assert.equal(pass.redactions, 0);
  assert.equal(pass.redacted, '请执行任务并把结果写进证据文件。');
});

test('secret-looking names only match credential values, never booleans or short switches', () => {
  const env = {DSH_DEMO_TOKEN: 'true', OTHER_SECRET: 'dev', REAL_API_KEY: 'k'.repeat(32)};
  const values = secretEnvValues(env).map(item => item.name);
  assert.deepEqual(values, ['REAL_API_KEY']);
});

test('a follow-up is masked before it is persisted', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-token-followup-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  process.env.DSH_TEST_FOLLOWUP_TOKEN = ENV_SECRET;
  t.after(() => { delete process.env.DSH_TEST_FOLLOWUP_TOKEN; });
  const statePath = join(root, 'queue.json');
  const task = {id: 'task', executions: [{id: 'run-1', sessionId: 'worker', startedAt: 1}]};
  const queue = await createFollowUpQueue({statePath, getTask: () => task, rework() {}});
  t.after(() => queue.close());
  const row = await queue.enqueue({id: 'request-1', taskId: 'task', text: `继续处理 ${ENV_SECRET}`, initiatedBy: 'supervisor'});
  assert.ok(!row.text.includes(ENV_SECRET));
  assert.ok(row.text.includes('[redacted:env-secret]'));
  assert.deepEqual(row.redactions.map(finding => finding.kind), ['env-secret']);
  const persisted = await readFile(statePath, 'utf8');
  assert.ok(!persisted.includes(ENV_SECRET), 'the credential never reaches the durable queue');
  assert.ok(!persisted.includes('"value"'));
});

test('a remote prompt is masked before it is persisted and sent', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-token-prompt-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  process.env.DSH_TEST_PROMPT_TOKEN = PROMPT_SECRET;
  t.after(() => { delete process.env.DSH_TEST_PROMPT_TOKEN; });
  const sent = [];
  const execute = async (binary, args, source) => {
    const encoded = source.match(/REQUEST=json.loads\(base64.b64decode\('([^']+)'\)\)/)[1];
    const request = JSON.parse(Buffer.from(encoded, 'base64').toString());
    sent.push(request);
    if (request.action === 'status') return JSON.stringify({ok: true, value: {session: {projections: {asOfSeq: 0}}}});
    if (request.action === 'prompt') return JSON.stringify({ok: true, value: {accepted: true}});
    throw new Error('unexpected action');
  };
  const machine = {id: 'mac', label: 'Mac', sshHost: 'mac', port: 3085, dshHome: '/lab', workspaceRoots: ['/lab/workspace']};
  const statePath = join(root, 'remote.json');
  const bridge = createRemoteBridge({remoteMachines: [machine], remoteStatePath: statePath}, {execute});
  const reply = await bridge.prompt('mac', 's1', `执行任务，密钥 ${PROMPT_SECRET}，令牌 ${OPAQUE_TOKEN}`, {requestId: 'secret-prompt', supervisorSessionId: 'parent'});
  const promptCall = sent.find(request => request.action === 'prompt');
  assert.ok(!promptCall.text.includes(PROMPT_SECRET));
  assert.ok(!promptCall.text.includes(OPAQUE_TOKEN));
  assert.ok(promptCall.text.includes('[redacted:env-secret]'));
  assert.ok(promptCall.text.includes('[redacted:bearer-token]'));
  assert.deepEqual(reply.redactions.map(finding => finding.kind).sort(), ['bearer-token', 'env-secret']);
  const task = (await bridge.tasks())[0];
  assert.ok(!task.prompt.includes(PROMPT_SECRET));
  assert.deepEqual(task.redactions.map(finding => finding.kind).sort(), ['bearer-token', 'env-secret']);
  assert.ok(!(await readFile(statePath, 'utf8')).includes(PROMPT_SECRET), 'the credential never reaches the state file');
  // A placeholder is refused before any remote call.
  const before = sent.length;
  await assert.rejects(bridge.prompt('mac', 's1', `执行 ${placeholder('TASK_TEXT')}`, {requestId: 'placeholder', supervisorSessionId: 'parent'}), {code: 'placeholder_in_prompt'});
  assert.equal(sent.length, before);
});
