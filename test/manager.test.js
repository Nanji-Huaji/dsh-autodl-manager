import test from 'node:test';
import assert from 'node:assert/strict';
import { createManager } from '../manager.js';

const uuid = 'pro-0123456789ab';
const token = 'test-autodl-not-real';
const hour = 3600000;
const owner = 'demo-session';
const reject = code => { throw Object.assign(new Error(token), { code }); };

function setup() {
  let record;
  const env = { time: Date.UTC(2026, 0, 1), state: 'stopped', boot: null, starts: 0, stops: 0, queries: 0, tasks: {} };
  const credentials = {
    readRecord: async () => structuredClone(record),
    modifyRecord: async (key, fn) => {
      assert.equal(key, 'autodl-manager/pro');
      if (env.readOnly) throw new Error(token);
      const next = await fn(structuredClone(record));
      record = JSON.parse(JSON.stringify(next));
      return next;
    },
  };
  const client = {
    status: async () => { env.queries++; return env.state; },
    snapshot: async () => ({ uuid, status: await client.status(), bootId: env.boot, ssh: null }),
    powerOn: async () => {
      assert.ok(record.payload.run); assert.equal(record.payload.grant, null);
      env.starts++;
      if (env.startError) reject(env.startError);
      env.state = 'running'; env.boot = new Date(env.time).toISOString();
    },
    powerOff: async () => { env.stops++; if (env.stopError) reject(env.stopError); env.state = 'stopped'; },
  };
  const options = {
    credentials, jobs: { get: (id, caller) => { assert.equal(caller, owner); return env.tasks[id]; } },
    now: () => env.time,
    connect: (key, target) => {
      if (key !== token || target !== uuid) reject('API_REJECTED');
      return client;
    },
  };
  const manager = createManager(options);
  const ui = (action, data = {}) => manager.ui(action, { revision: record?.payload.revision ?? '', ...data });
  const agent = (action, data = {}, session = owner) => manager.tool(action, data, session);
  const limits = { rate: 2, budget: 3, until: env.time + 4 * hour };
  const configure = async () => {
    const result = await ui('save', { uuid, token });
    assert.equal(result.ok, true); return result;
  };
  const authorize = async () => {
    await configure(); assert.equal((await ui('arm', { ...limits, session: owner })).ok, true);
  };
  const multiple = async (changes = {}) => {
    await configure();
    const result = await ui('armMultiple', { ...limits, session: owner, ...changes });
    assert.equal(result.ok, true);
    return result;
  };
  const bind = async (id = 'experiment') => {
    env.tasks[id] = { owner, startedAt: env.time, status: 'running' };
    const result = await agent('watch', { job_id: id });
    assert.equal(result.ok, true); return result.run;
  };
  return { manager, options, ui, agent, env, limits, client, configure, authorize, multiple, bind };
}

