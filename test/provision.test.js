import test from 'node:test';
import assert from 'node:assert/strict';
import { createManager } from '../manager.js';

const source = 'pro-aaaaaaaaaaaa', child = 'pro-bbbbbbbbbbbb', minute = 60_000;
const alice = 'owner-session', bob = 'other-session', spec = 'v-48g';
const initial = Date.UTC(2026, 8, 1);

async function fixture() {
  let data, manager;
  const env = { time: initial, orders: [], stops: [], lookups: [], job: null, blocked: false };
  const provider = {
    snapshot: async () => ({ uuid: source, status: 'stopped', gpu: 'source gpu' }),
    status: async () => 'stopped',
    create: async input => { env.orders.push(input); return child; },
    findCreated: async input => { env.lookups.push(input); return child; },
    powerOff: () => { env.stops.push(source); throw new Error('wrong machine'); },
  };
  const cloud = { uuid: child, status: 'running', priceYuanPerHour: 6, gpuCount: 1, gpu: 'new gpu', matchesOrder: true,
    ssh: { host: 'test.autodl.com', user: 'root', port: 12345 }, bootId: new Date(initial).toISOString() };
  const machine = {
    snapshot: async () => structuredClone(cloud), status: async () => cloud.status,
    powerOff: async () => { env.stops.push(child); cloud.status = 'stopped'; },
  };
  const options = {
    now: () => env.time,
    connect(token, uuid) {
      assert.equal(token, 'test-account-key'); assert.ok([source, child].includes(uuid));
      return uuid === source ? provider : machine;
    },
    jobs: { get: id => id === 'job-1' ? env.job : null },
    credentials: {
      readRecord: async () => structuredClone(data),
      modifyRecord: async (_, change) => {
        if (env.blocked) throw new Error('vault offline');
        data = structuredClone(await change(structuredClone(data)));
      },
    },
  };
  const restart = () => { manager?.dispose(); manager = createManager(options); };
  restart();
  const view = (target = source) => manager.ui('view', { target });
  async function ui(action, payload = {}, target = source) {
    const { revision } = await view(target);
    return manager.ui(action, { target, revision, ...payload });
  }
  assert.ok((await ui('save', { uuid: source, token: 'test-account-key' }, '')).ok);
  const tool = (action, args = {}, session = alice, signal) => manager.tool(action, args, session, signal);
  const grant = async (budget = 3.2) => {
    assert.ok((await ui('allowCreate', { session: alice, budget })).ok);
    return (await tool('create')).orders[0].grant_id;
  };
  const create = (grant_id, session, signal) => tool('create', { spec, grant_id }, session, signal);
  return { ui, tool, grant, create, view, provider, machine, cloud, env, restart,
    tick: () => manager.tick(), advance: n => { env.time += n * minute; } };
}

test('only an explicit one-use creation grant can buy a GPU, not status, power or a stale grant', async () => {
  const { ui, tool, grant, create, view, env, advance } = await fixture();
  await ui('allowStatus', { session: alice });
  await ui('arm', { session: alice, budget: 10, rate: 5, until: initial + 30 * minute });
  assert.equal((await tool('create')).error, 'NOT_ALLOWED');
  for (const budget of [0, -1, 0.99, 1.005, NaN, 10001, '3']) {
    assert.equal((await ui('allowCreate', { session: alice, budget })).error, 'CREATE_BUDGET');
  }
  const id = await grant();
  assert.equal((await tool('allowCreate', { budget: 100 })).error, 'NOT_ALLOWED');
  assert.equal((await tool('create', {}, bob)).error, 'NOT_ALLOWED');
  assert.equal((await create(id, bob)).error, 'NOT_ALLOWED');
  assert.equal((await tool('create', { spec, grant_id: id, image_uuid: 'wrong' })).error, 'BAD_REQUEST');
  assert.equal((await tool('create', { spec: 'invalid', grant_id: id })).error, 'BAD_REQUEST');
  assert.ok((await ui('denyCreate')).ok);
  assert.ok((await view()).authorization);
  const id2 = await grant();
  assert.equal((await create(id)).error, 'NOT_ALLOWED');
  advance(24 * 60 - 2); assert.equal((await create(id2)).error, 'WINDOW');
  advance(2); assert.equal((await create(id2)).error, 'NOT_ALLOWED');
  assert.equal((await view()).provision, null);
  assert.deepEqual(env.orders, []);
});

