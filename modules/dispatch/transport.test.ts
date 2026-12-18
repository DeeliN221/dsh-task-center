import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { peerFetch, type PeerSettings } from './transport.mjs';

const run = promisify(execFile);
const token = 't'.repeat(48);

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-a2a-ssh-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const tokenFile = join(directory, 'peer.token');
  writeFileSync(tokenFile, token, { mode: 0o600 });
  const settings: PeerSettings = {
    id: 'home',
    url: 'http://192.168.10.12:3085',
    tokenFile,
    ssh: { host: 'home', port: 3085, wslDistribution: 'Ubuntu' },
  };
  return { directory, settings };
}

test('Private HTTP peer destinations require the configured SSH channel', async t => {
  const { settings } = fixture(t);
  const signal = new AbortController().signal;
  const client = peerFetch(settings, signal);
  assert.throws(() => peerFetch({ ...settings, ssh: undefined }, signal), /requires SSH/);
  assert.throws(() => peerFetch({ ...settings, url: 'http://8.8.8.8:3085' }, signal), /Invalid A2A SSH destination/);
  assert.throws(() => peerFetch({ ...settings, url: 'http://private.example:3085' }, signal), /Invalid A2A SSH destination/);
  assert.throws(() => peerFetch({ ...settings, url: 'http://192.168.10.12:3086' }, signal), /Invalid A2A SSH destination/);
  assert.doesNotThrow(() => peerFetch({ ...settings, url: 'http://127.0.0.1:3085' }, signal));
  assert.doesNotThrow(() => peerFetch({ ...settings, url: 'https://peer.example', ssh: undefined }, signal));
  await assert.rejects(client('http://192.168.10.13:3085/a2a'), /outside the configured A2A peer/);
  await assert.rejects(client('http://192.168.10.12:3085/api/session/list'), /outside the configured A2A peer/);
});

async function probe(directory: string, settings: PeerSettings, fakeSsh: string, body: string) {
  // The child has its own PATH, so parallel tests retain the real SSH executable.
  writeFileSync(join(directory, 'ssh'), `#!/usr/bin/env node\n${fakeSsh}\n`, { mode: 0o700 });
  const moduleUrl = new URL('./transport.mjs', import.meta.url).href;
  return run(process.execPath, ['--input-type=module', '--eval', `
import { peerFetch } from ${JSON.stringify(moduleUrl)};
const controller = new AbortController();
const client = peerFetch(${JSON.stringify(settings)}, controller.signal);
${body}
`], {
    env: { ...process.env, PATH: `${directory}${delimiter}${process.env.PATH ?? ''}` },
    timeout: 6000,
  });
}

test('SSH carries only the configured private listener address and A2A request', { skip: process.platform === 'win32', timeout: 10000 }, async t => {
  const { directory, settings } = fixture(t);
  const result = await probe(directory, settings, `
const { readFileSync } = require('node:fs');
const line = readFileSync(0, 'utf8').split('\\n')[0];
const input = JSON.parse(Buffer.from(JSON.parse(line.slice('REQUEST='.length)), 'base64').toString());
const output = { address: input.address, port: input.port, method: input.method, path: input.path,
  argv: process.argv.slice(2), authenticated: input.headers.authorization === 'Bearer ' + 't'.repeat(48),
  forwardedCookie: Object.hasOwn(input.headers, 'cookie'), body: Buffer.from(input.body, 'base64').toString() };
process.stdout.write(JSON.stringify({ status: 200, headers: { 'content-type': 'application/json' } }) + '\\n' + JSON.stringify(output));
`, `
const response = await client(${JSON.stringify(settings.url + '/a2a')}, {
  method: 'POST', headers: { cookie: 'local-cookie', authorization: 'Bearer stale' }, body: '{"method":"GetTask"}'
});
console.log(JSON.stringify(await response.json()));
`);
  assert.deepEqual(JSON.parse(result.stdout), {
    address: '192.168.10.12', port: 3085, method: 'POST', path: '/a2a',
    argv: ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', '-o', 'ConnectionAttempts=1', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2', 'home', 'wsl.exe -d Ubuntu --exec python3 -'],
    authenticated: true, forwardedCookie: false, body: '{"method":"GetTask"}',
  });
});

test('Cancelling an SSH response also terminates a relay that ignores SIGTERM', { skip: process.platform === 'win32', timeout: 10000 }, async t => {
  const { directory, settings } = fixture(t);
  await probe(directory, settings, `
require('node:fs').readFileSync(0);
process.on('SIGTERM', () => {});
process.stdout.write(JSON.stringify({ status: 200, headers: { 'content-type': 'text/event-stream' } }) + '\\n');
// Bound the fixture even if the implementation under test fails to terminate it.
setTimeout(() => process.exit(99), 8000);
`, `
const response = await client(${JSON.stringify(settings.url + '/a2a')});
await response.body.cancel();
`);
});
