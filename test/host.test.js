import assert from 'node:assert/strict';
import test from 'node:test';
import { apply } from '../index.js';

function host(t) {
  const tools = new Map();
  let route, record;
  apply({
    tools: { register: tool => tools.set(tool.name, tool) },
    credentials: {
      readRecord: async () => structuredClone(record),
      modifyRecord: async (_key, change) => { record = await change(structuredClone(record)); },
    }, jobs: {},
    connection: { fetch: { register(entry) { route = entry; } } },
    effect(register) { t.after(register()); },
  });
  return { tools, route };
}

test('tools accept an optional target but never a token, grant or run limits', async t => {
  const { tools } = host(t);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([...tools.keys()].sort(), ['autodl_create', 'autodl_ssh', 'autodl_start', 'autodl_status', 'autodl_stop', 'autodl_usage', 'autodl_watch']);
  const ctx = { agent: { id: 'demo-session' } };
  for (const tool of tools.values()) {
    assert.equal(tool.parameters.additionalProperties, false);
    if (tool.name === 'autodl_create') {
      assert.deepEqual(Object.keys(tool.parameters.properties), ['grant_id', 'spec']);
      for (const input of [{ spec: 'pro6000-p' }, { grant_id: 'x' }, { spec: 'all', grant_id: 'x' },
        { spec: 'h800', grant_id: 'x', budget: 100 }, { spec: 'h800', grant_id: 'x', start_command: 'test' }]) {
        assert.equal((await tool.execute(input, ctx)).error, 'BAD_REQUEST');
      }
    } else assert.equal(tool.parameters.properties.uuid.type, 'string');
    assert.equal((await tool.execute({ uuid: 'invalid' }, ctx)).error, 'BAD_REQUEST');
    assert.equal((await tool.execute({ token: 'x', action: 'arm' }, ctx)).error, 'BAD_REQUEST');
    const result = await tool.execute(tool.name === 'autodl_watch' ? { job_id: 'demo' } : {}, ctx);
    assert.deepEqual(result, { ok: false, error: 'NOT_CONFIGURED' });
    assert.equal(tool.output.render({}, result)[0].text, JSON.stringify(result));
  }
});

test('only the buffered owner route accepts panel actions, with explicit JSON and no caching', async t => {
  const { route } = host(t);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(route.path, '/api/autodlManager/action');
  assert.deepEqual(route.methods, ['POST']); assert.equal(route.requestBody, 'buffered');
  const headers = { 'Content-Type': 'application/json', 'X-AutoDL-Manager': '1' };
  const request = (body, hdr = headers) => route.fetch(new Request(`https://example.invalid${route.path}`, { method: 'POST', body, headers: hdr }));
  const body = JSON.stringify({ action: 'view' });
  const result = await request(body);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal((await result.json()).configured, false);
  assert.equal((await request(body, {})).status, 403);
  assert.equal((await (await request(JSON.stringify({ action: 'stop', revision: '' }))).json()).error, 'STALE');
  assert.equal((await request(body, { 'Content-Type': 'application/json' })).status, 403);
  for (const content of ['not JSON', JSON.stringify({ action: 'tick' }), JSON.stringify({ action: 'view', token: 'x'.repeat(13000) })]) {
    assert.equal((await request(content)).status, 400);
  }
});