test('legacy records, per-instance tokens, defaults and history survive switching and removal', async () => {
  const { options, ui, limits, env, client, configure, manager } = setup();
  const second = 'pro-aaaaaaaaaaaa', third = 'pro-bbbbbbbbbbbb';
  const otherToken = 'another-secret';
  await configure();
  await ui('start', limits); await ui('stop'); await manager.tick();
  await options.credentials.modifyRecord('autodl-manager/pro', async record => {
    for (const key of ['others', 'name', 'gpu']) delete record.payload[key];
    return record;
  });
  const multi = createManager({ ...options, connect(key, target) {
    if (key !== (target === uuid ? token : otherToken)) reject('API_REJECTED');
    return { ...client, snapshot: async () => ({ uuid: target, status: env.state, gpu: 'RTX', priceYuanPerHour: 8.36 }) };
  } });
  const act = async (action, input) => multi.ui(action, { revision: (await ui('view')).revision, ...input });
  const legacy = await act('view');
  const inactive = { running: false, authorized: false, warning: null };
  assert.deepEqual(legacy.instances, [{ uuid, name: '', gpu: null, ...inactive }]);
  assert.equal(legacy.last.rate, 2);
  assert.equal((await act('save', { uuid: second, token: '' })).error, 'API_REJECTED');
  assert.equal((await act('view')).revision, legacy.revision);
  const saved = await act('save', { uuid: second, token: otherToken, name: '  B  ', add: true });
  assert.deepEqual(saved.instances, [{ uuid: second, name: 'B', gpu: 'RTX', ...inactive }, ...legacy.instances]);
  assert.equal(saved.last, null); assert.equal(saved.defaults, null);
  assert.equal((await act('save', { uuid: second, add: true })).error, 'DUPLICATE');
  assert.equal((await act('save', { uuid })).error, 'DUPLICATE');
  assert.equal((await act('save', { uuid: second, name: 'x'.repeat(61) })).error, 'NAME');
  assert.equal((await act('status', { revision: legacy.revision })).error, 'STALE');
  assert.equal((await act('clear', { revision: legacy.revision })).error, 'STALE');
  assert.equal((await act('arm', { ...limits, session: owner, rate: 7 })).ok, true);
  await act('revoke');
  assert.equal((await act('save', { uuid: third, token: '' })).instances.length, 3);
  const first = await act('select', { uuid });
  assert.deepEqual(first.last, legacy.last); assert.deepEqual(first.defaults, legacy.defaults);
  assert.equal((await act('status')).snapshot.uuid, uuid);
  assert.equal((await act('select', { uuid: second })).defaults.rate, 7);
  assert.equal((await multi.tool('status', {}, owner)).error, 'NOT_ALLOWED');
  await act('arm', { ...limits, session: owner });
  const status = await multi.tool('status', {}, owner);
  assert.equal(status.snapshot.uuid, second);
  assert.equal(status.instances, undefined);
  assert.doesNotMatch(JSON.stringify([legacy, saved, first, status]), /another-secret|test-autodl-not-real/);
  await act('revoke');
  assert.equal((await act('clear')).uuid, uuid);
  assert.equal((await act('select', { uuid: second })).error, 'STALE');
  assert.equal((await act('clear')).uuid, third);
  assert.equal((await act('clear')).configured, false);
  assert.doesNotMatch(JSON.stringify(await options.credentials.readRecord()), /pro-|another-secret|test-autodl-not-real/);
  assert.equal(env.starts, 1); assert.equal(env.stops, 1);
});

test('a grant or run locks only edits and removal, not switching; tools cannot select profiles', async () => {
  const { options, env, ui, agent, limits, manager, configure } = setup();
  const other = 'pro-aaaaaaaaaaaa';
  await configure();
  const profiles = createManager({ ...options, connect: () => ({ snapshot: async () => ({ uuid: other }) }) });
  const add = await profiles.ui('save', { revision: (await ui('view')).revision, uuid: other });
  assert.equal(add.uuid, other);
  assert.equal((await ui('select', { uuid })).uuid, uuid);
  assert.equal((await agent('select', { uuid: other })).error, 'NOT_ALLOWED');
  assert.equal((await ui('armMultiple', { ...limits, session: owner })).ok, true);
  for (const phase of ['armed', 'running', 'stopping', 'rearmed']) {
    if (phase === 'running') assert.equal((await agent('start')).ok, true);
    if (phase === 'stopping') assert.equal((await agent('stop')).ok, true);
    if (phase === 'rearmed') await manager.tick();
    for (const action of ['save', 'clear']) {
      assert.equal((await ui(action, { uuid })).error, 'ACTIVE', phase);
    }
    assert.equal((await ui('select', { uuid: other })).uuid, other);
    assert.equal((await agent('usage')).uuid, uuid);
    assert.equal((await ui('select', { uuid })).uuid, uuid);
  }
  env.time = limits.until + 1;
  assert.equal((await ui('select', { uuid: other })).uuid, other);
  assert.equal((await ui('view')).authorization, null);
  assert.equal((await ui('select', { uuid })).authorization, null);
  assert.equal((await agent('start')).error, 'NOT_ALLOWED');
});

test('repeated starts require a UI grant, the same session, a unique reservation and no open run', async () => {
  const { ui, env, agent, limits, multiple } = setup();
  const result = await multiple({ starts: 30, spentCents: -100, resumeAllowed: true });
  assert.equal(result.authorization.mode, 'multiple');
  assert.equal(result.authorization.starts, 0);
  assert.equal(result.authorization.remainingYuan, limits.budget);
  assert.equal((await agent('usage', {}, 'foreign')).error, 'NOT_ALLOWED');
  assert.equal((await agent('start', {}, 'foreign')).error, 'NOT_ALLOWED');
  assert.equal((await agent('armMultiple', { ...limits, session: owner })).error, 'NOT_ALLOWED');
  assert.equal((await ui('start', limits)).error, 'ACTIVE');
  assert.equal((await ui('armMultiple', { ...limits, session: owner })).error, 'ACTIVE');
  const attempts = await Promise.all([agent('start', { budget: 100, until: limits.until + hour }), agent('start')]);
  assert.equal(attempts.filter(x => x.ok).length, 1);
  const run = attempts.find(x => x.ok);
  assert.equal(run.run.budget, limits.budget);
  assert.equal(run.authorization.canStart, false);
  assert.equal(run.authorization.starts, 1);
  assert.equal((await agent('stop', {}, 'foreign')).error, 'NOT_ALLOWED');
  assert.equal((await agent('start')).error, 'ACTIVE');
  assert.equal(env.starts, 1); assert.equal(env.stops, 0);
});

