import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api, GPU_SPECS, validUuid } from '../api.js';

// Everything, including the transport, is synthetic. No network or env access.
const UUID = 'pro-0123456789ab';
const OTHER = 'pro-ffffffffffff';
const TOKEN = 'test-placeholder';
const BASE = 'https://api.autodl.com/api/v1/dev/instance/pro/';
const SECRET = 'NEVER_EXPOSE';
const details = {
  region_sign: 'bj-B1', snapshot_gpu_alias_name: 'NVIDIA RTX PRO 6000',
  payg_price: 1970, origin_pay_price: 3030,
  proxy_host: 'connect.example.autodl.com', ssh_port: 34222,
  root_password: SECRET, jupyter_token: SECRET, ssh_command: SECRET,
  usage_info: { valid_at: '2025-12-15T18:35:52+08:00' },
};
const row = {
  uuid: UUID, status: 'running', req_gpu_amount: 2, charge_type: 'payg', name: SECRET,
  started_at: { Valid: true, Time: '2025-12-15T17:31:05+08:00' },
};
const success = data => Response.json({ code: 'Success', data, msg: SECRET, request_id: SECRET });

function stub({ state = 'running', info = details, list = [row] } = {}) {
  const calls = [];
  const client = api(TOKEN, UUID, async (url, options) => {
    // Constructing a Request also rejects unsupported fetch options such as GET bodies.
    const request = new Request(url, options);
    calls.push(request);
    if (url === `${BASE}snapshot?instance_uuid=${UUID}`) return success(info);
    if (url === `${BASE}status?instance_uuid=${UUID}`) return success(state);
    if (url === `${BASE}list`) return typeof list === 'function' ? list() : success({ list });
    if (url === `${BASE}power_on` || url === `${BASE}power_off`) return success(null);
    throw new Error(SECRET);
  });
  return { client, calls };
}

function safeError(code) {
  return error => {
    assert.equal(error.code, code);
    assert.deepEqual(Object.keys(error), ['code']);
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(error.stack, new RegExp(`${SECRET}|${TOKEN}|${UUID}|${OTHER}`));
    return true;
  };
}

test('only documented Pro IDs and nonempty raw tokens are accepted', () => {
  assert.equal(validUuid(UUID), true);
  for (const id of [null, [UUID], 123, 'test', UUID.slice(1), UUID.toUpperCase(), UUID + '?x', UUID + '\n']) {
    assert.equal(validUuid(id), false);
    assert.throws(() => api(TOKEN, id, () => {}), safeError('INVALID_CONFIG'));
  }
  for (const token of [undefined, '', ' ', `${TOKEN}\r\nX: ${SECRET}`, [TOKEN]]) {
    assert.throws(() => api(token, UUID, () => {}), safeError('INVALID_CONFIG'));
  }
});

test('snapshot projects the selected instance and discounted quote without multiplying by GPU count', async () => {
  const { client, calls } = stub({ list: [{ ...row, uuid: OTHER, req_gpu_amount: 4 }, row] });
  assert.deepEqual(await client.snapshot(), {
    uuid: UUID, status: 'running', gpu: 'NVIDIA RTX PRO 6000', region: 'bj-B1', gpuCount: 2,
    priceYuanPerHour: 1.97, ssh: { host: details.proxy_host, port: 34222, user: 'root' },
    bootId: '2025-12-15T09:31:05.000Z',
  });
  assert.deepEqual(calls.map(r => [r.method, r.url]), [
    ['GET', `${BASE}snapshot?instance_uuid=${UUID}`], ['GET', `${BASE}status?instance_uuid=${UUID}`],
    ['POST', `${BASE}list`],
  ]);
  assert.deepEqual(await calls[2].json(), { page_index: 1, page_size: 100 });
  for (const r of calls) {
    assert.equal(r.redirect, 'error');
    assert.equal(r.cache, 'no-store');
    assert.equal(r.credentials, 'omit');
    assert.equal(r.headers.get('authorization'), TOKEN);
  }
});

