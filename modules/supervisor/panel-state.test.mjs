import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePanelQuery, panelSummary, createPanelHandler, PANEL_SECTIONS} from './panel-state.mjs';

function request(handler, url = '/plugins/dsh-supervisor/panel', options = {}) {
  const response = {status: 0, headers: {}, body: undefined,
    writeHead(status, headers = {}) {this.status = status; this.headers = headers;},
    end(body) {this.body = body;}};
  handler({method: 'GET', url, headers: {}, ...options}, response);
  return response;
}
const fixture = (size = 121) => ({device: 'nas', automaticNotifications: true, pushEnabled: false,
  refreshedAt: '2026-11-12T00:00:00Z', tasks: Array.from({length: size}, (_, i) => ({id: `t${i}`, title: 't'.repeat(1000), status: 'running', executions: 1})),
  sessions: Array.from({length: size}, (_, i) => ({sessionId: `s${i}`, title: 'local', running: false, cwd: '/private', projections: {token: 'secret'}})),
  devices: [{id: 'work', label: 'Work', online: true, observedAt: 'sample', token: 'secret', inbox: ['secret'],
    workspaceRoots: ['/allowed/workspace', 42, null, {path: '/not-a-root'}],
    sessions: Array.from({length: size}, (_, i) => ({sessionId: `r${i}`, projections: {values: {title: 'remote'}, secret: 'secret'.repeat(10000)}, running: true}))}],
  notifications: {records: Array.from({length: size}, (_, i) => ({id: `n${i}`, title: 'notice', message: 'secret', chat: {status: 'sent', receipt: 'secret'}, push: {status: 'pending'}}))},
  followups: {records: Array.from({length: size}, (_, i) => ({id: `f${i}`, taskId: 't', text: 'x'.repeat(4000), instructions: 'secret', status: 'waiting'}))}});

test('query schema is bounded and rejects unknown, duplicate and malformed parameters', () => {
  assert.deepEqual(parsePanelQuery('/panel'), {section: 'all', page: 1, limit: 20});
  assert.deepEqual(parsePanelQuery('/panel?section=remoteSessions&page=2&limit=50'), {section: 'remoteSessions', page: 2, limit: 50});
  for (const query of ['?path=/etc/passwd', '?section=../state', '?page=0', '?page=-1', '?page=1.2', '?page=100001', '?page=1e2', '?limit=51', '?limit=', '?page=1&page=2', '?section=tasks&section=sessions', '?limit=01', '?device=work', '?section=remoteSessions&device=../work', '?section=tasks&id=x', '?section=followups&id=', '?section=followups&id=x&page=1', '?section=notifications&id=x&limit=20', '?section=notifications&id=x&device=work', '?section=followups&id=%00', '?section=followups&id=' + 'x'.repeat(201)]) {
    assert.throws(() => parsePanelQuery('/panel' + query), query);
  }
});

test('task panel projection preserves bounded efficiency and binding fields', () => {
  const summary = panelSummary({tasks: [{id: 'remote:req', title: 'remote', status: 'done', efficiency: {
    version: 1, waits: {modelWaitMs: 10, toolWaitMs: 20, externalWaitMs: 30}, firstArtifactAt: null, reworkCount: null,
    unknown: ['firstArtifactAt', 'reworkCount', 'checkpoint'], tokenUsage: {secret: 'drop'}},
    binding: {requestId: 'req', executionId: 'req', sessionId: 'session', secret: 'drop'}}]});
  assert.deepEqual(summary.sections.tasks[0].efficiency.waits, {modelWaitMs: 10, toolWaitMs: 20, externalWaitMs: 30});
  assert.deepEqual(summary.sections.tasks[0].binding, {requestId: 'req', executionId: 'req', sessionId: 'session'});
  assert.equal(summary.sections.tasks[0].efficiency.checkpoint, null);
  assert.ok(!JSON.stringify(summary).includes('secret'));
});

test('allowlist removes native projections, inbox, credentials and payload details', () => {
  const summary = panelSummary(fixture());
  const encoded = JSON.stringify(summary);
  for (const forbidden of ['secret', 'projections', 'inbox', 'cwd', 'receipt', 'instructions']) assert.ok(!encoded.includes(forbidden), forbidden);
  assert.equal(summary.sections.tasks[0].title.length, 200);
  assert.equal(summary.sections.followups[0].text.length, 300);
  assert.equal(summary.sections.remoteSessions[0].title, 'remote');
  assert.equal(summary.sections.remoteSessions[0].device, 'work');
  assert.equal(summary.sections.devices[0].sessionCount, 121);
  assert.deepEqual(summary.sections.devices[0].workspaceRoots, ['/allowed/workspace']);
  assert.ok(!encoded.includes('/not-a-root'));
});

test('every section is paged, counts preserve totals, and page bodies are bounded', () => {
  const state = fixture();
  const handler = createPanelHandler({getState: () => state, requestRejection: () => 0});
  const response = request(handler);
  assert.equal(response.status, 200);
  const body = JSON.parse(response.body);
  for (const key of PANEL_SECTIONS) {
    assert.ok(body.sections[key].items.length <= 20);
    assert.equal(body.sections[key].total, body.counts[key]);
    assert.equal(body.sections[key].page, 1);
    assert.equal(body.sections[key].limit, 20);
  }
  assert.ok(Buffer.byteLength(response.body) < 40000);
  const page = JSON.parse(request(handler, '/panel?section=remoteSessions&page=3&limit=50').body);
  assert.deepEqual(Object.keys(page.sections), ['remoteSessions']);
  assert.equal(page.sections.remoteSessions.items.length, 21);
  assert.equal(page.sections.remoteSessions.items[0].sessionId, 'r100');
  assert.equal(page.sections.remoteSessions.pages, 3);
  assert.equal(JSON.parse(request(handler, '/panel?section=tasks&page=100000').body).sections.tasks.items.length, 0);
});