test('three runs share one budget, exclude off time and survive reload before and after settlement', async () => {
  const { manager, options, ui, agent, env, multiple, bind, limits } = setup();
  await multiple();
  const start = await agent('start');
  assert.equal(start.run.bindBy, env.time + 600000);
  assert.equal((await bind()).bindBy, null);
  env.time += hour / 2;
  assert.equal((await agent('usage')).authorization.spentYuan, 1);
  env.tasks.experiment.status = 'completed';
  await manager.tick();
  assert.equal((await agent('start')).error, 'ACTIVE');
  const restarted = createManager(options);
  await restarted.tick();
  const off = await agent('usage');
  assert.equal(off.run, null); assert.equal(off.authorization.canStart, true);
  assert.equal(off.authorization.remainingYuan, 2);
  assert.equal(off.last.cumulative.starts, 1);
  env.time += hour;
  const second = await restarted.tool('start', {}, owner);
  assert.equal(second.run.budget, 2);
  assert.equal(second.run.deadline, env.time + hour - 60000);
  assert.equal(second.authorization.until, limits.until);
  env.time += 60000;
  await agent('stop');
  env.time += 30000; // include stop latency, rounded up to a cent
  await manager.tick();
  const next = await ui('view');
  assert.equal(next.authorization.remainingYuan, 1.95);
  assert.equal(next.authorization.starts, 2);
  assert.equal(next.defaults.budget, limits.budget);
  assert.equal(next.last.cumulative.spentYuan, 1.05);
  env.time = limits.until - 180000;
  const third = await agent('start');
  assert.equal(third.run.deadline, limits.until - 60000);
  assert.equal(third.run.bindBy, third.run.deadline);
  await bind('final'); env.time = third.run.deadline;
  await manager.tick(); await manager.tick();
  const ended = await agent('usage');
  assert.equal(ended.authorization, null);
  assert.equal(ended.last.cumulative.starts, 3);
  assert.equal(ended.last.reason, 'limit');
  assert.equal((await agent('start')).error, 'NOT_ALLOWED');
  assert.equal(env.starts, 3); assert.equal(env.stops, 3);
});

test('rounded per-boot charges cannot reset the budget or leave a two-minute shortfall', async () => {
  const { manager, agent, env, multiple, ui, limits, configure } = setup();
  await configure();
  assert.equal((await ui('armMultiple', { ...limits, budget: 1.111, session: owner })).error, 'CENTS');
  await multiple({ budget: .08 });
  for (let index = 0; index < 2; index++) {
    const start = await agent('start');
    assert.equal(start.run.budget, index ? .07 : .08);
    assert.equal(start.run.deadline, env.time + (index ? 66000 : 84000));
    env.time += 1000; await agent('stop'); await manager.tick();
  }
  const result = await agent('usage');
  assert.equal(result.authorization, null);
  assert.equal(result.last.cumulative.spentYuan, .02);
  assert.equal(result.last.cumulative.remainingYuan, .06);
  assert.equal((await agent('start')).error, 'NOT_ALLOWED');
});

test('revocation during a run or pending stop never drops shutdown protection or re-arms', async () => {
  for (const phase of ['before', 'during', 'stopping', 'manual']) {
    const { manager, agent, env, multiple, ui, bind } = setup();
    await multiple();
    if (phase !== 'before') { await agent('start'); await bind(); }
    if (phase === 'stopping') await agent('stop');
    if (phase === 'manual') await ui('stop');
    else await ui('revoke');
    if (phase === 'before') assert.equal((await agent('usage')).error, 'NOT_ALLOWED');
    else assert.equal((await agent('usage')).authorization, null);
    if (phase !== 'before') {
      env.tasks.experiment.status = 'failed'; await manager.tick(); await manager.tick();
      assert.equal(env.stops, 1); assert.equal((await agent('usage')).run, null);
    }
    assert.equal((await agent('start')).error, 'NOT_ALLOWED');
  }
});

