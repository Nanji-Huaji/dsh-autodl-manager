import assert from 'node:assert/strict';
import test from 'node:test';
import { createManager } from '../manager.js';

const A = 'pro-aaaaaaaaaaaa', B = 'pro-bbbbbbbbbbbb';
const minute = 60_000;

function ok(result) {
  assert.equal(result.ok, true, result.error);
  return result;
}

async function setup(...targets) {
  let time = Date.UTC(2026, 0, 1);
  const records = new Map(), jobs = new Map(), power = [];
  const machines = new Map(targets.map(uuid => {
    let bootId = null;
    const status = async () => bootId ? 'running' : 'stopped';
    return [uuid, {
      status, snapshot: async () => ({ uuid, status: await status(), bootId, ssh: bootId ? { host: 'mock.invalid' } : null }),
      reboot: () => { bootId = new Date(time).toISOString(); },
      powerOn: async () => { power.push(['on', uuid]); bootId = new Date(time).toISOString(); },
      powerOff: async () => { power.push(['off', uuid]); bootId = null; },
    }];
  }));
  const options = {
    now: () => time,
    credentials: {
      readRecord: async key => structuredClone(records.get(key)),
      modifyRecord: async (key, change) => {
        const next = await change(structuredClone(records.get(key)));
        if (next !== undefined) records.set(key, structuredClone(next));
        return structuredClone(records.get(key));
      },
    },
    jobs: { get: (id, session) => jobs.get(id)?.owner === session ? jobs.get(id) : undefined },
    connect: (token, uuid) => token === `fake-${uuid}` ? machines.get(uuid) : undefined,
  };
  let manager = createManager(options);
  const view = async target => ok(await manager.ui('view', target ? { target } : {}));
  const ui = async (target, action, args) => {
    const { revision, uuid } = await view(target);
    return ok(await manager.ui(action, { revision, target: uuid, ...args }));
  };
  for (const uuid of targets) await ui(null, 'save', { uuid, token: `fake-${uuid}`, add: true });
  const limits = { rate: 2, budget: 5, until: time + 240 * minute };
  const arm = (uuid, session, mode = 'armMultiple') => ui(uuid, mode, { ...limits, session });
  const tool = (session, action, uuid, args) => manager.tool(action, { ...(uuid && { uuid }), ...args }, session);
  const bind = async (session, uuid, id) => {
    const job = { owner: session, startedAt: time, status: 'running' };
    jobs.set(id, job);
    ok(await tool(session, 'watch', uuid, { job_id: id }));
    return job;
  };
  return { view, ui, arm, tool, bind, power, machines, tick: () => manager.tick(),
    advance: minutes => { time += minutes * minute; },
    restart: () => { manager.dispose(); manager = createManager(options); } };
}

test('two jobs share one physical start and one budget; completion releases only that participant', async () => {
  const { arm, ui, tool, view, tick, bind, advance, power } = await setup(A);
  await arm(A, 'alice');
  await ui(A, 'share', { session: 'bob' });
  ok(await tool('alice', 'start'));
  const first = await bind('alice', A, 'private-alice');
  advance(5);
  ok(await tool('bob', 'start'));
  assert.equal((await tool('bob', 'watch', A, { job_id: 'private-alice' })).ok, false);
  const second = await bind('bob', A, 'private-bob');
  const panel = await view(A);
  assert.deepEqual(panel.run.participants.map(p => p.jobId).sort(), ['private-alice', 'private-bob']);
  assert.doesNotMatch(JSON.stringify(ok(await tool('alice', 'usage'))), /private-bob/);
  assert.doesNotMatch(JSON.stringify(ok(await tool('bob', 'status'))), /private-alice/);
  advance(10); first.status = 'completed'; await tick();
  assert.deepEqual((await view(A)).run.participants.map(p => p.session), ['bob']);
  assert.deepEqual(power, [['on', A]]);
  advance(15); second.status = 'failed'; await tick(); await tick();
  const settled = await view(A);
  assert.equal(settled.run, null);
  assert.equal(settled.authorization.starts, 1);
  assert.equal(settled.authorization.spentYuan, 1);
  assert.equal(settled.authorization.remainingYuan, 4);
  assert.deepEqual(power, [['on', A], ['off', A]]);
});

test('one-shot sharing permits joining the same boot but not a second paid start', async () => {
  const { arm, ui, tool, power, tick } = await setup(A);
  await arm(A, 'alice', 'arm');
  await ui(A, 'share', { session: 'bob' });
  ok(await tool('alice', 'start'));
  ok(await tool('bob', 'start'));
  ok(await tool('alice', 'stop'));
  assert.deepEqual(power, [['on', A]]);
  ok(await tool('bob', 'stop')); await tick(); await tick();
  for (const session of ['alice', 'bob']) assert.equal((await tool(session, 'start')).ok, false);
  assert.deepEqual(power, [['on', A], ['off', A]]);
});