test('concurrent requests consume once, reserve disk and stop margin, and keep the parent private', async () => {
  const { grant, create, ui, view, tool, env, restart, advance, tick } = await fixture();
  const id = await grant();
  assert.equal((await ui('clear')).error, 'ACTIVE');
  assert.equal((await ui('save', { uuid: source, token: 'replacement' })).error, 'ACTIVE');
  assert.equal((await tool('status')).error, 'NOT_ALLOWED');
  const results = await Promise.all([create(id), create(id)]);
  assert.equal(results.filter(r => r.ok).length, 1);
  const result = results.find(r => r.ok);
  assert.equal(result.uuid, child); assert.equal(result.run.bindBy, initial + 10 * minute);
  assert.equal(result.run.budget, 3); assert.equal(result.run.deadline, initial + 28 * minute);
  assert.equal(result.run.rate, 6); assert.equal(result.authorization, null);
  assert.doesNotMatch(JSON.stringify(result), /test-account-key|pro-aaaaaaaaaaaa/);
  assert.equal(result.sshCommand, 'ssh -p 12345 root@test.autodl.com');
  assert.equal((await view()).provision.active, true);
  assert.equal((await view(child)).created, true);
  assert.equal((await ui('allowCreate', { budget: 1, session: bob })).error, 'CREATE_BUSY');
  assert.equal((await ui('allowCreate', { budget: 1, session: alice }, child)).error, 'CREATE_BUSY');
  assert.equal((await tool('ssh', { uuid: child }, bob)).error, 'NOT_ALLOWED');
  assert.equal((await tool('ssh')).ssh.host, 'test.autodl.com');
  assert.equal((await tool('start')).error, 'ACTIVE');
  env.job = { owner: alice, startedAt: initial, status: 'running' };
  assert.ok((await tool('watch', { job_id: 'job-1' })).ok);
  restart(); advance(27); await tick(); assert.deepEqual(env.stops, []);
  advance(1); await tick(); await tick();
  assert.deepEqual(env.stops, [child]); assert.equal((await view(child)).last.reason, 'limit');
  assert.equal((await view()).provision.active, false);
  assert.equal((await create(id)).error, 'NOT_ALLOWED'); assert.equal(env.orders.length, 1);
  assert.notEqual(await grant(), id);
});

test('completion and missing job binding each stop only the created machine', async () => {
  for (const bound of [true, false]) {
    const { grant, create, tool, env, advance, tick, view } = await fixture();
    assert.ok((await create(await grant())).ok);
    if (bound) {
      env.job = { owner: alice, startedAt: initial, status: 'running' };
      assert.ok((await tool('watch', { job_id: 'job-1' })).ok);
      env.job.status = 'failed';
    } else advance(10);
    await tick(); await tick();
    assert.deepEqual(env.stops, [child]);
    assert.equal((await view(child)).last.reason, bound ? 'job' : 'unbound');
  }
});

test('unusable quotes, high rates, and cancellation after posting all fail closed', async () => {
  for (const changes of [{ priceYuanPerHour: null }, { priceYuanPerHour: 50 }, { gpuCount: 2 }, { cancel: true }]) {
    const { grant, create, provider, cloud, env, tick, view } = await fixture();
    Object.assign(cloud, changes);
    const controller = new AbortController(), post = provider.create;
    if (changes.cancel) provider.create = async input => { controller.abort(); return post(input); };
    const r = await create(await grant(1), alice, controller.signal);
    assert.equal(r.ok, false); assert.equal(r.checkShutdown, true);
    assert.deepEqual(env.stops, [child]); await tick();
    assert.equal((await view(child)).last.estimatedYuan, null);
  }
});

test('ambiguous response and failed receipt persistence recover by tag, never by another POST', async () => {
  for (const failWrite of [true, false]) {
    const { grant, create, env, advance, tick, view, restart, provider } = await fixture();
    const id = await grant();
    provider.create = async input => {
      env.orders.push(input);
      if (!failWrite) throw new Error('lost reply');
      env.blocked = true; return child;
    };
    assert.equal((await create(id)).error, 'UNCERTAIN');
    env.blocked = false;
    const order = (await view()).provision;
    assert.equal(order.phase, 'pending'); assert.match(order.tag, /^dsh-[0-9a-f]{20}$/);
    restart(); assert.equal((await create(id)).error, 'NOT_ALLOWED');
    advance(1); await tick(); await tick();
    assert.deepEqual(env.lookups, [{ ...env.orders[0], start: initial }]);
    assert.equal(env.orders.length, 1); assert.deepEqual(env.stops, [child]);
    assert.equal((await view()).provision.phase, 'created');
    assert.equal((await view(child)).last.reason, 'unconfirmed');
  }
});

test('missing or conflicting matches lock out re-creation until explicit delayed acknowledgment', async () => {
  const { grant, create, env, provider, ui, tool, view, advance, tick } = await fixture();
  provider.create = async () => { throw new Error('timeout'); };
  provider.findCreated = async () => null;
  const id = await grant(); await create(id);
  const { tag } = (await view()).provision;
  assert.equal((await ui('ackCreate', { tag })).error, 'CREATE_BUSY');
  assert.equal((await ui('denyCreate')).error, 'STALE');
  assert.equal((await ui('clear')).error, 'ACTIVE');
  advance(11); await tick();
  assert.equal((await tool('ackCreate', { tag })).error, 'NOT_ALLOWED');
  assert.equal((await ui('ackCreate', { tag: 'wrong' })).error, 'STALE');
  assert.equal((await ui('allowCreate', { budget: 1, session: bob })).error, 'CREATE_BUSY');
  assert.ok((await ui('ackCreate', { tag })).ok);
  assert.equal((await create(id)).error, 'NOT_ALLOWED'); assert.deepEqual(env.stops, []);
});