test('unbound multiple grant expires at ten minutes, even across restart or a late watch', async () => {
  const { agent, env, multiple, options } = setup();
  await multiple(); const started = await agent('start');
  env.time = started.run.bindBy - 1;
  const restarted = createManager(options);
  await restarted.tick(); assert.equal(env.stops, 0);
  env.time++;
  env.tasks.slow = { owner, status: 'running', startedAt: env.time };
  assert.equal((await agent('watch', { job_id: 'slow' })).error, 'WINDOW');
  await restarted.tick();
  assert.equal((await agent('usage')).authorization, null);
  assert.equal(env.stops, 1);
  await restarted.tick();
  assert.equal((await agent('usage')).last.reason, 'unbound');
  assert.equal((await agent('start')).error, 'NOT_ALLOWED');
});

test('failed starts and ambiguous responses cannot replay; no blind stop without boot evidence', async () => {
  for (const code of ['API_REJECTED', 'REQUEST_FAILED']) {
    const { manager, agent, env, multiple } = setup();
    await multiple(); env.startError = code;
    assert.equal((await agent('start')).error, code === 'API_REJECTED' ? code : 'UNCERTAIN');
    env.state = 'running';
    await manager.tick(); assert.equal(env.stops, 0);
    if (code === 'REQUEST_FAILED') {
      assert.equal((await agent('usage')).warning, 'STOP_FAILED');
      env.boot = new Date(env.time).toISOString(); await manager.tick(); await manager.tick();
      assert.equal(env.stops, 1);
    }
    assert.equal((await agent('start')).error, 'NOT_ALLOWED');
    assert.equal(env.starts, 1);
  }
});

test('external shutdown, different boot or rejected shutdown followed by off cannot restore permission', async () => {
  for (const reason of ['external', 'differentBoot', 'rejected']) {
    const { manager, agent, env, multiple } = setup();
    await multiple(); await agent('start'); await manager.tick();
    env.time += 60000;
    if (reason === 'rejected') {
      env.stopError = 'API_REJECTED'; assert.equal((await agent('stop')).error, 'STOP_FAILED');
    }
    if (reason === 'differentBoot') {
      env.boot = new Date(env.time).toISOString(); await agent('stop');
    } else env.state = 'stopped';
    await manager.tick();
    assert.equal((await agent('usage')).run, null);
    assert.equal((await agent('start')).error, 'NOT_ALLOWED');
    assert.equal(env.stops, reason === 'rejected' ? 1 : 0);
  }
});

test('verified boot retries with backoff after a prolonged outage; UI may retry early', async () => {
  for (const manual of [true, false]) {
    const { manager, agent, env, multiple, ui } = setup();
    await multiple(); await agent('start'); env.stopError = 'REQUEST_FAILED';
    await agent('stop');
    for (let n = 0; n < 4; n++) { env.time += 60000; await manager.tick(); }
    assert.equal(env.stops, 3);
    env.stopError = null;
    if (manual) await ui('stop');
    else { env.time += 60000; await manager.tick(); }
    assert.equal(env.stops, 4); await manager.tick();
    assert.equal((await agent('usage')).run, null);
    assert.equal(!!(await agent('usage')).authorization, !manual);
  }
});

test('loading, binding, replacing and clearing the token never changes power or echoes secrets', async () => {
  const { ui, agent, env, configure, options, manager } = setup();
  assert.equal((await ui('view')).configured, false);
  assert.equal((await agent('status')).error, 'NOT_CONFIGURED');
  await manager.tick(); assert.equal(env.queries, 0);
  assert.equal((await ui('save', { uuid: 'wrong', token })).error, 'UUID');
  const saved = await configure();
  const failed = await ui('save', { uuid, token: 'bad' });
  assert.equal(failed.error, 'API_REJECTED');
  assert.equal((await ui('view')).revision, saved.revision);
  for (const response of [saved, failed, await ui('view'), await agent('status'), await agent('ssh'), await agent('usage')]) {
    assert.doesNotMatch(JSON.stringify(response), /test-autodl-not-real|bad/);
  }
  assert.equal((await ui('save', { uuid, token: '' })).configured, true);
  assert.equal((await ui('clear', { revision: saved.revision })).error, 'STALE');
  assert.equal((await ui('clear')).configured, false);
  assert.doesNotMatch(JSON.stringify(await options.credentials.readRecord()), /test-autodl-not-real|pro-/);
  assert.equal(env.starts + env.stops, 0);
});

