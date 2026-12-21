import assert from 'node:assert/strict';
import { mkdtemp, writeFile, realpath, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
// Run against built checkouts. Only platform I/O and services outside the two plugins are fixtures.
const [, , harness, imRoot] = process.argv;
assert(harness && imRoot, 'Pass the DSH and dsh-im checkout directories');
const repo = resolve(harness);
const i = resolve(imRoot);
const t = resolve(import.meta.dirname, '..');
const { Context } = await import(repo + '/vendor/cordis/lib/index.js');
const { default: Loader } = await import(repo + '/vendor/loader/lib/index.js');
const { default: Include } = await import(repo + '/vendor/include/lib/index.js');
const { createImHostPlugin } = await import(i + '/plugin-src/host/index.mjs');
const { createStewardClient } = await import(i + '/plugin-src/host/steward.mjs');
const dispatch = await import(t + '/modules/dispatch/index.mjs');
const base = await realpath(tmpdir());
const root = await mkdtemp(join(base, 'steward-loader-'));
process.env.DSH_HOME = root;
const site = 'https://example.invalid';
const sent = [],
  prompts = [],
  sessions = new Map(),
  agents = new Map(),
  routes = new Map();
const configFile = join(root, 'cordis.yml'),
  settingsFile = join(root, 'settings.json');
const settings = {
  device: 'local',
  endpoint: 'http://localhost/a2a',
  stateDir: join(root, 'state'),
  roots: [root],
  workers: [{ id: 'flash', description: 'test', provider: 'test', model: 'test' }],
  defaultWorker: 'flash',
};
const steward = {
  enabled: true,
  site,
  dispatch: true,
  notify: true,
  retryMs: 80,
  crossRead: true,
  crossWrite: true,
  projects: [{ name: '报价', cwd: root }],
};
const channels = ['weixin', 'feishu', 'wecom', 'wecomApp'];
const endpoints = channels.map((channel, index) => ({ channel, botId: 'localbot', account: String(index).repeat(64) }));
const sender = (channel) => channel === 'feishu' ? 'ou_fixture' : 'sample-user';
const chat = (channel) => channel === 'feishu' ? 'oc_direct' : sender(channel);
const deps = {
  name: 'fixture-dependencies',
  apply(ctx) {
    const services = {
      connection: {
        fetch: { register: () => async () => {} },
        rpc: {
          call() {
            throw Error('unexpected network');
          },
        },
      },
      credentials: {},
      sessionController: {},
      workspaceController: {},
      workspaceRegistry: { archivedSessionIds: [], resolveByPath: async () => undefined },
      tools: { register: () => () => {} },
      agents,
      sessions: { get: (id) => sessions.get(id), flush: async () => true },
      sessionQuery: {
        async readSession() {
          throw Object.assign(new Error('missing'), { code: 'SESSION_QUERY_SESSION_NOT_FOUND' });
        },
      },
      llm: { resolveCallConfig: async () => ({}) },
      webServer: {
        register(route) {
          assert(!routes.has(route.path));
          routes.set(route.path, route);
          return () => {
            routes.delete(route.path);
          };
        },
      },
      typertGateway: {
        stream() {},
        async invoke({ namespace, method, args: { request: q } }) {
          assert.equal(namespace, 'session');
          const id = q.sessionId;
          if (method === 'create') {
            assert(!sessions.has(id));
            const events = [];
            const session = {
              id,
              header: { id, cwd: q.cwd, origin: 'user' },
              snapshotEvents: () => events.slice(),
              events,
            };
            sessions.set(id, session);
            agents.set(id, { id, session, status: 'idle', model: { select() {} } });
            return { sessionId: id };
          }
          assert.equal(method, 'prompt');
          assert.equal(q.asyncDispatch, false);
          assert(!prompts.some((p) => p.requestId === q.requestId));
          prompts.push(q);
          const s = sessions.get(id);
          const insert = (type, data) => s.events.push({ type, data, seq: s.events.length + 1 });
          const turn = prompts.length;
          insert('turn/start', { turn });
          insert('user/message', { turn, source: { kind: 'user', rpcId: q.requestId }, content: q.content });
          insert('assistant/message', { turn, message: { content: [{ type: 'text', text: '核实报价' + turn }] } });
          insert('turn/end', { turn, reason: { kind: 'completed' } });
          return { accepted: true, sessionId: id };
        },
      },
    };
    for (const [name, value] of Object.entries(services)) ctx.provide(name, value);
  },
};
let runtime;
const clients = new Map();
const internals = Object.fromEntries(
  'Dingtalk Discord Office Qq Slack Telegram Whatsapp IMessage Email Matrix'
    .split(' ')
    .map((n) => ['apply' + n, async () => {}]),
);
Object.assign(internals, {
  createDeliveryService: () => ({ listBots: async () => [], listTargets: async () => ({ targets: [] }) }),
  installDeliveryHttp: () => {},
  installSessionSyncCoordinator: () => {},
});
for (const endpoint of endpoints) {
  const { channel, account } = endpoint;
  internals['apply' + channel[0].toUpperCase() + channel.slice(1)] = async (ctx, { steward: rt }) => {
    runtime ??= rt;
    assert.equal(rt, runtime);
    const record = rt.register({
      ...endpoint,
      account: async () => account,
      cachedAccount: () => account,
      canAccess: (x) => x === sender(channel),
      exists: () => true,
      connected: () => true,
      async send(id, text, { signal }) {
        signal.throwIfAborted();
        assert.equal(id, sender(channel));
        sent.push({ channel, id, text });
        return { messageIds: ['notice-' + sent.length] };
      },
    });
    clients.set(channel, createStewardClient(rt, record));
    ctx.effect(() => record.dispose);
  };
}
const modules = new Map([
  ['fixture-dependencies', deps],
  ['im', createImHostPlugin(internals)],
  ['dispatch', dispatch],
]);
const api = '/plugins/dsh-agent-dispatch/steward';
async function post(body, status = 200, kind = 'owner', origin = site) {
  const req = Readable.from([Buffer.from(JSON.stringify(body))]);
  req.method = 'POST';
  req.headers = { 'content-type': 'application/json', origin };
  const response = {
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(data) {
      this.body = JSON.parse(data);
    },
  };
  await routes.get(api).handler(req, response, { principal: { kind } });
  assert.equal(response.status, status);
  return response.body;
}
let seq = 0;
const receive = (text, messageId = 'm-' + ++seq, channel = 'weixin') =>
  clients.get(channel).receive({ senderId: sender(channel), chatId: chat(channel), messageId, text });
async function bind(endpoint) {
  const { code } = await post({ action: 'issue', ...endpoint, dispatch: true });
  const claimed = await receive('绑定管家 ' + code, undefined, endpoint.channel);
  assert(claimed.isAuthorized());
  const { pending: [{ id, match }] } = await post({ action: 'list' });
  assert(claimed.reply.includes(match));
  await post({ action: 'confirm', id, match });
}
async function eventually(test) {
  for (let j = 0; j < 100; j++) {
    if (test()) return;
    await delay(15);
  }
  throw Error('unsatisfied ' + test + ' ' + JSON.stringify({ prompts, sent }));
}
async function run(mode) {
  clients.clear();
  runtime = undefined;
  const config = [
    { name: 'fixture-dependencies' },
    { name: 'im', config: { dshHome: root } },
    { name: 'dispatch', config: { settingsFile } },
  ];
  if (mode === 'restore') config.push(config.splice(1, 1)[0]);
  await writeFile(configFile, JSON.stringify(config));
  await writeFile(settingsFile, JSON.stringify({ ...settings, ...(mode === 'off' ? {} : { steward }) }));
  const ctx = new Context();
  ctx.baseUrl = pathToFileURL(root).href + '/';
  try {
    await ctx.plugin(Loader);
    ctx.loader.builtins.include = Include;
    ctx.loader.internal = {
      version: 'v2',
      async import(specifier) {
        if (!modules.has(specifier)) throw Error(specifier);
        return modules.get(specifier);
      },
    };
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configFile).href } });
    await ctx.loader.await();
    const entries = [...ctx.loader.entries()];
    assert.deepEqual(
      entries.filter((e) => !e.fiber && !e.disabled).map((e) => e.name),
      [],
    );
    assert(ctx.get('agentDispatch'));
    assert(ctx.get('dshIm'));
    assert.equal(clients.size, channels.length);
    if (mode === 'off') {
      assert(!ctx.get('dshImSteward'));
      assert(!routes.has(api));
      for (const channel of channels) assert.equal((await receive('日常聊天', undefined, channel)).handled, false);
      return;
    }
    assert(ctx.get('dshImSteward'));
    assert(routes.has(api));
    assert(runtime.service(), 'IM did not attach to task center');
    await post({ action: 'list' }, 403, 'guest');
    await post({ action: 'list' }, 403, 'owner', 'https://other.invalid');
    const list = await post({ action: 'list' });
    assert.deepEqual(new Set(list.endpoints), new Set(endpoints));
    if (mode === 'restore') {
      assert.equal(list.bindings.length, channels.length);
      assert.match((await receive('报价进度', undefined, 'feishu')).reply, /核实报价2/);
      assert.match((await receive('报价进度')).reply, /核实报价2/);
      await receive('对比报价', 'once');
      assert.equal(prompts.length, 2);
      assert.equal(sent.length, 2);
      await post({ action: 'revoke', id: list.bindings.find((b) => b.channel === 'weixin').id });
      assert.doesNotMatch((await receive('报价进度')).reply, /核实报价/);
      return;
    }
    for (const endpoint of endpoints) await bind(endpoint);
    const a = await receive('对比报价', 'once');
    assert(a.handled);
    assert(a.isAuthorized());
    await eventually(() => sent.length === 1);
    assert.match(sent[0].text, /核实报价1/);
    assert.match(sent[0].text, /https:\/\/example.invalid\/\?session=session-/);
    assert.match((await receive('月费800元全年多少？')).reply, /9,600/);
    assert.equal((await receive('两份报价怎么选？')).handled, false);
    assert.match((await receive('报价比到哪了', 'once', 'feishu')).reply, /核实报价1/);
    const follow = await receive('报价再算三年总价', 'once', 'wecom');
    assert(follow.handled);
    await eventually(() => sent.length === 2);
    assert.match(sent[1].text, /核实报价2/);
    assert.match((await receive('报价进度', 'once', 'wecomApp')).reply, /核实报价2/);
    assert.deepEqual(sent.map((item) => item.channel), ['weixin', 'weixin']);
    assert.equal(prompts[0].sessionId, prompts[1].sessionId);
    assert.equal(sessions.size, 1);
    assert.equal(prompts.length, 2);
    const d = entries.find((e) => e.name === 'dispatch' || e.options?.name === 'dispatch');
    assert(d);
    await d.fiber.dispose();
    assert(!runtime.service());
    assert(!routes.has(api));
    assert.equal((await receive('日常聊天')).handled, false);
  } finally {
    await ctx.fiber.dispose();
    assert.equal(routes.size, 0);
    assert(!runtime?.service());
  }
}
try {
  for (const mode of ['off', 'enabled', 'restore']) {
    await run(mode);
    console.log('ok', mode, 'sessions', sessions.size, 'prompts', prompts.length, 'notices', sent.length);
  }
} finally {
  assert(root.startsWith(join(base, 'steward-loader-')) && (await realpath(root)) === root);
  await rm(root, { recursive: true });
}
