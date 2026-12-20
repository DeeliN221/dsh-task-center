import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { ExecutionController } from '../modules/dispatch/execution.mjs';
import { openWorkLedger } from '../modules/dispatch/ledger.mjs';
import { plan, segments } from '../modules/dispatch/steward-plan.mjs';
import { ImSteward } from '../modules/dispatch/steward.mjs';
import { StewardStore, stewardSettings, digest } from '../modules/dispatch/steward-store.mjs';

const worker = {id: 'local', description: 'Test worker', provider: 'fixture', model: 'test', reasoningEffort: 'high'};
const endpoints = ['weixin', 'feishu', 'wecom', 'wecomApp'].map((channel, i) => ({channel, botId: 'bot', account: digest(String(i))}));
const routes = endpoints.map((e, i) => ({...e, senderId: `sender${i}`, chatId: i === 1 ? 'p2p' : `sender${i}`}));
const [wx, fs, wc] = routes;

async function eventually(condition, description = 'expected state') {
  const until = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() > until) assert.fail(`Timed out waiting for ${description}`);
    await delay(5);
  }
}

function setup(t, overrides = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'steward-test-')));
  const state = join(dir, 'private');
  const options = {enabled: true, site: 'https://example.invalid', dispatch: true, notify: true, crossRead: true, crossWrite: true,
    projects: [{name: '报价', cwd: dir}, {name: '网站', cwd: dir, keywords: ['登录']}], retryMs: 50, ...overrides};
  const settings = stewardSettings(options, [dir], [worker], worker.id);
  const sessions = new Map(), sent = [], prompts = [], appends = [], logs = [], models = [];
  const env = {dir, settings, sessions, sent, prompts, appends, logs, models, visible: true, permitted: true, online: true,
    auto: '', failures: [], unknownAppend: false};
  const im = {
    async stewardEndpoints() { return endpoints; },
    async stewardRoute(channel, botId, account, senderId, chatId) {
      return {channel, botId, account, senderId, chatId, chatType: 'direct', digest: digest(channel, botId, account, senderId, chatId), conversationKey: chatId};
    },
    canSteward(target, {strict = false} = {}) {
      if (!env.online && strict) throw Object.assign(new Error('offline'), {code: 'bot-not-connected'});
      return env.online && env.permitted && endpoints.some(e => e.channel === target.channel && e.account === target.account && e.botId === target.botId);
    },
    async sendSteward(target, text, {signal}) {
      signal.throwIfAborted();
      sent.push({target, text, signal});
      const code = env.failures.shift();
      if (code) throw Object.assign(new Error(code), {code});
      return {status: 'sent', messageIds: [`out-${sent.length}`]};
    },
  };
  const model = {async *stream(req) {
    const data = JSON.parse(req.messages[0].content[0].text);
    models.push({...req, data});
    yield {type: 'text-delta', text: data.opinions ? data.opinions.map(o => o.opinion).join('，') : data.material};
    yield {type: 'finish', reason: {kind: 'stop'}};
  }};
  const event = (s, type, data) => s.events.push({type, data, seq: s.events.length + 1});
  function begin(sid, rpcId, text) {
    const s = sessions.get(sid);
    assert.equal(s.running, false);
    s.running = true;
    event(s, 'turn/start', {turn: ++s.turn});
    event(s, 'user/message', {turn: s.turn, source: {kind: 'user', rpcId}, content: [{type: 'text', text}]});
  }
  function finish(sid, text = '比较结果', kind = 'completed', notify = true) {
    const s = sessions.get(sid);
    assert.ok(s.running);
    event(s, 'assistant/message', {turn: s.turn, message: {content: [{type: 'text', text}]}});
    event(s, 'turn/end', {turn: s.turn, reason: {kind}});
    s.running = false;
    if (notify) { env.service.sessionChanged(sid); env.steward.sessionChanged(sid); }
  }
  const native = {
    async observe(sid) { return structuredClone(sessions.get(sid) ?? null); },
    async prepare(row) {
      const sid = env.replacement ?? row.sessionId;
      sessions.set(sid, {running: false, cwd: row.work.cwd, events: [], turn: 0});
      return sid;
    },
    async prompt(row, check) {
      assert.ok(!check || check());
      prompts.push(row);
      begin(row.executionSessionId, row.requestId, row.work.prompt);
      if (env.auto) finish(row.executionSessionId, env.auto, 'completed', false);
    },
    async append(row, input) {
      assert.ok(input.isAuthorized());
      appends.push({sid: row.executionSessionId, ...input});
      if (env.unknownAppend) throw new Error('lost acknowledgement');
      begin(row.executionSessionId, input.requestId, input.content);
    },
  };
  const log = msg => logs.push(msg);
  function start() {
    const lifetime = new AbortController();
    const signal = lifetime.signal;
    const db = new StewardStore(state, settings);
    const ledger = openWorkLedger(state);
    const service = new ExecutionController({ledger, native, roots: [dir], workers: [worker], signal, log, canAdmit: row => steward.canAdmit(row)});
    const steward = new ImSteward({db, native, service, im: () => im, visible: () => env.visible, model: () => model, defaults: () => env.defaults, signal, log});
    const stop = ledger.subscribe(row => steward.changed(row.id));
    Object.assign(env, {db, service, native, model, im, steward, close: async () => {
      stop(); lifetime.abort(); await Promise.all([service.close(), steward.close()]);
    }});
    service.recover(); steward.recover();
  }
  start();
  t.after(async () => {
    await env.close();
    assert.ok(dir.startsWith(join(realpathSync(tmpdir()), 'steward-test-')));
    rmSync(dir, {recursive: true, force: true});
  });
  let sequence = 0;
  const receive = (route, text, extra = {}) => env.steward.receive({...route, text, messageId: `m-${++sequence}`, ...extra});
  const bind = async (route, dispatch = true) => {
    const {code} = await env.steward.manage({...route, action: 'issue', dispatch});
    const claimed = await receive(route, `绑定管家 ${code}`);
    const {pending} = await env.steward.manage({action: 'list'});
    const {id, match} = pending.find(p => p.channel === route.channel);
    assert.ok(match && claimed.reply.includes(match));
    const result = await env.steward.manage({action: 'confirm', id, match});
    assert.ok(!JSON.stringify(result).includes('digest'));
    return result.bindings.find(b => b.channel === route.channel && b.senderId === route.senderId).id;
  };
  return Object.assign(env, {receive, bind, finish, begin, restart: async () => { await env.close(); start(); },
    tasks: () => env.db.list('task'), settled: async () => { await env.steward.tail; await Promise.resolve(); await env.steward.tail; }});
}

