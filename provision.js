import { randomBytes, randomUUID } from 'node:crypto';
import { GPU_SPECS, validUuid } from './api.js';
import { Refusal, requireThat } from './registry.js';

const MINUTE = 60_000;
const STOP_MARGIN = 2 * MINUTE;
const DISK_CENTS = 20; // One day of runtime can span two calendar days.
const MAX_AGE = 24 * 60 * MINUTE;

// A creation grant belongs to the credential source, not to its power grant.
// The random handle prevents a delayed call from consuming a replacement grant.
export function visibleOrder(state, time) {
  const order = state.provision;
  if (!order || (order.phase === 'armed' && time >= order.until)) return null;
  const { id, ...info } = order;
  if (order.phase === 'armed') info.reference = id.slice(0, 8);
  if (order.phase === 'created') {
    const child = state.others.find(p => p.uuid === order.uuid);
    info.active = !!child?.run;
    info.detached = !child || (!child.run && child.last?.reason === 'differentBoot');
  }
  return info;
}

export function editOrder(state, action, input, time) {
  const current = visibleOrder(state, time);
  requireThat(!state.created, 'CREATE_BUSY');
  if (action === 'denyCreate') {
    requireThat(current?.phase === 'armed', 'STALE');
    return null;
  }
  if (action === 'ackCreate') {
    requireThat(current?.phase === 'pending' && current.tag === input.tag, 'STALE');
    requireThat(time >= current.start + 10 * MINUTE, 'CREATE_BUSY');
    return null;
  }
  requireThat(!current || (current.phase === 'created' && !current.active), 'CREATE_BUSY');
  const { budget, session } = input;
  requireThat(Number.isFinite(budget) && budget >= 1 && budget <= 10000 &&
    Math.round(budget * 100) / 100 === budget, 'CREATE_BUDGET');
  return { phase: 'armed', session, id: randomUUID(), budget, until: time + MAX_AGE };
}

export function creationRequests(list, session, time) {
  requireThat(!!session, 'NOT_ALLOWED');
  const orders = list.flatMap(source => {
    const p = source.provision;
    if (!p || p.session !== session || (p.phase === 'armed' && p.until <= time)) return [];
    const order = { phase: p.phase, budget: p.budget, until: p.until };
    if (p.phase === 'armed') { order.grant_id = p.id; order.reference = p.id.slice(0, 8); }
    if (p.phase === 'pending') order.checkConsoleFor = p.tag;
    if (p.phase === 'created') order.uuid = p.uuid;
    return [order];
  });
  requireThat(orders.length, 'NOT_ALLOWED');
  return { ok: true, orders, diskReserveYuan: DISK_CENTS / 100, stopMarginSeconds: STOP_MARGIN / 1000 };
}

async function attach(store, state, uuid, recovered = false) {
  const { session, spec, tag, start, budget, until } = state.provision;
  requireThat(validUuid(uuid) && uuid !== state.uuid, 'UNCERTAIN');
  // The new machine is always recoverable in shutdown-only mode first.
  // Only an acknowledged creation with a verified price may be promoted.
  const run = { owner: session, start, rate: null, checkingPrice: true, deadline: start,
    creation: { tag, spec, start },
    budget: (Math.round(budget * 100) - DISK_CENTS) / 100, reason: 'unconfirmed',
    seen: false, bootId: null, lastStop: null, stopAttempts: 0, used: [session],
    participants: [{ owner: session, start, jobId: null, bindBy: start }] };
  const receipt = { phase: 'created', session, spec, budget, until, uuid };
  await store.attach(state, receipt, { uuid, token: state.token, name: tag, created: true, run }, recovered);
  return uuid;
}

export async function orderInstance(store, state, actor, input, client, now, checkActive) {
  const grant = state.provision, start = now();
  requireThat(!state.created && grant?.phase === 'armed' && grant.id === input.grant_id &&
    grant.session === actor.session && !!actor.session, 'NOT_ALLOWED');
  requireThat(GPU_SPECS.includes(input.spec), 'BAD_REQUEST');
  requireThat(grant.until - start >= STOP_MARGIN + MINUTE, 'WINDOW');
  const spec = input.spec, tag = 'dsh-' + randomBytes(10).toString('hex');
  const pending = { ...grant, phase: 'pending', spec, tag, start };
  state = await store.commit(state, { provision: pending });
  let uuid;
  try {
    checkActive(actor.signal);
    requireThat(grant.until - now() >= STOP_MARGIN + MINUTE, 'WINDOW');
    uuid = await client.create({ spec, tag });
  } catch (err) {
    if (err instanceof Refusal || ['API_REJECTED', 'INVALID_CONFIG'].includes(err?.code)) {
      await store.commit(state, { provision: null });
      throw err;
    }
    throw new Refusal('UNCERTAIN');
  }
  // Never discard an acknowledged UUID because the original caller left.
  try { return await attach(store, state, uuid); }
  catch { throw new Refusal('UNCERTAIN'); }
}

export async function recoverOrder(store, state, client) {
  const { tag, start, spec } = state.provision;
  const uuid = await client.findCreated({ tag, start, spec });
  requireThat(uuid, 'UNCERTAIN');
  return attach(store, state, uuid, true);
}

export function pricedRun(run, snapshot, until, now) {
  const { priceYuanPerHour: rate, gpuCount, status, bootId } = snapshot;
  requireThat(Number.isFinite(rate) && rate >= 0.01 && rate <= 10000 &&
    gpuCount === 1 && snapshot.matchesOrder && ['running', 'starting'].includes(status) &&
    (status !== 'running' || bootId), 'PRICE_UNVERIFIED');
  const availableMs = Math.floor(run.budget / rate * 3_600_000);
  const deadline = Math.min(until, run.start + availableMs) - STOP_MARGIN;
  requireThat(deadline - now >= MINUTE, 'CREATE_BUDGET');
  const bindBy = Math.min(deadline, run.start + 10 * MINUTE);
  requireThat(now < bindBy, 'WINDOW');
  return { ...run, checkingPrice: false, reason: null, rate, deadline,
    seen: true, bootId: status === 'running' ? bootId ?? null : null,
    participants: [{ ...run.participants[0], bindBy }] };
}