test('all grants, identity edits and externally started runs stay out of agent control', async () => {
  const { agent, env, ui, limits, configure } = setup();
  await configure();
  for (const action of ['save', 'clear', 'view', 'arm', 'revoke', 'start', 'stop', 'tick', 'release']) {
    assert.equal((await agent(action, { ...limits, session: owner, ui: true })).error, 'NOT_ALLOWED');
  }
  env.state = 'running'; env.boot = 'other';
  assert.equal((await ui('start', limits)).error, 'NOT_STOPPED');
  assert.equal((await ui('arm', { ...limits, session: owner })).error, 'NOT_STOPPED');
  assert.equal((await ui('stop', { bootId: 'old' })).error, 'STALE');
  assert.equal(env.stops, 0);
  assert.equal((await ui('stop', { bootId: 'other' })).requested, 'stop');
  assert.equal(env.stops, 1);
});

test('one session, one start: no escalation, overlapping operations, retargeting or replay', async () => {
  const { manager, agent, env, ui, authorize } = setup();
  await authorize();
  assert.equal((await agent('start', {}, 'foreign')).error, 'NOT_ALLOWED');
  assert.equal((await manager.tool('start', {})).error, 'NOT_ALLOWED');
  const pair = await Promise.all([agent('start'), agent('start')]);
  assert.equal(pair.filter(r => r.ok).length, 1);
  assert.equal(env.starts, 1);
  assert.equal((await ui('clear')).error, 'ACTIVE');
  assert.equal((await ui('save', { uuid, token })).error, 'ACTIVE');
  assert.equal((await agent('stop', {}, 'foreign')).error, 'NOT_ALLOWED');
  assert.equal((await agent('stop')).requested, 'stop');
  assert.equal((await agent('usage')).run.reason, 'requested');
  await manager.tick();
  assert.equal((await agent('usage')).run, null);
  assert.equal((await agent('start')).error, 'NOT_ALLOWED');
  assert.equal(env.starts, 1);
});

test('manual runs cannot be stopped by a session and deadlines persist across reload', async () => {
  const { ui, agent, env, limits, configure, options } = setup();
  await configure();
  const result = await ui('start', { ...limits, until: env.time + hour });
  assert.equal(result.run.deadline, env.time + hour - 60000);
  assert.equal((await agent('stop')).error, 'NOT_ALLOWED');
  env.time += hour;
  const restarted = createManager(options);
  await restarted.tick(); assert.equal(env.stops, 1);
  await restarted.tick(); assert.equal((await restarted.ui('view', {})).last.reason, 'limit');
});

test('rate, budget, deadline and insufficient time are enforced on host and rechecked at start', async () => {
  const { ui, agent, env, limits, configure } = setup();
  await configure();
  for (const item of [{ rate: 0 }, { budget: -1 }, { rate: NaN }, { budget: '20' }, { budget: .01 }, { until: env.time }, { until: env.time + 25 * hour }]) {
    assert.equal((await ui('start', { ...limits, ...item })).ok, false);
  }
  await ui('arm', { ...limits, session: owner });
  env.time = limits.until - 30000;
  assert.equal((await agent('start')).error, 'WINDOW');
  await ui('revoke'); assert.equal((await agent('start')).error, 'NOT_ALLOWED');
  assert.equal(env.starts, 0);
});

test('budget cutoff, cost, stop retry and provider-confirmed settlement', async () => {
  const { agent, manager, env, authorize } = setup();
  await authorize(); const started = await agent('start');
  assert.equal(started.run.deadline, env.time + 1.5 * hour - 60000);
  env.time += hour;
  assert.equal((await agent('usage')).run.estimatedYuan, 2);
  await manager.tick(); assert.equal(env.stops, 0);
  env.time = started.run.deadline; env.stopError = 'REQUEST_FAILED';
  assert.equal((await manager.tick()).error, 'STOP_FAILED');
  await manager.tick(); assert.equal(env.stops, 1);
  env.stopError = null; env.time += 60000;
  await manager.tick(); assert.equal(env.stops, 2);
  await manager.tick(); const result = await agent('usage');
  assert.equal(result.run, null); assert.equal(result.last.estimatedYuan, 3);
});