test('only the owner can confirm a fresh claim from the intended bot and dispatch is opt-in', async t => {
  const s = setup(t, {dispatch: false});
  assert.equal(stewardSettings(undefined, [], [], ''), undefined);
  assert.throws(() => stewardSettings({enabled: true, site: 'http://example.invalid'}, [], [], ''));
  assert.equal(await s.steward.manage({...wx, action: 'issue', dispatch: true}), undefined);
  const issued = await s.steward.manage({...wx, action: 'issue', dispatch: false});
  assert.match((await s.receive(fs, `绑定管家 ${issued.code}`)).reply, /无效/);
  assert.match((await s.receive(wx, `绑定管家 ${issued.code}`)).reply, /核对/);
  assert.match((await s.receive(wx, `绑定管家 ${issued.code}`)).reply, /无效/);
  assert.equal(await s.steward.manage({action: 'confirm', id: issued.pending[0].id, match: 'bad'}), undefined);
  await s.bind(wx, false);
  assert.match((await s.receive(wx, '对比甲乙两份报价')).reply, /未开启/);
  assert.equal((await s.receive(wx, '早上好')).handled, false);
  assert.equal(s.tasks().length, 0);
});

test('private requests, calculations and follow-ups keep only two original sessions across restarts', async t => {
  const s = setup(t);
  await s.bind(wx); await s.bind(fs); await s.bind(wc);
  const first = {messageId: 'persisted'};
  const one = await s.receive(wx, '对比甲乙两份报价', first);
  assert.match(one.reply, /已登记/);
  assert.match((await s.receive(wx, '月费800元全年多少？')).reply, /9,600 元/);
  await s.receive(wx, '再排查网站登录慢的原因');
  await eventually(() => s.sent.length === 2);
  assert.equal(s.prompts.length, 2);
  const {id, sid} = s.tasks()[0];
  assert.ok(s.sent[0].text.includes(sid));
  assert.ok((await s.receive(fs, '报价比到哪了')).reply.includes(sid));
  await s.receive(wx, '报价里也算上安装费');
  await s.receive(wc, '报价再算三年总价');
  assert.equal(s.tasks()[0].inputs.length, 2);
  assert.equal(s.appends.length, 0);
  await s.restart();
  assert.equal((await s.receive(wx, '对比甲乙两份报价', first)).reply, undefined);
  assert.match((await s.receive(wx, '新内容', first)).reply, /变化/);
  s.finish(sid, '过时的第一轮');
  await eventually(() => s.appends.length === 1);
  assert.match(s.appends[0].content, /安装费/);
  s.finish(sid, '过时的第二轮');
  await eventually(() => s.appends.length === 2);
  assert.match(s.appends[1].content, /三年总价/);
  assert.ok(s.appends.every(a => a.sid === sid));
  s.finish(sid, '三年含安装费');
  await eventually(() => s.sent.length === 3);
  assert.ok(s.sent.every(item => item.target.channel === 'weixin' && !item.text.includes('过时')));
  assert.match(s.sent[2].text, /待你验收.*\n三年含安装费/);
  assert.match((await s.receive(fs, `验收通过 #${id.slice(0, 8)}`)).reply, /已验收/);
  await s.settled();
  assert.equal(s.tasks()[0].phase, 'accepted');
  assert.equal(s.sessions.size, 2);
  assert.equal(s.sent.length, 3);
});