test('semantic ETag ignores refreshedAt and remote sampling time, changes for actual data', () => {
  const state = fixture(2);
  const handler = createPanelHandler({getState: () => state, requestRejection: () => 0});
  const first = request(handler);
  state.refreshedAt = '2026-11-12T00:00:03Z';
  state.devices[0].observedAt = 'next sample';
  state.devices[0].sessions[0].projections.secret = 'changed token projection';
  const unchanged = request(handler, '/panel', {headers: {'if-none-match': `"other", W/${first.headers.etag}`}});
  assert.equal(unchanged.status, 304);
  assert.equal(unchanged.body, undefined);
  assert.equal(unchanged.headers['x-supervisor-sampled-at'], state.refreshedAt);
  assert.equal(request(handler).body, first.body);
  state.sessions[0].running = true;
  const changed = request(handler, '/panel', {headers: {'if-none-match': first.headers.etag}});
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.etag, first.headers.etag);
  assert.notEqual(JSON.parse(changed.body).revision, JSON.parse(first.body).revision);
  assert.equal(request(handler, '/panel', {headers: {'if-none-match': '*'}}).status, 304);
});

test('device filtering uses configured IDs and filters before pagination', () => {
  const state = fixture(21);
  state.devices.push({id: 'home', sessions: [{sessionId: 'home-session'}]});
  const handler = createPanelHandler({getState: () => state, requestRejection: () => 0, allowedDevices: ['work', 'home']});
  const response = request(handler, '/panel?section=remoteSessions&device=work&page=2&limit=20');
  assert.equal(response.status, 200);
  const body = JSON.parse(response.body);
  assert.equal(body.sections.remoteSessions.total, 21);
  assert.equal(body.sections.remoteSessions.device, 'work');
  assert.equal(body.sections.remoteSessions.items.length, 1);
  assert.equal(body.sections.remoteSessions.items[0].sessionId, 'r20');
  assert.equal(body.counts.remoteSessions, 22);
  assert.equal(request(handler, '/panel?section=remoteSessions&device=unknown').status, 400);
});

test('on-demand record details return full safe fields and independently cached ETags', () => {
  const state = fixture(2);
  state.notifications.records[0].summary = 'summary'.repeat(1000);
  state.notifications.records[0].chat.lastError = 'channel error';
  state.notifications.records[0].chat.headers = {authorization: 'private-token'};
  const handler = createPanelHandler({getState: () => state, requestRejection: () => 0});
  const followup = request(handler, '/panel?section=followups&id=f0');
  assert.equal(followup.status, 200);
  const body = JSON.parse(followup.body);
  assert.equal(body.detail.text.length, 4000);
  assert.equal(body.detail.instructions, undefined);
  assert.equal(body.sections, undefined);
  assert.equal(request(handler, '/panel?section=followups&id=f0', {headers: {'if-none-match': followup.headers.etag}}).status, 304);
  state.followups.records[0].text += 'tail changed';
  const changed = request(handler, '/panel?section=followups&id=f0', {headers: {'if-none-match': followup.headers.etag}});
  assert.equal(changed.status, 200);
  assert.notEqual(JSON.parse(changed.body).revision, body.revision);
  const notice = JSON.parse(request(handler, '/panel?section=notifications&id=n0').body);
  assert.equal(notice.detail.summary.length, 7000);
  assert.equal(notice.detail.chat.lastError, 'channel error');
  assert.equal(notice.detail.chat.headers, undefined);
  assert.equal(notice.detail.chat.receipt, undefined);
  assert.equal(request(handler, '/panel?section=notifications&id=missing').status, 404);
});

test('authentication and GET restriction precede snapshot access, invalid query is 400', () => {
  let reads = 0;
  const denied = createPanelHandler({getState: () => {reads++;}, requestRejection: () => 403});
  assert.equal(request(denied).status, 403);
  assert.equal(request(denied, '/panel', {method: 'POST'}).status, 405);
  assert.equal(reads, 0);
  const allowed = createPanelHandler({getState: () => {reads++;}, requestRejection: () => 0});
  assert.equal(request(allowed, '/panel?limit=99999').status, 400);
  assert.equal(reads, 0);
});

test('panel forwards only the server handler Peer to its authorization callback',()=>{
 const peer={principal:{kind:'owner'},signal:new AbortController().signal};let observed;
 const handler=createPanelHandler({getState:()=>fixture(0),requestRejection:(req,value)=>{observed=value;return value===peer?undefined:403}});
 const req={method:'GET',url:'/plugins/dsh-task-center/panel',headers:{},body:{peer}};
 const res={writeHead(code){this.status=code},end(){}};
 handler(req,res,peer);assert.equal(res.status,200);assert.equal(observed,peer);
 handler(req,res);assert.equal(res.status,403);assert.equal(observed,undefined);
});