test('individual revocation keeps current work protected but prevents restarting after settlement', async () => {
  const { arm, ui, tool, bind, tick, power, view } = await setup(A);
  await arm(A, 'alice');
  await ui(A, 'share', { session: 'bob' });
  ok(await tool('alice', 'start'));
  const job = await bind('alice', A, 'training');
  await ui(A, 'revoke', { session: 'alice' }); await tick();
  assert.deepEqual((await view(A)).authorization.sessions, ['bob']);
  assert.deepEqual(power, [['on', A]]);
  job.status = 'completed'; await tick(); await tick();
  assert.equal((await tool('alice', 'start', A)).ok, false);
  ok(await tool('bob', 'start', A));
  assert.deepEqual(power, [['on', A], ['off', A], ['on', A]]);
});

test('the joiner gets a fresh ten-minute binding window; expiry spares the bound session', async () => {
  const { arm, ui, tool, view, bind, advance, tick, power } = await setup(A);
  await arm(A, 'alice');
  await ui(A, 'share', { session: 'bob' });
  ok(await tool('alice', 'start')); await bind('alice', A, 'training');
  advance(12); await tick();
  ok(await tool('bob', 'start'));
  advance(9); await tick();
  assert.equal((await view(A)).run.participants.length, 2);
  advance(1); await tick();
  const panel = await view(A);
  assert.deepEqual(panel.authorization.sessions, ['alice']);
  assert.deepEqual(panel.run.participants.map(p => p.session), ['alice']);
  assert.equal((await tool('bob', 'start', A)).ok, false);
  assert.deepEqual(power, [['on', A]]);
});

test('multiple authorized targets require a UUID; unauthorized sessions cannot join or stop', async () => {
  const { arm, ui, tool, power } = await setup(A, B);
  await arm(A, 'alice'); await arm(B, 'bob');
  await ui(B, 'share', { session: 'alice' });
  assert.equal((await tool('alice', 'start')).error, 'AMBIGUOUS');
  assert.equal((await tool('bob', 'start', A)).ok, false);
  assert.deepEqual(power, []);
  ok(await tool('alice', 'start', A));
  for (const action of ['start', 'stop', 'share', 'revoke']) {
    assert.equal((await tool('bob', action, A, { session: 'bob' })).ok, false);
  }
  ok(await tool('bob', 'start'));
  assert.deepEqual(power, [['on', A], ['on', B]]);
});

test('restart recovers both targets and shuts down only the instance whose job finished', async () => {
  const { arm, tool, bind, restart, tick, view, power } = await setup(A, B);
  await arm(A, 'alice'); await arm(B, 'bob');
  ok(await tool('alice', 'start', A)); const first = await bind('alice', A, 'first');
  ok(await tool('bob', 'start', B)); const second = await bind('bob', B, 'second');
  restart(); first.status = 'completed'; await tick(); await tick();
  assert.equal((await view(A)).run, null);
  assert.equal((await view(B)).run.participants[0].jobId, 'second');
  assert.deepEqual(power, [['on', A], ['on', B], ['off', A]]);
  second.status = 'completed'; await tick(); await tick();
  assert.equal((await view(B)).run, null);
  assert.deepEqual(power.at(-1), ['off', B]);
});

test('parallel writes and a failed provider cannot drop another instance’s shutdown', async () => {
  const { arm, tool, power, view, tick, machines, restart, advance } = await setup(A, B);
  await Promise.all([arm(A, 'alice'), arm(B, 'alice')]);
  const started = await Promise.all([tool('alice', 'start', A), tool('alice', 'start', B)]);
  started.forEach(ok);
  assert.equal(power.length, 2);
  restart(); advance(11);
  machines.get(A).powerOff = async () => { throw new Error('offline'); };
  await tick(); await tick();
  assert.equal((await view(A)).warning, 'STOP_FAILED');
  assert.equal((await view(B)).run, null);
  assert.equal((await view(B)).warning, null);
  assert.deepEqual(power.filter(([action]) => action === 'off'), [['off', B]]);
});

test('joining and SSH require the same verified boot; a later boot is never stopped', async () => {
  for (const [who, action] of [['bob', 'start'], ['alice', 'ssh'], ['alice', 'status']]) {
    const { arm, ui, tool, view, tick, machines, advance, power } = await setup(A);
    await arm(A, 'alice'); ok(await tool('alice', 'start'));
    await ui(A, 'share', { session: 'bob' });
    assert.equal(ok(await tool('alice', 'ssh')).ssh.host, 'mock.invalid');
    assert.equal(ok(await tool('bob', 'status')).snapshot.ssh, null);
    const machine = machines.get(A), snapshot = machine.snapshot;
    machine.snapshot = async () => ({ ...await snapshot(), bootId: null });
    assert.equal((await tool('bob', 'start')).error, 'BOOT_NOT_VERIFIED');
    assert.equal((await tool('alice', 'ssh')).error, 'BOOT_NOT_VERIFIED');
    machine.snapshot = snapshot; advance(3); machine.reboot();
    const outcome = await tool(who, action);
    assert.doesNotMatch(JSON.stringify(outcome), /mock.invalid/);
    if (action !== 'status') assert.equal(outcome.ok, false);
    await tick();
    const result = await view(A);
    assert.equal(result.last.reason, 'differentBoot');
    assert.equal(result.run, null); assert.equal(result.authorization, null);
    assert.deepEqual(power, [['on', A]]);
  }
});

