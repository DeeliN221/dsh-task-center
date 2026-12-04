import test from 'node:test';
import assert from 'node:assert/strict';
import {createRemoteBridge, resolveProbeBackoff, REMOTE_PROBE_BACKOFF} from './remote.mjs';

/**
 * Per-device probe backoff.
 *
 * A device that cannot be reached never keeps an SSH ControlMaster, so every
 * probe is a brand-new connection. The supervisor polls every device on the
 * normal cadence, which for a dead device is an unbroken stream of fresh SSH
 * handshakes. These tests pin the state machine that replaces it: consecutive
 * failures escalate the wait, one success resets the ladder, and no probe is
 * attempted while a device still cools down.
 */

const mac = {id: 'mac', label: 'Mac', sshHost: 'mac', port: 3085, dshHome: '/lab', workspaceRoots: ['/lab/workspace']};
const work = {id: 'work', label: 'work', sshHost: 'work', port: 3080, dshHome: '/home/zzl/.dsh', workspaceRoots: ['/home/zzl/projects']};

function decodeRequest(source) {
  const encoded = source.match(/REQUEST=json\.loads\(base64\.b64decode\('([^']+)'\)\)/)[1];
  return JSON.parse(Buffer.from(encoded, 'base64').toString());
}

/** Runner double: records every SSH attempt with its device and action. */
function attemptLog(behaviour) {
  const attempts = [];
  const execute = async (binary, args, source) => {
    const request = decodeRequest(source);
    const attempt = {host: args.at(-2), action: request.action};
    attempts.push(attempt);
    return JSON.stringify({ok: true, value: await behaviour(request, attempt, attempts.length)});
  };
  return {execute, attempts};
}

const offline = () => { throw Object.assign(new Error('SSH connection failed'), {code: 'unavailable', exitCode: 255}); };
const pings = attempts => attempts.filter(attempt => attempt.action === 'ping');

test('the shipped ladder is 30s → 60s → 120s → 300s → 600s', () => {
  assert.deepEqual([...REMOTE_PROBE_BACKOFF.stepsMs], [30000, 60000, 120000, 300000, 600000]);
  const resolved = resolveProbeBackoff({});
  assert.deepEqual([...resolved.stepsMs], [30000, 60000, 120000, 300000, 600000], 'no setting means the shipped policy');
  assert.ok(Object.isFrozen(resolved.stepsMs));
});

test('the ladder is configurable, but an invalid ladder never retries faster than the default', () => {
  assert.deepEqual([...resolveProbeBackoff({remoteProbeBackoffMs: [1000, 2000]}).stepsMs], [1000, 2000]);
  // Out-of-range or non-numeric entries are dropped instead of shortening a wait.
  assert.deepEqual([...resolveProbeBackoff({remoteProbeBackoffMs: [0, -5, 'soon', NaN, 5000, 10_000_000]}).stepsMs], [5000]);
  assert.deepEqual([...resolveProbeBackoff({remoteProbeBackoffMs: []}).stepsMs], [30000, 60000, 120000, 300000, 600000]);
  assert.deepEqual([...resolveProbeBackoff({remoteProbeBackoffMs: '60000'}).stepsMs], [30000, 60000, 120000, 300000, 600000]);
  assert.equal(resolveProbeBackoff({remoteProbeBackoffMs: Array.from({length: 20}, (_, index) => 1000 * (index + 1))}).stepsMs.length, REMOTE_PROBE_BACKOFF.maxSteps);
});

test('consecutive failures escalate the cooldown, then repeat the ceiling', async () => {
  const clock = {now: 0};
  const {execute, attempts} = attemptLog(async () => offline());
  const bridge = createRemoteBridge({remoteMachines: [mac]}, {execute, now: () => clock.now});
  const list = async at => { clock.now = at; return (await bridge.list())[0]; };

  const first = await list(0);
  assert.equal(first.online, false);
  assert.equal(first.status, 'offline');
  assert.equal(first.ping.cooled, undefined, 'the attempt that just failed is not a replayed verdict');
  assert.equal(pings(attempts).length, 1);

  // Inside the first 30s window nothing is attempted; the recorded error is replayed.
  const cooling = await list(29999);
  assert.equal(pings(attempts).length, 1, 'a cooling device must not open another SSH connection');
  assert.equal(cooling.online, false);
  assert.equal(cooling.ping.cooled, true);
  assert.deepEqual(cooling.error, {code: 'unavailable', message: 'SSH connection failed'});
  assert.deepEqual(cooling.probeCooldown, {failures: 1, cooldownMs: 30000, retryAt: new Date(30000).toISOString(), remainingMs: 1});
  assert.equal(cooling.ping.durationMs, first.ping.durationMs, 'the replayed verdict keeps the real attempt duration');

  const retryTimes = [30000, 90000, 210000, 510000, 1110000, 1710000];
  const expectedCooldowns = [60000, 120000, 300000, 600000, 600000, 600000];
  for (const [index, at] of retryTimes.entries()) {
    const device = await list(at);
    assert.equal(pings(attempts).length, index + 2, `failure ${index + 2} is attempted exactly at its retry instant`);
    assert.equal(device.ping.cooled, undefined);
    assert.equal(device.probeCooldown.cooldownMs, expectedCooldowns[index], 'the ladder stops at its 600s ceiling');
    assert.equal(device.probeCooldown.failures, index + 2);
    // Halfway into the new window is still quiet.
    await list(at + Math.floor(expectedCooldowns[index] / 2));
    assert.equal(pings(attempts).length, index + 2);
  }
  assert.deepEqual(pings(attempts).map(attempt => attempt.host), Array(attempts.length).fill('mac'));
});

test('one success resets the device to the normal cadence immediately', async () => {
  const clock = {now: 0};
  let healthy = false;
  const {execute, attempts} = attemptLog(async request => {
    if (request.action === 'list') return {sessions: [{sessionId: 's1'}]};
    if (!healthy) offline();
    return {pong: true, protocol: 2, latencyMs: 3};
  });
  const bridge = createRemoteBridge({remoteMachines: [mac]}, {execute, now: () => clock.now});

  clock.now = 0; assert.equal((await bridge.list())[0].online, false);
  clock.now = 30000; assert.equal((await bridge.list())[0].online, false, 'second failure after 30s');
  assert.equal(pings(attempts).length, 2);
  clock.now = 89999; assert.equal((await bridge.list())[0].online, false, 'the 60s step has not elapsed yet');
  assert.equal(pings(attempts).length, 2);
  clock.now = 90000; assert.equal((await bridge.list())[0].online, false, 'the 60s step has elapsed');
  assert.equal(pings(attempts).length, 3);

  healthy = true;
  clock.now = 210000;
  const recovered = (await bridge.list())[0];
  assert.equal(recovered.online, true);
  assert.equal(recovered.status, 'online');
  assert.equal(recovered.probeCooldown, undefined);
  assert.equal(pings(attempts).length, 4);

  // Back on the normal cadence: every later poll probes again (10s in production).
  for (const at of [220000, 230000, 240000]) { clock.now = at; await bridge.list(); }
  assert.equal(pings(attempts).length, 7, 'a healthy device keeps its normal poll cadence');

  // And the next failure starts again at the first step, not where it stopped.
  healthy = false;
  clock.now = 250000;
  const relapsed = (await bridge.list())[0];
  assert.equal(relapsed.probeCooldown.failures, 1);
  assert.equal(relapsed.probeCooldown.cooldownMs, 30000);
});

test('a configured ladder is used, and its last step repeats', async () => {
  const clock = {now: 0};
  const {execute, attempts} = attemptLog(async () => offline());
  const bridge = createRemoteBridge({remoteMachines: [mac], remoteProbeBackoffMs: [1000, 2000]}, {execute, now: () => clock.now});
  const cooldownOf = async at => { clock.now = at; return (await bridge.list())[0].probeCooldown.cooldownMs; };
  assert.equal(await cooldownOf(0), 1000);
  assert.equal(await cooldownOf(1000), 2000);
  assert.equal(await cooldownOf(3000), 2000);
  assert.deepEqual(pings(attempts).length, 3);
});

test('one probe per device in flight, and devices stay independent', async () => {
  const release = {};
  const macGate = new Promise(resolve => { release.mac = resolve; });
  const order = [];
  const {execute, attempts} = attemptLog(async (request, attempt) => {
    if (request.action !== 'ping') return {sessions: []};
    if (attempt.host === 'mac') { order.push('mac-start'); await macGate; throw Object.assign(new Error('SSH connection failed'), {code: 'unavailable'}); }
    order.push('work-start');
    return {pong: true, protocol: 2};
  });
  const bridge = createRemoteBridge({remoteMachines: [mac, work]}, {execute});

  const pendingList = bridge.list();
  await new Promise(resolve => setTimeout(resolve, 10));
  // A second refresh and an explicit probe join the attempt already in flight.
  const sharedList = bridge.list();
  const sharedPing = bridge.ping('mac');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(pings(attempts).filter(attempt => attempt.host === 'mac').length, 1, 'the same device never has two probes in flight');
  assert.ok(order.includes('work-start'), 'the other device is probed in parallel, not queued behind the slow one');

  release.mac();
  const [devices, later, pinged] = await Promise.all([pendingList, sharedList, sharedPing]);
  assert.equal(pings(attempts).filter(attempt => attempt.host === 'mac').length, 1, 'joining a probe never opens a second connection');
  assert.equal(devices.find(device => device.id === 'mac').online, false);
  assert.equal(devices.find(device => device.id === 'work').online, true);
  assert.equal(later.find(device => device.id === 'mac').online, false);
  assert.equal(pinged.ok, false);
});

test('a failed session enumeration never starts a probe cooldown', async () => {
  const clock = {now: 0};
  const {execute, attempts} = attemptLog(async request => {
    if (request.action === 'list') throw Object.assign(new Error('Remote device request timed out'), {code: 'timeout'});
    return {pong: true, protocol: 2};
  });
  const bridge = createRemoteBridge({remoteMachines: [mac]}, {execute, now: () => clock.now});
  for (const at of [0, 10000, 20000]) {
    clock.now = at;
    const [device] = await bridge.list();
    assert.equal(device.online, true, 'a list timeout never flips the device offline');
    assert.equal(device.sessionsAvailable, false);
    assert.equal(device.probeCooldown, undefined, 'the cooldown is about unreachable SSH, not a slow session store');
    assert.equal(device.ping.cooled, undefined);
  }
  assert.equal(pings(attempts).length, 3, 'each poll still probes: a slow list is not a connection storm');
});