test('a failed durable write or cancelled operation cannot initiate billing', async () => {
  const { manager, agent, env, authorize } = setup();
  await authorize(); env.readOnly = true;
  assert.equal((await agent('start')).error, 'UNAVAILABLE');
  assert.equal((await manager.tool('start', {}, owner, AbortSignal.abort())).error, 'CANCELLED');
  assert.equal(env.starts, 0);
});

test('one-shot start with lost confirmation recovers and shuts down the verified boot', async () => {
  const { client, env, agent, authorize, options } = setup();
  await authorize();
  const on = client.powerOn;
  client.powerOn = async () => { await on(); env.readOnly = true; };
  assert.equal((await agent('start')).error, 'UNCERTAIN');
  env.readOnly = false;
  const recovered = createManager(options);
  await recovered.tick(); await recovered.tick();
  assert.equal(env.stops, 1);
  assert.equal((await agent('start')).error, 'NOT_ALLOWED');
});

test('legacy live window and job survive reload, binding and settlement without a new start', async () => {
  const { env, agent, multiple, options, bind } = setup();
  await multiple(); await agent('start'); await bind();
  await options.credentials.modifyRecord('autodl-manager/pro', async record => {
    const run = record.payload.run;
    run.jobId = run.participants[0].jobId; run.bindBy = run.participants[0].bindBy;
    delete run.participants; delete run.used; delete run.once;
    return record;
  });
  const recovered = createManager(options);
  await recovered.tick();
  assert.equal((await recovered.ui('view', {})).run.participants[0].jobId, 'experiment');
  env.tasks.experiment.status = 'completed'; await recovered.tick(); await recovered.tick();
  assert.equal((await agent('usage')).authorization.starts, 1);
  assert.equal(env.starts, 1); assert.equal(env.stops, 1);
});

test('power failure never permits automatic retry and ambiguous outcomes keep the guard', async () => {
  for (const code of ['API_REJECTED', 'REQUEST_FAILED']) {
    const { env, authorize, agent, manager, limits } = setup();
    await authorize(); env.startError = code;
    const result = await agent('start');
    assert.equal(result.error, code === 'API_REJECTED' ? code : 'UNCERTAIN');
    assert.equal((await agent('start')).ok, false);
    env.boot = new Date(env.time).toISOString();
    env.time = limits.until; env.state = 'running'; await manager.tick();
    assert.equal(env.starts, 1); assert.equal(env.stops, code === 'API_REJECTED' ? 0 : 1);
  }
});

test('stale boot identity cannot shut down a different run', async () => {
  const { env, manager, authorize, agent } = setup();
  await authorize(); await agent('start'); await manager.tick();
  env.time += hour; env.boot = new Date(env.time).toISOString();
  const result = await agent('stop');
  assert.equal(result.last.reason, 'differentBoot'); assert.equal(env.stops, 0);
});

test('known boot must still match at shutdown and repeated stop failures are bounded', async () => {
  const { env, manager, authorize, agent } = setup();
  await authorize(); await agent('start'); await manager.tick();
  const boot = env.boot; env.boot = null;
  assert.equal((await agent('stop')).error, 'STOP_FAILED'); assert.equal(env.stops, 0);
  env.boot = boot; env.stopError = 'REQUEST_FAILED';
  for (let i = 0; i < 5; i++) { env.time += 60000; await manager.tick(); }
  assert.equal(env.stops, 3); assert.equal((await agent('usage')).warning, 'STOP_FAILED');
  env.state = 'stopped'; await manager.tick(); assert.equal((await agent('usage')).run, null);
});

test('only an owned, current background job can trigger early shutdown', async () => {
  for (const status of ['completed', 'failed', 'killed', 'gone']) {
    const { manager, env, authorize, agent } = setup();
    await authorize(); await agent('start');
    const watch = () => agent('watch', { job_id: 'test-123' });
    const job = env.tasks['test-123'] = { owner: 'wrong', startedAt: env.time, status: 'running' };
    assert.equal((await watch()).error, 'JOB');
    job.owner = owner; job.startedAt--;
    assert.equal((await watch()).error, 'JOB');
    job.startedAt++; assert.equal((await watch()).run.jobId, 'test-123');
    await manager.tick(); assert.equal(env.stops, 0);
    if (status === 'gone') delete env.tasks['test-123']; else job.status = status;
    await manager.tick(); assert.equal(env.stops, 1);
    await manager.tick(); assert.equal((await agent('usage')).last.reason, 'job');
  }
});