test('split independent goals and clarify two similar tasks without guessing or losing the original input', async t => {
  const s = setup(t);
  await s.bind(wx);
  await s.receive(wx, '对比甲乙报价，另外排查网站登录慢');
  await s.receive(wx, '对比丙丁报价');
  await eventually(() => s.sent.length === 3);
  const result = await s.receive(wx, '把那份加上运费');
  assert.match(result.reply, /要补充哪一项/);
  const chosen = s.tasks().find(t => result.reply.split('\n')[1].includes(t.id.slice(0, 8)));
  assert.equal((await s.receive(wx, '你好')).handled, false);
  assert.match((await s.receive(wx, '第一份')).reply, /已排队/);
  const queued = s.tasks().filter(t => t.inputs.length);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].id, chosen.id);
  assert.equal(queued[0].inputs[0].prompt, '把那份加上运费');
});

test('unbound, impersonated, replaced or read-only chats cannot mutate tasks or replay a private reply', async t => {
  const s = setup(t, {crossRead: false, crossWrite: false});
  const owner = await s.bind(wx);
  await s.bind(fs, false);
  await s.receive(wx, '对比甲乙报价', {asyncDispatch: false});
  assert.equal(s.tasks().length, 0);
  const r = await s.receive(wx, '对比甲乙报价');
  r.onSent(['receipt']);
  await eventually(() => s.sent.length === 1);
  const key = '#' + s.tasks()[0].id.slice(0, 8);
  for (const other of [fs, {...wx, senderId: 'other'}, {...wx, account: digest('other')}, {...wx, chatId: 'wrong'}]) {
    const query = await s.receive(other, key);
    assert.doesNotMatch(query.reply ?? '', /甲乙|session-/);
    await s.receive(other, `补充运费 ${key}`, {replyTo: {messageId: 'receipt'}});
  }
  assert.equal(s.tasks()[0].inputs.length, 0);
  await s.receive(wx, '补充运费', {replyTo: {messageId: 'receipt'}});
  await s.steward.manage({action: 'revoke', id: owner});
  assert.equal(r.isAuthorized(), false);
  s.finish(s.tasks()[0].sid);
  await s.settled();
  assert.equal(s.appends.length, 0);
  assert.equal(s.sent.length, 1);
  await s.bind(wx);
  assert.doesNotMatch((await s.receive(wx, key)).reply, /甲乙|session-/);
});

test('visibility and file verification gate promotion, notification and acceptance', async t => {
  const s = setup(t);
  s.settings.projects[0].artifacts = ['result.txt'];
  s.replacement = 'session-00000000-0000-4000-8000-000000000001';
  s.visible = false;
  s.auto = '已比较';
  await s.bind(wx);
  await s.receive(wx, '对比报价');
  await eventually(() => s.tasks()[0].failure === 'TASK_LINK_PENDING');
  assert.equal(s.steward.records()[0].sessionId, undefined);
  assert.equal(s.sent.length, 0);
  s.visible = true;
  const {id} = s.tasks()[0];
  s.steward.changed(id);
  await eventually(() => s.tasks()[0].phase === 'incomplete');
  assert.doesNotMatch((await s.receive(wx, '报价进度')).reply, /待你验收|已比较/);
  assert.equal(s.steward.records()[0].sessionId, s.replacement);
  writeFileSync(join(s.dir, 'result.txt'), 'one');
  s.steward.changed(id);
  await eventually(() => s.tasks()[0].phase === 'ready');
  writeFileSync(join(s.dir, 'result.txt'), 'two');
  assert.match((await s.receive(wx, `验收通过 #${id.slice(0, 8)}`)).reply, /最新/);
});