test('PAYG quote is validated, never inferred from the original price or used for subscriptions', async () => {
  for (const payg_price of [null, undefined, 0, -100, 1, 19.5, '1970', 10000001, {}, SECRET]) {
    const { client } = stub({ info: { ...details, payg_price } });
    assert.equal((await client.snapshot()).priceYuanPerHour, null);
  }
  const { client } = stub({ info: { ...details, charge_type: 'monthly' } });
  assert.equal((await client.snapshot()).priceYuanPerHour, null);
  const one = stub({ state: 'shutdown', info: { payg_price: 8360 }, list: [{ ...row, req_gpu_amount: 1 }] });
  assert.equal((await one.client.snapshot()).priceYuanPerHour, 8.36);
});

test('status is one GET and does not guess unknown or released states', async () => {
  for (const [state, expected] of [
    ['shutdown', 'stopped'], ['stopped', 'stopped'], ['running', 'running'],
    ['starting', 'starting'], ['stopping', 'stopping'], ['booting', 'starting'],
    ['shutting_down', 'stopping'], ['released', 'unknown'], [SECRET, 'unknown'],
  ]) {
    const { client, calls } = stub({ state });
    assert.equal(await client.status(), expected);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${BASE}status?instance_uuid=${UUID}`);
  }
});

test('optional metadata cannot supply another instance or block required fields on failure', async () => {
  for (const list of [
    [{ ...row, uuid: OTHER }], [row, row], null,
    () => { throw new Error(SECRET); }, () => Response.json({ code: 'Denied', msg: SECRET }),
  ]) {
    const { client, calls } = stub({ list });
    const result = await client.snapshot();
    assert.equal(result.status, 'running');
    assert.equal(result.gpuCount, null);
    assert.equal(result.bootId, null);
    assert.equal(result.ssh.port, 34222);
    assert.equal(calls.length, 3);
  }
});

test('slow optional metadata times out without losing the instance snapshot', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let notify;
  const started = new Promise(resolve => { notify = resolve; });
  const { client, calls } = stub({ list: () => { notify(); return new Promise(() => {}); } });
  const pending = client.snapshot();
  await started;
  t.mock.timers.tick(3_000);
  const result = await pending;
  assert.equal(calls.length, 3);
  assert.equal(calls[2].signal.aborted, true);
  assert.equal(result.status, 'running');
  assert.equal(result.gpuCount, null);
  assert.equal(result.bootId, null);
});

test('bootId requires a valid running started_at, not the usage sample timestamp', async () => {
  for (const override of [
    { status: 'shutdown' }, { started_at: null }, { started_at: { ...row.started_at, Valid: false } },
    { started_at: { Valid: true, Time: '0001-01-01T00:00:00Z' } },
    { started_at: { Valid: true, Time: SECRET } },
  ]) {
    const { client } = stub({ list: [{ ...row, ...override, charge_type: 'monthly' }] });
    const result = await client.snapshot();
    assert.equal(result.bootId, null);
    assert.equal(result.priceYuanPerHour, null);
  }
  const { client } = stub({ state: 'shutdown' });
  const result = await client.snapshot();
  assert.equal(result.bootId, null);
  assert.equal(result.ssh, null);
});

test('SSH is limited to valid AutoDL endpoints, never parsed from a command', async () => {
  const host = 'connect.example.seetacloud.com';
  for (const [proxy_host, ssh_port] of [
    ['evilautodl.com', 22], ['connect.autodl.com.evil.test', 22], ['root@' + host, 22],
    [host + '\n', 22], [null, 22], [host, 0], [host, 65536], [host, '22'], [host, 1.5],
  ]) {
    const { client } = stub({ info: { ...details, proxy_host, ssh_port, ssh_command: `ssh root@${host}` } });
    assert.equal((await client.snapshot()).ssh, null);
  }
  const { client } = stub({ info: { ...details, proxy_host: host } });
  assert.deepEqual((await client.snapshot()).ssh, { host, port: 34222, user: 'root' });
});

test('required responses fail closed on missing data or mismatched ID', async () => {
  for (const options of [{ info: null }, { info: [] }, { info: { uuid: OTHER } }, { state: {} }]) {
    const { client, calls } = stub(options);
    await assert.rejects(client.snapshot(), safeError('REQUEST_FAILED'));
    assert.equal(calls.length, 2);
  }
});

test('power operations send only fixed JSON bodies, with no response or command passthrough', async () => {
  const { client, calls } = stub();
  assert.deepEqual(Object.keys(client).sort(), ['create', 'findCreated', 'powerOff', 'powerOn', 'snapshot', 'status']);
  assert.equal(await client.powerOn({ start_command: SECRET }), undefined);
  assert.equal(await client.powerOff(OTHER), undefined);
  assert.deepEqual(calls.map(r => [r.method, r.url, r.redirect]), [
    ['POST', `${BASE}power_on`, 'error'], ['POST', `${BASE}power_off`, 'error'],
  ]);
  assert.deepEqual(await calls[0].json(), { instance_uuid: UUID, payload: 'gpu' });
  assert.deepEqual(await calls[1].json(), { instance_uuid: UUID });
});

test('power requests never retry, leak errors, or mistake ambiguous failures for rejections', async () => {
  for (const [response, code] of [
    [() => Response.json({ code: SECRET, msg: SECRET, data: details }), 'API_REJECTED'],
    [() => new Response(SECRET, { status: 403 }), 'API_REJECTED'],
    [() => new Response(SECRET, { status: 503 }), 'REQUEST_FAILED'],
    [() => Response.redirect(`https://example.invalid/${SECRET}`), 'REQUEST_FAILED'],
    [() => ({ redirected: true, ok: true, json: () => ({ code: 'Success' }) }), 'REQUEST_FAILED'],
    [() => new Response(SECRET), 'REQUEST_FAILED'],
    [() => Response.json({ msg: SECRET }), 'REQUEST_FAILED'],
    [() => { throw Object.assign(new Error(SECRET), { code: 'API_REJECTED' }); }, 'REQUEST_FAILED'],
  ]) {
    let count = 0;
    const client = api(TOKEN, UUID, async () => { count++; return response(); });
    await assert.rejects(client.powerOn(), safeError(code));
    assert.equal(count, 1);
  }
});