test('agent follows its grant, not the displayed instance; shared sessions get the same discounted rate', async t => {
  const { route, tools } = host(t);
  await new Promise(resolve => setImmediate(resolve));
  const first = 'pro-aaaaaaaaaaaa', second = 'pro-bbbbbbbbbbbb';
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const target = new URL(url).searchParams.get('instance_uuid');
    const endpoint = new URL(url).pathname.split('/').pop();
    calls.push(endpoint);
    const data = {
      status: 'shutdown',
      list: { list: [first, second].map(uuid => ({ uuid, charge_type: 'payg', req_gpu_amount: uuid === first ? 1 : 2 })) },
      snapshot: { instance_uuid: target, payg_price: target === first ? 8360 : 1970, root_password: 'hidden' },
    }[endpoint];
    return Response.json({ code: 'Success', data });
  });
  let revision, target;
  const panel = async (action, input = {}) => {
    const response = await route.fetch(new Request(`https://example.invalid${route.path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AutoDL-Manager': '1' },
      body: JSON.stringify({ action, revision, target, ...input }),
    }));
    const value = await response.json();
    assert.equal(value.ok, true);
    assert.doesNotMatch(JSON.stringify(value), /hidden|fake-token/);
    if (action !== 'overview') {
      revision = value.revision;
      target = value.uuid;
    }
    return value;
  };
  await panel('view');
  await panel('save', { uuid: first, token: 'fake-token' });
  const added = await panel('save', { uuid: second, add: true });
  assert.equal(added.snapshot.priceYuanPerHour, 1.97);
  assert.equal(added.snapshot.gpuCount, 2);
  const selection = await panel('select', { uuid: first });
  assert.equal(selection.instances.length, 2);
  const visible = await panel('status');
  const tool = tools.get('autodl_status');
  const ctx = { agent: { id: 'demo-session' } };
  assert.equal((await tool.execute({}, ctx)).error, 'NOT_ALLOWED');
  const before = calls.length;
  assert.equal((await tool.execute({ all: true }, ctx)).error, 'NOT_ALLOWED');
  assert.equal((await tool.execute({ all: true, uuid: first }, ctx)).error, 'BAD_REQUEST');
  assert.equal((await tool.execute({ all: 'yes' }, ctx)).error, 'BAD_REQUEST');
  assert.equal((await tools.get('autodl_start').execute({ all: true }, ctx)).error, 'BAD_REQUEST');
  assert.equal(calls.length, before);
  const overview = await panel('overview');
  assert.deepEqual(overview.statuses.map(item => item.status), ['stopped', 'stopped']);
  await panel('allowStatus', { session: ctx.agent.id });
  const batch = await tool.execute({ all: true }, ctx);
  assert.deepEqual(batch.statuses.map(row => row.uuid), [first]);
  assert.equal((await tool.execute({}, ctx)).readOnly, true);
  await panel('denyStatus', { session: ctx.agent.id });
  assert.equal((await tool.execute({}, ctx)).error, 'NOT_ALLOWED');
  assert.deepEqual(calls.slice(before), ['status', 'status', 'status', 'status']);
  await panel('allowStatus', { session: ctx.agent.id });
  await panel('save', { uuid: first, name: 'test' });
  assert.equal((await tool.execute({}, ctx)).readOnly, true);
  await panel('save', { uuid: first, token: 'fake-token-2' });
  assert.equal((await tool.execute({}, ctx)).error, 'NOT_ALLOWED');
  await panel('armMultiple', { session: 'other', rate: 8.36, budget: 5, until: Date.now() + 3600000 });
  await panel('share', { session: ctx.agent.id });
  await panel('select', { uuid: second });
  assert.equal((await tool.execute({ uuid: second }, ctx)).error, 'NOT_ALLOWED');
  const result = await tool.execute({}, ctx);
  assert.deepEqual(result.snapshot, visible.snapshot);
  assert.equal(result.snapshot.priceYuanPerHour, 8.36);
  assert.doesNotMatch(JSON.stringify(result), /hidden|fake-token|pro-bbbbbbbbbbbb/);
  assert.deepEqual([...new Set(calls)].sort(), ['list', 'snapshot', 'status']);
});

test('owner action → read-only grant preview → one paid request → validated rate and shutdown', async t => {
  const { route, tools } = host(t);
  await new Promise(resolve => setImmediate(resolve));
  const source = 'pro-111111111111', child = 'pro-222222222222';
  const secrets = 'hidden-account-token';
  let order, started, stopped = false, purchases = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers.Authorization, secrets);
    const id = new URL(url).searchParams.get('instance_uuid');
    const endpoint = new URL(url).pathname.split('/').pop();
    const reply = data => Response.json({ code: 'Success', data });
    if (endpoint === 'create') {
      purchases++; order = JSON.parse(options.body); started = new Date().toISOString();
      return reply(child);
    }
    if (endpoint === 'list') return reply({ list: !order ? [] : [{ uuid: child, name: order.instance_name,
      gpu_spec_uuid: order.gpu_spec_uuid, created_at: started, status: 'running', req_gpu_amount: 1,
      charge_type: 'payg', started_at: { Valid: true, Time: started } }] });
    if (endpoint === 'snapshot') return reply({ instance_uuid: id, payg_price: 8360, root_password: secrets,
      proxy_host: 'new.seetacloud.com', ssh_port: 30231, ssh_command: `untrusted ${secrets}` });
    if (endpoint === 'status') return reply(id === child && !stopped ? 'running' : 'shutdown');
    if (endpoint === 'power_off') {
      assert.deepEqual(JSON.parse(options.body), { instance_uuid: child });
      stopped = true; return reply(null);
    }
    assert.fail(`unexpected endpoint ${endpoint}`);
  });
  async function panel(action, state, input = {}) {
    const request = new Request(`https://example.invalid${route.path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AutoDL-Manager': '1' },
      body: JSON.stringify({ action, target: state?.uuid, revision: state?.revision, ...input }),
    });
    const result = await (await route.fetch(request)).json();
    assert.ok(result.ok, result.error); assert.ok(!JSON.stringify(result).includes(secrets));
    return result;
  }
  const saved = await panel('save', await panel('view'), { uuid: source, token: secrets });
  const grant = await panel('allowCreate', saved, { session: 'demo', budget: 10 });
  const call = (action, args) => tools.get(`autodl_${action}`).execute(args, { agent: { id: 'demo' } });
  const preview = await call('create', {});
  const [{ reference, grant_id }] = preview.orders;
  assert.ok(reference); assert.equal(reference, grant.provision.reference);
  assert.equal(purchases, 0);
  const result = await call('create', { grant_id, spec: 'pro6000-p' });
  assert.equal(result.run.rate, 8.36); assert.equal(result.run.budget, 9.8);
  assert.equal(result.uuid, child); assert.equal(result.ownRun, true);
  assert.equal(result.sshCommand, 'ssh -p 30231 root@new.seetacloud.com');
  assert.deepEqual(result.ssh, { host: 'new.seetacloud.com', user: 'root', port: 30231 });
  assert.ok(!JSON.stringify(result).includes(secrets));
  assert.equal((await call('create', { grant_id, spec: 'h800' })).error, 'NOT_ALLOWED');
  assert.equal(purchases, 1); assert.equal((await panel('view')).uuid, source);
  assert.equal((await call('stop', { uuid: child })).requested, 'stop');
  assert.equal(stopped, true);
});