test('the first completed observation sends one combined result and ignores a replay', async t => {
  const s = setup(t);
  s.auto = '结果';
  await s.bind(wx);
  await s.receive(wx, '对比报价');
  await eventually(() => s.db.list('notice').some(n => n.state === 'sent'));
  await s.restart(); await s.settled();
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0].text, /结果\nhttps:\/\/example.invalid\/\?session=/);
});

test('a web takeover requires explicit confirmation and hides the web content', async t => {
  const s = setup(t);
  await s.bind(wx);
  await s.receive(wx, '对比报价');
  await eventually(() => s.sent.length === 1);
  const {id, sid} = s.tasks()[0];
  await s.receive(wx, '报价再算运费');
  s.finish(sid, '老结果', 'completed', false);
  s.begin(sid, 'web', '网页输入');
  s.finish(sid, '网页私有内容');
  await eventually(() => s.tasks()[0].conflict);
  const state = (await s.receive(wx, '报价进度')).reply;
  assert.match(state, /网页有新输入/);
  assert.doesNotMatch(state, /网页私有内容|老结果/);
  assert.equal(s.appends.length, 0);
  await s.receive(wx, `仍然追加 #${id.slice(0, 8)}`);
  await eventually(() => s.appends.length === 1);
  assert.match(s.appends[0].content, /运费/);
});

test('one pending question accepts one decision and stale references cannot answer a later question', async t => {
  const s = setup(t);
  await s.bind(wx);
  await s.receive(wx, '对比报价');
  await eventually(() => s.sent.length === 1);
  const {sid} = s.tasks()[0];
  s.finish(sid, '可以等吗？', 'blocked');
  await eventually(() => s.sent.length === 2);
  const quote = {replyTo: {messageId: 'out-2'}};
  await Promise.all([s.receive(wx, '可以等', quote), s.receive(wx, '不能等', quote)]);
  await eventually(() => s.appends.length === 1);
  await s.settled();
  s.finish(sid, '选甲还是乙？', 'blocked');
  await eventually(() => s.sent.length === 3);
  assert.match((await s.receive(wx, '可以等', quote)).reply, /变化/);
  assert.equal(s.appends.length, 1);
});

test('unknown native or platform receipts are never retried blindly', async t => {
  const s = setup(t);
  await s.bind(wx);
  s.failures.push('send-result-unknown');
  await s.receive(wx, '对比报价');
  await eventually(() => s.sent.length === 1);
  await s.restart(); await s.settled();
  assert.equal(s.sent.length, 1);
  const {sid} = s.tasks()[0];
  await s.receive(wx, '报价再算运费');
  s.unknownAppend = true;
  s.finish(sid);
  await eventually(() => s.appends.length === 1);
  await s.restart(); await s.settled();
  assert.equal(s.appends.length, 1);
  assert.equal(s.sent.length, 1);
  assert.match((await s.receive(wx, '报价进度')).reply, /待核对/);
});

test('the owner and original chat can recover the current result without replaying an uncertain notice', async t => {
  const s = setup(t);
  await s.bind(wx); await s.bind(fs);
  s.auto = '已核对报价';
  s.failures.push('send-result-unknown');
  await s.receive(wx, '对比报价');
  await eventually(() => s.sent.length === 1);
  await s.restart(); await s.settled();
  const [row] = s.steward.records();
  assert.match(row.noticeWarning, /送达情况不明/);
  const query = `查询 #${row.id.slice(0, 8)}`;
  const {reply} = await s.receive(wx, query);
  assert.match(reply, /送达情况不明/);
  assert.match(reply, /已核对报价/);
  assert.ok(reply.includes(row.sessionId));
  assert.doesNotMatch((await s.receive(fs, query)).reply, /送达情况不明/);
  await s.settled();
  assert.equal(s.sent.length, 1);
});

test('shutdown before the first provider call preserves the last attempt for a verified restart', async t => {
  const s = setup(t, {attempts: 1});
  await s.bind(wx);
  let waiting = false;
  const original = s.im.sendSteward;
  s.im.sendSteward = (_target, _body, {signal}) => new Promise((_, reject) => {
    waiting = true;
    signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), {code: 'aborted'})), {once: true});
  });
  await s.receive(wx, '对比报价');
  await eventually(() => waiting);
  assert.equal(s.sent.length, 0);
  s.im.sendSteward = original;
  await s.restart();
  await eventually(() => s.sent.length === 1);
  await s.settled();
  assert.equal(s.db.list('notice')[0].state, 'sent');
  assert.equal(s.steward.records()[0].noticeWarning, undefined);
  await s.restart(); await s.settled();
  assert.equal(s.sent.length, 1);
});