test('deadline covers both initial connection and response parsing, even if the stub ignores abort', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const readingBody of [false, true]) {
    let signal;
    const hang = () => new Promise(() => {});
    const client = api(TOKEN, UUID, async (_url, init) => {
      signal = init.signal;
      return readingBody ? { ok: true, json: hang } : hang();
    });
    const pending = client.powerOff();
    await Promise.resolve();
    assert.equal(signal.aborted, false);
    t.mock.timers.tick(10_000);
    await assert.rejects(pending, safeError('REQUEST_FAILED'));
    assert.equal(signal.aborted, true);
  }
});

const creation = { spec: '4090D', tag: 'dsh-0123456789abcdef0123' };
const lookup = { ...creation, start: Date.parse('2026-03-02T09:00:00Z') };
const created = {
  uuid: OTHER, name: creation.tag, created_at: '2026-03-02T17:00:00.532195+08:00',
  req_gpu_amount: 1, gpu_spec_uuid: creation.spec, charge_type: 'payg', root_password: SECRET,
};

test('create uses only the eight approved GPU specs and a fixed single-GPU image, never arbitrary options', async () => {
  assert.deepEqual(GPU_SPECS, ['h800', 'v-48g', 'pro6000-p', 'v-32g-p', 'v-48g-350w', '5090-p', '4090D', 'pro5000']);
  assert.ok(Object.isFrozen(GPU_SPECS));
  const calls = [];
  const client = api(TOKEN, UUID, async (url, init) => {
    calls.push(new Request(url, init));
    return success(OTHER);
  });
  for (const spec of GPU_SPECS) {
    const value = await client.create({
      spec, tag: creation.tag, req_gpu_amount: 8, start_command: SECRET, instance_name: SECRET,
      expand_system_disk_by_gb: 100, image_uuid: SECRET, instance_uuid: UUID, gpu_spec_uuid: SECRET,
    });
    assert.equal(value, OTHER);
    assert.equal(calls.length, 1);
    const request = calls.pop();
    assert.equal(request.method, 'POST');
    assert.equal(request.url, `${BASE}create`);
    assert.equal(request.headers.get('authorization'), TOKEN);
    assert.equal(request.redirect, 'error');
    assert.deepEqual(await request.json(), {
      instance_name: creation.tag, req_gpu_amount: 1, expand_system_disk_by_gb: 0,
      image_uuid: 'base-image-ec1e9vdbd3', cuda_v_from: 128, gpu_spec_uuid: spec,
    });
  }
});