test('vault failure prevents billing and a rejected request consumes only its own grant', async () => {
  const { grant, create, env, provider, view } = await fixture();
  const id = await grant(); env.blocked = true;
  assert.equal((await create(id)).error, 'UNAVAILABLE'); assert.equal(env.orders.length, 0);
  env.blocked = false;
  provider.create = async () => { throw Object.assign(new Error('secret'), { code: 'API_REJECTED' }); };
  assert.deepEqual(await create(id), { ok: false, error: 'API_REJECTED' });
  assert.equal((await view()).provision, null);
  assert.equal((await create(id)).error, 'NOT_ALLOWED');
});

test('absent first boot evidence cannot leak SSH or authorize stopping a different boot', async () => {
  const { grant, create, cloud, tool, env, tick, restart, advance, view } = await fixture();
  Object.assign(cloud, { matchesOrder: false, gpuCount: null, bootId: null });
  const result = await create(await grant());
  assert.equal(result.ok, false); assert.equal(result.warning, 'STOP_FAILED');
  restart(); advance(3);
  Object.assign(cloud, { matchesOrder: true, gpuCount: 1, bootId: new Date(env.time).toISOString() });
  assert.equal((await tool('ssh')).error, 'BOOT_NOT_VERIFIED');
  await tick();
  assert.deepEqual(env.stops, []); assert.equal((await view()).provision.active, true);
  assert.equal((await view(child)).warning, 'STOP_FAILED');
  cloud.status = 'stopped'; await tick();
  assert.equal((await view()).provision.active, false);
});

test('a starting GPU returns connection instructions, then SSH only to its owner after boot', async () => {
  const { grant, create, cloud, tool, env, advance } = await fixture();
  Object.assign(cloud, { status: 'starting', bootId: null });
  const result = await create(await grant());
  assert.equal(result.ssh, null); assert.equal(result.sshCommand, null);
  assert.match(result.next, /autodl_ssh/);
  advance(1); Object.assign(cloud, { status: 'running', bootId: new Date(env.time).toISOString() });
  assert.equal((await tool('ssh', { uuid: child }, bob)).error, 'NOT_ALLOWED');
  assert.equal((await tool('ssh', { uuid: child })).sshCommand, 'ssh -p 12345 root@test.autodl.com');
  advance(10); assert.equal((await tool('ssh')).error, 'BOOT_NOT_VERIFIED');
  assert.equal(env.orders.length, 1);
});

test('late first boot stays guarded until verified off, not silently detached', async () => {
  const { grant, create, cloud, tool, env, tick, advance, view, ui } = await fixture();
  Object.assign(cloud, { status: 'starting', bootId: null });
  assert.equal((await create(await grant())).status, 'starting');
  assert.equal((await tool('watch', { job_id: 'job-1' })).error, 'BOOT_NOT_VERIFIED');
  advance(11); Object.assign(cloud, { status: 'running', bootId: new Date(env.time).toISOString() });
  await tick();
  assert.equal((await view()).provision.active, true);
  assert.equal((await view(child)).warning, 'STOP_FAILED');
  assert.deepEqual(env.stops, []);
  assert.equal((await ui('allowCreate', { session: alice, budget: 5 })).error, 'CREATE_BUSY');
});

test('a known boot replaced externally is never stopped; re-grant waits for verified shutdown', async () => {
  const { grant, create, cloud, tool, env, advance, view, ui } = await fixture();
  await create(await grant()); advance(1);
  cloud.bootId = new Date(env.time).toISOString();
  assert.equal((await tool('ssh')).error, 'BOOT_NOT_VERIFIED');
  assert.equal((await view()).provision.detached, true);
  assert.equal((await ui('allowCreate', { session: alice, budget: 2 })).error, 'NOT_STOPPED');
  cloud.status = 'stopped'; assert.ok(await grant());
  assert.deepEqual(env.stops, []);
});

test('recovery may adopt a manually saved UUID but never overwrite an existing grant', async () => {
  for (const conflict of [false, true]) {
    const { grant, create, ui, env, provider, view, advance, tick } = await fixture();
    provider.create = async () => { throw new Error('lost response'); };
    await create(await grant());
    assert.ok((await ui('save', { uuid: child, name: 'saved in console', add: true })).ok);
    if (conflict) await ui('allowStatus', { session: bob }, child);
    advance(1); await tick(); await tick();
    assert.equal((await view()).provision.phase, conflict ? 'pending' : 'created');
    assert.deepEqual(env.stops, conflict ? [] : [child]);
    const existing = await view(child);
    assert.equal(existing.instances[0].name, 'saved in console');
    assert.equal(existing.readers.length, conflict ? 1 : 0);
  }
});