for (const change of ['web takeover', 'revocation']) {
  test(`progress checks preserve delivery and ${change} cancels stale results across restart`, async t => {
    const s = setup(t, {attempts: 1});
    const binding = await s.bind(wx);
    s.auto = '旧结果';
    const original = s.im.sendSteward;
    let pending;
    s.im.sendSteward = (_target, _body, {signal}) => new Promise((_, reject) => {
      pending = signal;
      signal.addEventListener('abort', () => reject(Object.assign(new Error('stopped'), {code: 'aborted'})), {once: true});
    });
    await s.receive(wx, '对比报价');
    await eventually(() => pending);
    const progress = await s.receive(wx, '报价进度');
    assert.match(progress.reply, /旧结果/);
    assert.doesNotMatch(progress.reply, /送达情况不明|未发出/);
    assert.equal(pending.aborted, false);
    const {sid} = s.tasks()[0];
    if (change === 'web takeover') {
      s.begin(sid, 'web-takeover', '网页重新调整方案');
      s.steward.sessionChanged(sid, true);
    } else {
      await s.steward.manage({action: 'revoke', id: binding});
    }
    assert.equal(pending.aborted, true);
    await eventually(() => s.db.list('notice').some(n => n.code === 'IM_SEND_ABORTED'));
    s.im.sendSteward = original;
    await s.restart(); await s.settled();
    if (change === 'web takeover') {
      assert.equal(s.tasks()[0].phase, 'web');
      assert.equal(s.steward.records()[0].summary, undefined);
      assert.doesNotMatch((await s.receive(wx, '报价进度')).reply, /旧结果|未发出/);
    } else assert.equal(s.db.active(binding), undefined);
    assert.equal(s.steward.records()[0].noticeWarning, undefined);
    assert.equal(s.sent.length, 0);
  });
}

test('a failed file cleanup cannot roll back a rebind and a restart finds revoked files', async t => {
  const s = setup(t);
  const old = await s.bind(wx);
  await s.receive(wx, '', {attachments: [{kind: 'image', load: async () => Buffer.from('sample')}]});
  const [file] = s.db.list('file');
  assert.equal(file.owner, old);
  s.steward.media.release = () => { throw new Error('busy'); };
  const next = await s.bind(wx);
  assert.notEqual(next, old);
  assert.equal(s.db.active(old), undefined);
  assert.equal(s.db.get('pair', old), undefined);
  assert.ok(s.logs.some(log => log.includes('cleanup failed')));
  await s.restart();
  assert.ok(s.db.active(next));
  assert.deepEqual(s.db.list('file'), []);
});

test('restore a completion after a temporary failure checking the original bot', async t => {
  const s = setup(t);
  await s.bind(wx);
  await s.receive(wx, '对比报价');
  await eventually(() => s.sent.length === 1);
  await s.settled();
  s.online = false;
  s.finish(s.tasks()[0].sid);
  await eventually(() => s.db.list('notice').some(n => n.kind === 'ready' && n.state === 'pending' && n.attempts === 1));
  assert.equal(s.sent.length, 1);
  s.online = true;
  await eventually(() => s.sent.length === 2);
  await s.restart(); await s.settled();
  assert.equal(s.sent.length, 2);
  assert.deepEqual(s.sent[0].target, s.sent[1].target);
  assert.match(s.sent[1].text, /比较结果/);
});

test('retry confirmed pre-send failures within budget and keep the original destination', async t => {
  const s = setup(t, {attempts: 2});
  await s.bind(wx);
  s.failures.push('bot-not-connected', 'capability-unavailable');
  await s.receive(wx, '对比报价');
  await eventually(() => s.db.list('notice').some(n => n.state === 'stopped'));
  assert.equal(s.sent.length, 2);
  assert.deepEqual(s.sent[0].target, s.sent[1].target);
});