test('invalid GPU specs, tags and recovery windows are rejected before reaching the network', async () => {
  const { client, calls } = stub();
  for (const value of [undefined, null, {}, ...['4090d', 'v-48g ', null, [creation.spec], SECRET].map(spec => ({ ...creation, spec })),
    ...[creation.tag.toUpperCase(), creation.tag + '\n', creation.tag.slice(1), creation.tag + 'a',
      'dsh-' + 'z'.repeat(20), [creation.tag], null].map(tag => ({ ...creation, tag }))]) {
    await assert.rejects(client.create(value), safeError('INVALID_CONFIG'));
    assert.equal(await client.findCreated({ ...value, start: lookup.start }), null);
  }
  for (const start of [NaN, Infinity, null, '2026', undefined, 1.25]) {
    assert.equal(await client.findCreated({ ...creation, start }), null);
  }
  assert.equal(calls.length, 0);
});

test('create never retries an uncertain POST or accepts an invalid, nested or source ID', async t => {
  for (const respond of [
    ...[null, undefined, SECRET, [OTHER], { uuid: OTHER }, UUID, OTHER + '\n'].map(value => () => success(value)),
    () => new Response(SECRET, { status: 503 }), () => { throw new Error(SECRET); },
  ]) {
    let calls = 0;
    const client = api(TOKEN, UUID, async () => { calls++; return respond(); });
    await assert.rejects(client.create(creation), safeError('REQUEST_FAILED'));
    assert.equal(calls, 1);
  }
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  const client = api(TOKEN, UUID, async () => { calls++; return new Promise(() => {}); });
  const pending = client.create(creation);
  t.mock.timers.tick(10_000);
  await assert.rejects(pending, safeError('REQUEST_FAILED'));
  assert.equal(calls, 1);
});

test('creation recovery accepts one exact tag within inclusive time bounds, without issuing another create', async () => {
  for (const created_at of [created.created_at, '2026-03-02T08:59:00Z', '2026-03-02T09:10:00.000Z']) {
    const { client, calls } = stub({ list: [row, { ...created, created_at }] });
    assert.equal(await client.findCreated(lookup), OTHER);
    assert.deepEqual(calls.map(r => [r.method, r.url]), [['POST', `${BASE}list`]]);
    assert.deepEqual(await calls[0].json(), { page_index: 1, page_size: 100 });
  }
});

test('creation recovery refuses ambiguous names, source ID, wrong spec, billing, GPU count or timestamp', async () => {
  const invalidRows = [
    { name: creation.tag + ' ' }, { name: undefined }, { uuid: UUID }, { uuid: 'pro-xyz' }, { uuid: null },
    { gpu_spec_uuid: 'h800' }, { req_gpu_amount: 2 }, { req_gpu_amount: '1' }, { charge_type: 'monthly' },
    ...['2026-03-02T08:58:59.999Z', '2026-03-02T09:10:00.001Z', '2026-03-02T09:00:00', '2026-02-30T09:00:00Z',
      SECRET, undefined, lookup.start, row.started_at].map(created_at => ({ created_at })),
  ];
  for (const list of [null, [], [null], [created, { ...created, uuid: UUID }], [created, { name: creation.tag }],
    ...invalidRows.map(change => [{ ...created, ...change }])]) {
    const { client, calls } = stub({ list });
    assert.equal(await client.findCreated(lookup), null);
    assert.equal(calls.length, 1);
  }
  const { client, calls } = stub({ list: () => { throw new Error(SECRET); } });
  await assert.rejects(client.findCreated(lookup), safeError('REQUEST_FAILED'));
  assert.equal(calls.length, 1);
});