test('leaving and rejoining cannot renew the same unbound window', async () => {
  const { arm, ui, tool, advance, tick, power, view, restart } = await setup(A);
  await arm(A, 'alice'); await ui(A, 'share', { session: 'bob' });
  const alice = ok(await tool('alice', 'start'));
  ok(await tool('bob', 'start')); advance(9);
  assert.equal(ok(await tool('alice', 'stop')).requested, 'leave');
  restart();
  assert.equal(ok(await tool('alice', 'start')).run.bindBy, alice.run.bindBy);
  advance(1); await tick(); await tick();
  assert.equal((await view(A)).authorization, null);
  assert.deepEqual(power, [['on', A], ['off', A]]);
});

test('hard deadline and explicit user shutdown override all shared participants', async () => {
  for (const force of [true, false]) {
    const { arm, ui, tool, bind, advance, tick, view, power } = await setup(A);
    await arm(A, 'alice'); await ui(A, 'share', { session: 'bob' });
    for (const id of ['alice', 'bob']) {
      ok(await tool(id, 'start')); await bind(id, A, `job-${id}`);
    }
    if (force) await ui(A, 'stop'); else advance(149);
    await tick(); await tick();
    const result = await view(A);
    assert.equal(result.run, null); assert.equal(result.authorization, null);
    assert.equal(result.last.reason, force ? 'requested' : 'limit');
    assert.deepEqual(power, [['on', A], ['off', A]]);
  }
});

test('overview reads power without changing selection, authorization or running work, even on partial failure', async () => {
  const { view, ui, arm, tool, power, machines, bind } = await setup(A, B);
  await arm(A, 'alice'); ok(await tool('alice', 'start')); await bind('alice', A, 'private-job');
  const before = await view(B);
  machines.get(B).status = async () => { throw new Error('fake-private'); };
  const { statuses } = await ui(B, 'overview');
  assert.equal(statuses.length, 2);
  assert.equal(statuses.find(row => row.uuid === A).status, 'running');
  assert.equal(statuses.find(row => row.uuid === B).error, 'UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(statuses), /private|token|ssh|alice|budget/);
  assert.deepEqual(await view(), before);
  assert.deepEqual(power, [['on', A]]);
  const batch = ok(await tool('alice', 'status', null, { all: true }));
  assert.deepEqual(batch.statuses.map(row => row.uuid), [A]);
});

test('read-only access expires, survives restart and never grants power, SSH, usage or cross-target access', async () => {
  const { view, ui, arm, tool, power, restart, advance } = await setup(A, B);
  await arm(A, 'alice'); ok(await tool('alice', 'start'));
  const { readers } = await ui(A, 'allowStatus', { session: 'bob', until: Number.MAX_SAFE_INTEGER });
  restart();
  const result = ok(await tool('bob', 'status'));
  assert.equal(result.readOnly, true);
  assert.equal(result.snapshot.status, 'running');
  assert.equal(readers[0].until - result.snapshot.checkedAt, 24 * 60 * minute);
  assert.deepEqual(Object.keys(result.snapshot).sort(), ['checkedAt', 'status', 'uuid']);
  assert.doesNotMatch(JSON.stringify(result), /alice|fake-|ssh|mock.invalid|budget|jobId|readers/);
  for (const action of ['start', 'stop', 'watch', 'usage', 'ssh', 'allowStatus', 'denyStatus']) {
    assert.equal((await tool('bob', action, A)).error, 'NOT_ALLOWED');
  }
  assert.equal((await tool('bob', 'status', B)).error, 'NOT_ALLOWED');
  await ui(B, 'allowStatus', { session: 'bob' });
  assert.equal((await tool('bob', 'status')).error, 'AMBIGUOUS');
  assert.equal(ok(await tool('bob', 'status', null, { all: true })).statuses.length, 2);
  await ui(A, 'denyStatus', { session: 'bob' });
  assert.equal((await tool('bob', 'status', A)).error, 'NOT_ALLOWED');
  assert.equal((await view(A)).run.participants.length, 1);
  assert.deepEqual(power, [['on', A]]);
  advance(24 * 60); assert.deepEqual((await view(B)).readers, []);
  assert.equal((await tool('bob', 'status')).error, 'NOT_ALLOWED');
});

test('slow query cannot block revocation or disclose results after revocation', async () => {
  const { ui, tool, machines } = await setup(A);
  await ui(A, 'allowStatus', { session: 'reader' });
  const waiting = Promise.withResolvers(), started = Promise.withResolvers();
  machines.get(A).status = async () => { started.resolve(); return waiting.promise; };
  const query = tool('reader', 'status', A);
  await started.promise;
  await ui(A, 'denyStatus', { session: 'reader' });
  waiting.resolve('running');
  assert.deepEqual(await query, { ok: false, error: 'NOT_ALLOWED' });
});