test('load media only once, in the right private chat and revoke retained files', async t => {
  const s = setup(t, {mediaBytes: 8});
  const id = await s.bind(wx); await s.bind(fs);
  let calls = 0;
  const files = {messageId: 'image', attachments: [{kind: 'image', name: '../../x', load: async () => { calls++; return Buffer.from('sample'); }}]};
  assert.match((await s.receive(wx, '', files)).reply, /已收到附件/);
  await s.receive(wx, '', files);
  assert.match((await s.receive(fs, '根据这张图对比报价', {replyTo: {messageId: 'image'}})).reply, /无法核实/);
  await s.receive(wx, '排查网站登录');
  await s.receive(wx, '根据这张图对比报价');
  await eventually(() => s.prompts.length === 2);
  assert.equal(calls, 1);
  const prompts = s.prompts.map(p => p.work.prompt);
  assert.equal(prompts.filter(p => p.includes('attachments')).length, 1);
  const [file] = JSON.parse(prompts.find(p => p.includes('attachments')).split('\n').at(-1));
  assert.equal(readFileSync(file.path, 'utf8'), 'sample');
  assert.equal(file.path.includes('..'), false);
  await s.steward.manage({action: 'revoke', id});
  assert.equal(existsSync(file.path), false);
});

test('one current model selection serves each relevant folder and the summary', async t => {
  const s = setup(t);
  await s.bind(wx);
  const projects = ['三维地形', '一起选地点', '费用'].map((name, i) => {
    const folder = join(s.dir, String(i));
    mkdirSync(folder);
    writeFileSync(join(folder, 'AGENTS.md'), name);
    writeFileSync(join(folder, '资料.md'), `产品材料${i}`);
    return {name, cwd: s.dir, advisors: [{name, folder}]};
  });
  const options = {enabled: true, site: 'https://example.invalid', projects};
  const parse = () => stewardSettings(options, [s.dir], [worker], worker.id);
  projects[1].advisors.push(projects[0].advisors[0]);
  s.settings.projects = parse().projects;
  let selections = 0;
  s.defaults = {currentSelection: () => ({provider: 'fixture', model: `test-${++selections}`, reasoningEffort: 'medium'})};
  const result = await s.receive(wx, '哪个产品能看三维地形，两个人一起选地点方便吗，费用如何？');
  assert.match(result.reply, /产品材料0[^]*产品材料1[^]*产品材料2/);
  assert.equal(s.models.length, 4);
  assert.ok(s.models.every(r => r.model === 'test-1' && r.reasoningEffort === 'medium' && !r.tools));
  for (const [i, req] of s.models.slice(0, 3).entries()) assert.equal(req.data.material, `${projects[i].name}\n\n--- 资料.md ---\n产品材料${i}`);
  await s.receive(wx, '哪些产品能看三维地形？');
  assert.equal(s.models.length, 6);
  assert.equal(s.models.at(-1).model, 'test-2');
  assert.equal(s.tasks().length, 0);
  projects[1].advisors[1] = {name: projects[0].name, folder: s.dir};
  assert.throws(parse, /Conflicting sources/);
  projects[1].advisors[1] = {name: '甲', folder: s.dir, brief: s.dir};
  assert.throws(parse, /folder or brief/);
  projects[1].advisors[1] = {name: '甲', folder: '../甲'};
  assert.throws(parse, /absolute advisor path/);
});

test('isolated advisors see one brief each, and the final answer retains the trade-off and absence', async t => {
  const s = setup(t);
  await s.bind(wx);
  const advisors = ['甲', '乙', '丙'].map(name => ({name, brief: join(s.dir, name)}));
  s.settings.projects[0].advisors = advisors;
  writeFileSync(advisors[0].brief, '价格低900元');
  writeFileSync(advisors[1].brief, '可提供周末服务');
  symlinkSync(advisors[0].brief, advisors[2].brief);
  const result = await s.receive(wx, '两份报价怎么选？');
  assert.match(result.reply, /900.*周末[^]*丙.*不可用/);
  assert.equal(s.models.length, 3);
  assert.ok(s.models.every(r => r.reasoningEffort === 'high' && r.model === worker.model && !r.tools));
  assert.equal(s.models[0].data.material, '价格低900元');
  assert.equal(s.models[1].data.material, '可提供周末服务');
  assert.equal(s.tasks().length, 0);
});


test('distinguish a new quote from a change even with existing tasks or long whitespace', () => {
  const projects = [{name: '报价', keywords: [], advisors: []}];
  const tasks = [{id: 'abcd1234', title: '对比甲乙报价', project: '报价'}];
  for (const text of ['对比这份报价', '请对比报价，包括安装费', '做一份报价']) assert.equal(plan(text, projects, tasks).kind, 'start');
  assert.equal(plan('这个怎么样', projects, tasks), undefined);
  assert.equal(plan('把那份加上运费', projects, tasks).kind, 'add');
  assert.deepEqual(segments('1. 对比报价。\n2、排查登录慢，另外再写网站报告'), ['对比报价', '排查登录慢', '另外再写网站报告']);
  assert.equal(segments('对比报价' + '\n'.repeat(31000) + '具体要求').length, 1);
});

test('answering on the web first invalidates the original IM question after restart', async t => {
  const s = setup(t);
  await s.bind(wx);
  await s.receive(wx, '对比报价');
  await eventually(() => s.sent.length === 1);
  const {sid} = s.tasks()[0];
  s.finish(sid, '可以等吗？', 'blocked');
  await eventually(() => s.sent.length === 2);
  s.begin(sid, 'web', '网页答复');
  s.finish(sid, '网页私有内容', 'completed', false);
  await s.restart();
  await eventually(() => s.tasks()[0].phase === 'web');
  const late = await s.receive(wx, '不能等', {replyTo: {messageId: 'out-2'}});
  assert.match(late.reply, /变化|没有待答/);
  assert.doesNotMatch((await s.receive(wx, '报价进度')).reply, /网页私有内容/);
  assert.equal(s.appends.length, 0);
  assert.equal(s.sent.length, 2);
});

test('revoking the original chat blocks queued cross-channel changes and outstanding results', async t => {
  const s = setup(t);
  const id = await s.bind(wx);
  await s.bind(fs);
  await s.receive(wx, '对比报价');
  await eventually(() => s.sent.length === 1);
  const {sid} = s.tasks()[0];
  const receipt = await s.receive(wx, '报价进度');
  await s.receive(fs, '报价加上运费');
  assert.equal(s.tasks()[0].inputs.length, 1);
  await s.steward.manage({action: 'revoke', id});
  assert.equal(receipt.isAuthorized(), false);
  s.finish(sid);
  await s.restart();
  await eventually(() => s.tasks()[0].inputs.length === 0);
  await s.settled();
  assert.equal(s.appends.length, 0);
  assert.equal(s.sent.length, 1);
});

test('a late observed receipt after restart retires the pending input without a second submit', async t => {
  const s = setup(t);
  await s.bind(wx);
  await s.receive(wx, '对比报价');
  await eventually(() => s.sent.length === 1);
  const {sid} = s.tasks()[0];
  s.unknownAppend = true;
  await s.receive(wx, '报价再算运费');
  s.finish(sid, '过期的报价');
  await eventually(() => s.appends.length === 1);
  await s.settled();
  const {requestId, content} = s.appends[0];
  s.begin(sid, requestId, content);
  s.finish(sid, '含运费报价', 'completed', false);
  await s.restart();
  await eventually(() => s.sent.length === 2);
  assert.equal(s.appends.length, 1);
  assert.equal(s.tasks()[0].inputs.length, 0);
  assert.match(s.sent[1].text, /含运费报价/);
  assert.doesNotMatch(s.sent[1].text, /过期/);
});

test('a failed observation withholds the session link until a successful recovery', async t => {
  const s = setup(t);
  await s.bind(wx);
  await s.receive(wx, '对比报价');
  await eventually(() => s.sent.length === 1);
  const {sid} = s.tasks()[0];
  s.finish(sid, '恢复后的报价', 'completed', false);
  const observe = s.native.observe;
  s.native.observe = async () => { throw new Error('read unavailable'); };
  await s.restart(); await s.settled();
  assert.equal(s.steward.records()[0].sessionId, undefined);
  assert.equal(s.sent.length, 1);
  s.native.observe = observe;
  await eventually(() => s.sent.length === 2);
  assert.match(s.sent[1].text, /恢复后的报价/);
  assert.equal(s.prompts.length, 1);
});

test('an unnumbered user turn supersedes a private result across restart', async t => {
  const s = setup(t);
  await s.bind(wx);
  await s.receive(wx, '对比报价');
  await eventually(() => s.sent.length === 1);
  const {sid} = s.tasks()[0];
  s.finish(sid, '旧版报价', 'completed', false);
  s.begin(sid, undefined, '网页要求');
  s.finish(sid, '网页内容', 'completed', false);
  await s.restart(); await s.settled();
  const answer = await s.receive(wx, '报价进度');
  assert.doesNotMatch(answer.reply, /旧版报价|网页内容/);
  assert.equal(s.sent.length, 1);
});

test('a blocked download stays local to the sender and is canceled on revoke', async t => {
  const s = setup(t);
  const id = await s.bind(wx); await s.bind(fs);
  const loading = Promise.withResolvers();
  const started = Promise.withResolvers();
  const request = s.receive(wx, '', {attachments: [{kind: 'image', async load() {
    started.resolve(); return loading.promise;
  }}]});
  await started.promise;
  const other = s.receive(fs, '月费800元全年多少？');
  const reply = await Promise.race([other, delay(1000, null, {ref: false})]);
  assert.match(reply?.reply ?? '', /9,600/);
  await s.steward.manage({action: 'revoke', id});
  await request;
  loading.resolve(Buffer.from('data'));
  assert.deepEqual(s.db.list('file'), []);
});

test('replaying a photo after expiry never silently attaches it to new work', async t => {
  const s = setup(t);
  const id = await s.bind(wx);
  let calls = 0;
  const msg = {messageId: 'image', attachments: [{kind: 'image', load: async () => { calls++; return Buffer.from('data'); }}]};
  await s.receive(wx, '', msg);
  const pair = s.db.get('pair', id);
  s.db.put('pair', id, {...pair, expires: Date.now() - 1});
  await s.restart();
  await s.receive(wx, '', msg);
  assert.match((await s.receive(wx, '根据这张图对比报价')).reply, /过期/);
  assert.equal(calls, 1);
  assert.equal(s.tasks().length, 0);
});

test('quoted photos select only the intended message across restarts and counts retain send order', async t => {
  const s = setup(t);
  await s.bind(wx);
  const photo = id => s.receive(wx, '', {messageId: id, attachments: [{kind: 'image', load: async () => Buffer.from(id)}]});
  assert.match((await s.receive(wx, '根据这张图对比报价')).reply, /数量/);
  const single = [{kind: 'image', load: async () => assert.fail('incomplete set must not download')}];
  assert.match((await s.receive(wx, '根据这两张图对比报价', {attachments: single})).reply, /数量/);
  await photo('first');
  assert.match((await s.receive(wx, '根据这两张图对比报价', {replyTo: {messageId: 'first'}})).reply, /数量/);
  await photo('second');
  await s.restart();
  assert.match((await s.receive(wx, '根据这张图对比报价', {replyTo: {content: 'first'}})).reply, /无法核实/);
  assert.match((await s.receive(wx, '根据这三张图对比报价')).reply, /数量/);
  assert.equal(s.tasks().length, 0);
  assert.match((await s.receive(wx, '对比报价', {replyTo: {messageId: 'first'}})).reply, /已登记/);
  await eventually(() => s.prompts.length === 1);
  const contents = i => JSON.parse(s.prompts[i].work.prompt.split('\n').at(-1)).map(file => readFileSync(file.path, 'utf8'));
  assert.deepEqual(contents(0), ['first']);
  await photo('third');
  assert.match((await s.receive(wx, '根据这两张图对比报价')).reply, /已登记/);
  await eventually(() => s.prompts.length === 2);
  assert.deepEqual(contents(1), ['second', 'third']);
  assert.match((await s.receive(wx, '根据这两张图对比报价')).reply, /数量/);
  assert.equal(s.tasks().length, 2);
});

test('an advisor ignoring cancellation cannot keep a revoked consultation alive', async t => {
  const s = setup(t);
  const id = await s.bind(wx);
  const brief = join(s.dir, 'terms');
  writeFileSync(brief, '差价900元');
  s.settings.projects[0].advisors = [{name: '甲', brief}];
  let started = false, returned = false;
  s.model.stream = () => ({[Symbol.asyncIterator]() {return this;},
    next() { started = true; return new Promise(() => {}); },
    async return() {returned = true; return {done: true};},
  });
  const response = s.receive(wx, '两份报价怎么选？');
  await eventually(() => started);
  await s.steward.manage({action: 'revoke', id});
  await eventually(() => returned);
  assert.deepEqual(await response, {handled: true});
  assert.equal(s.tasks().length, 0);
});

test('a newer web message invalidates a pending query and a simultaneous acceptance', async t => {
  const s = setup(t);
  await s.bind(wx);
  s.auto = '旧结果';
  await s.receive(wx, '对比报价');
  await eventually(() => s.sent.length === 1);
  await s.settled();
  const {id, sid} = s.tasks()[0];
  const query = await s.receive(wx, '报价进度');
  assert.match(query.reply, /旧结果/);
  await s.settled();
  const observe = s.native.observe;
  s.native.observe = async session => {
    const snapshot = await observe(session);
    s.native.observe = observe;
    s.begin(sid, 'web-takeover', '网页重新调整方案');
    s.steward.sessionChanged(sid, true);
    return snapshot;
  };
  const result = await s.receive(wx, `确认验收 #${id.slice(0, 8)}`);
  assert.match(result.reply, /新输入/);
  assert.equal(query.isAuthorized(), false);
  await s.settled();
  assert.equal(s.tasks()[0].phase, 'web');
  assert.equal(s.sent.length, 1);
});
