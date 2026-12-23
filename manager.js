import { api, validUuid } from './api.js';
import { registry, focus, Refusal, requireThat } from './registry.js';
import { creationRequests, editOrder, visibleOrder, orderInstance, recoverOrder, pricedRun } from './provision.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SETUP_TIME = 10 * MINUTE;
const ID = /^[a-zA-Z0-9_.:-]{1,160}$/;
const apiErrors = ['API_REJECTED', 'INVALID_CONFIG', 'REQUEST_FAILED'];
function failure(err) {
  const error = err instanceof Refusal ? err.message : apiErrors.includes(err?.code) ? err.code : 'UNAVAILABLE';
  return { ok: false, error };
}
function policy({ rate, budget, until }, now) {
  requireThat(Number.isFinite(rate) && rate >= 0.01 && rate <= 10000 &&
    Number.isFinite(budget) && budget >= 0.01 && budget <= 10000, 'LIMITS');
  requireThat(Number.isSafeInteger(until) && until <= now + 24 * HOUR, 'WINDOW');
  // Reserve a minute for polling, API latency and shutdown. Not a provider cap.
  const deadline = Math.min(until, now + Math.floor(budget / rate * HOUR)) - MINUTE;
  requireThat(deadline >= now + MINUTE, 'WINDOW');
  return { rate, budget, until, deadline };
}
function elapsed(run, now) {
  return Math.max(0, Math.ceil(((run.end ?? now) - run.start) / 1000));
}
// Count from reservation until provider-confirmed stop, including setup and
// shutdown latency. Round each run up separately; never accrue while off.
function costCents(run, now) {
  return Math.max(1, Math.ceil(elapsed(run, now) * run.rate / 36));
}
function totals(window, run, now) {
  const spent = window.spentCents + (run ? costCents(run, now) : 0);
  return {
    starts: window.starts, totalYuan: window.budget, spentYuan: spent / 100,
    remainingYuan: Math.max(0, Math.round(window.budget * 100) - spent) / 100,
  };
}
function available(window, now) {
  if (window.mode !== 'multiple') return window;
  const { remainingYuan } = totals(window, null, now);
  return { ...window, budget: remainingYuan };
}
function enoughForStart(limits, now) {
  return limits.until - now >= 2 * MINUTE && limits.budget >= 0.01 &&
    Math.floor(limits.budget / limits.rate * HOUR) >= 2 * MINUTE;
}
// A grant is permission to enter; a participant is a shutdown obligation.
// Revoking permission must not silently drop an already attached job.
function sessions(grant) { return grant?.sessions ?? (grant?.owner ? [grant.owner] : []); }
function readers(state, time) { return (state.readers ?? []).filter(r => r.until > time); }
function canQuery(state, session, time) {
  return allowed(state, session, 'start', time) || (!!session && readers(state, time).some(r => r.session === session));
}
function grantOf({ run, grant }) {
  if (!run) return grant;
  return run.resumeAllowed ? run.window : run.once;
}
function participants(run) {
  if (!run?.owner) return [];
  // Recover an existing v1.2 reservation without changing its setup window.
  return run.participants ?? [{ owner: run.owner, start: run.start, jobId: run.jobId, bindBy: run.bindBy }];
}
function participant(run, session) { return participants(run).find(p => p.owner === session); }
function hasUsed(run, session) { return !!session && !!run && (run.used ?? [run.owner]).includes(session); }
function setupDeadline(run, session, time) {
  return run.pending?.find(p => p.owner === session)?.bindBy ?? Math.min(run.deadline, time + SETUP_TIME);
}
function canJoin(run, session, time) {
  return !!run?.owner && !run.reason && time < setupDeadline(run, session, time) && !participant(run, session) &&
    (!run.once || !hasUsed(run, session));
}
function differentBoot(run, bootId) {
  if (run.bootId) return run.bootId !== bootId;
  const started = Date.parse(bootId);
  return !Number.isFinite(started) || started < run.start - MINUTE || started > run.start + SETUP_TIME;
}
function withSessions(grant, ids) { return { ...grant, owner: ids[0] ?? null, sessions: ids }; }
function updateMembers(run, ids) {
  if (run.window) return { ...run, window: withSessions(run.window, ids), resumeAllowed: run.resumeAllowed && !!ids.length };
  return { ...run, once: ids.length ? withSessions(run.once, ids) : null };
}
function usage(run, now, actor) {
  if (!run) return null;
  const people = participants(run);
  const own = actor.ui ? people[0] : participant(run, actor.session);
  const bindBy = p => !run.end && !p?.jobId && !run.reason ? p?.bindBy ?? null : null;
  return {
    start: run.start, deadline: run.deadline, end: run.end ?? null, seconds: elapsed(run, now),
    estimatedYuan: run.checkingPrice ? null : costCents(run, now) / 100,
    ...(run.checkingPrice ? { checkingPrice: true } : {}),
    rate: run.rate, budget: run.budget, reason: run.reason ?? null,
    jobId: own?.jobId ?? null, source: run.owner ? 'agent' : 'manual',
    bindBy: bindBy(own), participantCount: people.length,
    ...(actor.ui ? { participants: people.map(p => ({ session: p.owner, jobId: p.jobId ?? null, bindBy: bindBy(p) })) } : {}),
    cumulative: run.window ? totals(run.window, run, now) : null,
  };
}
// Construct the command from the validated endpoint, never a provider's
// free-form command or credentials. Do not persist a transient SSH address.
function connectionInfo(snapshot) {
  const ssh = snapshot.status === 'running' && snapshot.bootId ? snapshot.ssh ?? null : null;
  return ssh ? { ssh, sshCommand: `ssh -p ${ssh.port} ${ssh.user}@${ssh.host}` } :
    { ssh: null, sshCommand: null, next: 'Check autodl_status for this UUID, then autodl_ssh before run.bindBy. Do not create or start again.' };
}
function watchedJob(jobs, run, id) {
  try {
    const job = jobs.get(id, run.owner);
    if (job.owner === run.owner && job.startedAt >= run.start) return job.status;
  } catch { /* The job may already have been disposed. */ }
  return null;
}

function instanceManager(uuid, { store, jobs, connect, now, isDisposed, warningFor, worker }) {
  let busy = false, warning = null, nextCheck = 0, tickPending = false, nextLookup = 0;
  const { commit } = store;
  function view(state, actor, extra = {}) {
    const time = now(), run = state.run;
    const grant = grantOf(state), ids = sessions(grant);
    const visible = grant?.until > time && (actor.ui || ids.includes(actor.session));
    const join = visible && !actor.ui && canJoin(run, actor.session, time);
    return {
      ok: true, uuid: state.uuid, configured: !!state.token, supportsMultiple: true, supportsSharing: true,
      ...(actor.ui ? { revision: state.revision, defaults: state.defaults ?? null, readers: readers(state, time),
        created: !!state.created, provision: visibleOrder(state, time),
        instances: state.uuid ? [state, ...state.others].map(item => ({ uuid: item.uuid, name: item.name, gpu: item.gpu,
          ...(item.provision?.phase === 'pending' ? { creationPending: true } : {}),
          running: !!item.run, authorized: grantOf(item)?.until > time, warning: item.run ? warningFor(item.uuid) : null })) : [] } : {}),
      authorization: visible ? {
        mode: grant.mode ?? 'once', until: grant.until, rate: grant.rate, budget: grant.budget,
        canStart: join || (!run && enoughForStart(available(grant, time), time)), canJoin: join,
        ...(grant.mode === 'multiple' ? totals(grant, run, time) : {}),
        ...(actor.ui ? { session: ids[0], sessions: ids, canShare: !run || (!run.reason && time < run.deadline) } : {}),
      } : null,
      ownRun: !!participant(run, actor.session),
      run: usage(run, time, actor), last: actor.ui || hasUsed(state.last, actor.session) ? usage(state.last, time, actor) : null,
      warning: run ? warningFor(state.uuid) : null,
      ...extra,
    };
  }
  async function finish(state, reason) {
    const end = now();
    const last = { ...state.run, reason, end };
    // Re-arm only when we actually requested shutdown of our own boot and
    // observed it off. An external stop, changed boot or user stop ends access.
    let grant = null;
    if (last.resumeAllowed && last.window && last.stopAccepted && ['requested', 'job', 'unbound'].includes(reason)) {
      const next = { ...last.window, spentCents: last.window.spentCents + costCents(last, end) };
      if (enoughForStart(available(next, end), end)) grant = next;
    }
    const updated = await commit(state, { last, run: null, grant });
    warning = null;
    return updated;
  }
  function checkActive(signal) { requireThat(!isDisposed() && !signal?.aborted, 'CANCELLED'); }

  // Do not adopt a later boot when the first observation lacked metadata.
  // Keep an ambiguous machine visible and locked until it can be identified
  // or the user has stopped it in the provider console.
  async function checkFirstBoot(state, snapshot) {
    const { run } = state;
    if (!run?.creation || run.bootId || snapshot.status !== 'running') return;
    const seenBy = run.firstRunning ?? now();
    if (snapshot.matchesOrder && snapshot.bootId && !differentBoot(run, snapshot.bootId) &&
        Date.parse(snapshot.bootId) <= seenBy + 5000) return;
    if (!run.firstRunning) await commit(state, { run: { ...run, firstRunning: seenBy, seen: true } });
    warning = run.reason ? 'STOP_FAILED' : 'CHECK_FAILED';
    throw new Refusal('BOOT_NOT_VERIFIED');
  }

  // A running flag alone cannot identify the boot. Pin a valid first
  // observation before admitting another session or revealing its endpoint.
  async function verifyBoot(state, snapshot) {
    const { bootId, status } = snapshot;
    await checkFirstBoot(state, snapshot);
    if (!state.run || status !== 'running' || !bootId) return state;
    if (differentBoot(state.run, bootId)) return finish(state, 'differentBoot');
    if (state.run.bootId) return state;
    return commit(state, { run: { ...state.run, seen: true, bootId } });
  }

  async function start(state, actor, input, client) {
    if (state.run && !actor.ui) {
      const grant = grantOf(state);
      requireThat(grant?.until > now() && sessions(grant).includes(actor.session) && canJoin(state.run, actor.session, now()), 'ACTIVE');
      const snapshot = await client.snapshot();
      checkActive(actor.signal);
      state = await verifyBoot(state, snapshot);
      const run = state.run, time = now();
      requireThat(run && snapshot.status === 'running' && snapshot.bootId, 'BOOT_NOT_VERIFIED');
      checkActive(actor.signal);
      requireThat(canJoin(run, actor.session, time), 'WINDOW');
      const entry = { owner: actor.session, start: time, jobId: null, bindBy: setupDeadline(run, actor.session, time) };
      const used = [...new Set([...(run.used ?? [run.owner]), actor.session])];
      const pending = run.pending?.filter(p => p.owner !== actor.session) ?? [];
      state = await commit(state, { run: { ...run, used, pending, participants: [...participants(run), entry] } });
      return view(state, actor, { requested: 'join' });
    }
    requireThat(!state.run, 'ACTIVE');
    if (actor.ui) requireThat(!(state.grant?.until > now()), 'ACTIVE');
    else requireThat(sessions(state.grant).includes(actor.session) && !!actor.session, 'NOT_ALLOWED');
    const multiple = !actor.ui && state.grant.mode === 'multiple';
    const limits = actor.ui ? input : available(state.grant, now());
    policy(limits, now());
    requireThat(await client.status() === 'stopped', 'NOT_STOPPED');
    const time = now();
    const { rate, budget, deadline } = policy(limits, time);
    const run = { start: time, deadline, rate, budget, owner: actor.ui ? null : actor.session,
      seen: false, bootId: null, reason: null, lastStop: null, stopAttempts: 0 };
    if (!actor.ui) {
      // A crash between reservation and acknowledgement must fail closed.
      run.reason = 'unconfirmed';
      run.used = [actor.session];
      run.participants = [{ owner: actor.session, start: time, jobId: null,
        bindBy: multiple ? Math.min(deadline, time + SETUP_TIME) : null }];
    }
    if (multiple) {
      run.window = { ...state.grant, starts: state.grant.starts + 1 };
    }
    checkActive(actor.signal);
    // A restart or an ambiguous POST must not allow a second paid start.
    state = await commit(state, { run, grant: null, defaults: { rate, budget: run.window?.budget ?? budget } });
    warning = null;
    nextCheck = 0;
    try {
      checkActive(actor.signal);
      requireThat(now() < deadline, 'WINDOW');
      await client.powerOn();
    } catch (err) {
      if (err instanceof Refusal || ['API_REJECTED', 'INVALID_CONFIG'].includes(err?.code)) {
        await commit(state, { run: null });
        throw err;
      }
      warning = 'UNCERTAIN';
      throw new Refusal('UNCERTAIN');
    }
    if (!actor.ui) {
      try {
        checkActive(actor.signal);
        state = await commit(state, { run: { ...run, resumeAllowed: multiple, reason: null,
          once: multiple ? null : limits } });
      } catch {
        // The persisted unconfirmed run will be shut down, never re-armed.
        warning = 'UNCERTAIN';
        throw new Refusal('UNCERTAIN');
      }
    }
    return view(state, actor, { requested: 'start' });
  }

  // Reconcile with the provider before sending a stop. Success means the
  // request was accepted, not that billing has ended. Confirm on a later poll.
  async function reconcile(state, client, reason = null, signal, manualRetry = false) {
    let run = state.run;
    const stop = run.reason || reason;
    let status, bootId = null, matchesOrder = false;
    if (stop || !run.seen || !run.bootId) {
      try { ({ status, bootId, matchesOrder } = await client.snapshot(run.creation)); }
      catch { status = await client.status(); }
    } else status = await client.status();
    const time = now();
    if (status === 'stopped' && (run.seen || time - run.start >= 3 * MINUTE)) {
      return finish(state, stop || 'external');
    }
    await checkFirstBoot(state, { status, bootId, matchesOrder });
    if (status === 'running' && bootId && differentBoot(run, bootId)) {
      return finish(state, 'differentBoot');
    }
    // Do not downgrade a known boot identity to a bare running flag when the
    // metadata endpoint is temporarily absent. A later boot might be unrelated.
    if (stop && status === 'running' && !bootId &&
        (run.bootId || stop === 'unconfirmed' || (run.stopAttempts >= 3 && !manualRetry))) {
      warning = 'STOP_FAILED';
      throw new Refusal('STOP_FAILED');
    }
    if (status === 'running' || status === 'starting') {
      run = { ...run, seen: true, bootId: run.bootId || bootId };
      if (warning === 'UNCERTAIN') warning = null;
    }
    if (stop) run = { ...run, reason: stop };
    // Retry at one minute initially, then back off to five minutes. Beyond
    // three attempts we require boot metadata or explicit user intervention.
    const delay = run.stopAttempts < 3 ? MINUTE : Math.min(5, run.stopAttempts) * MINUTE;
    const send = stop && status === 'running' && (manualRetry || !run.lastStop || time - run.lastStop >= delay);
    if (send) run = { ...run, lastStop: time, stopAttempts: run.stopAttempts + 1 };
    checkActive(signal);
    if (send || run.seen !== state.run.seen || run.bootId !== state.run.bootId ||
        run.reason !== state.run.reason) {
      state = await commit(state, { run });
    }
    if (send) {
      try {
        await client.powerOff();
        // Persist acceptance separately from the retry timestamp. A rejected
        // request followed by a shutdown elsewhere must not re-arm a grant.
        if (run.resumeAllowed && !run.stopAccepted) {
          state = await commit(state, { run: { ...run, stopAccepted: true } });
        }
        warning = null;
      } catch { warning = 'STOP_FAILED'; throw new Refusal('STOP_FAILED'); }
    } else if (stop && status === 'unknown') warning = 'STOP_FAILED';
    return state;
  }

  // Remove only completed leases. Persist the last release together with a
  // stop intent so a crash cannot leave an empty, billable run unattended.
  async function release(state, leaving, reason) {
    let run = state.run;
    const expired = leaving.filter(p => !p.jobId && p.bindBy && now() >= p.bindBy);
    if (expired.length && grantOf(state)) {
      const ids = sessions(grantOf(state)).filter(id => !expired.some(p => p.owner === id));
      run = updateMembers(run, ids);
    }
    const remaining = participants(run).filter(p => !leaving.some(other => other.owner === p.owner));
    if (now() >= run.deadline) run = { ...run, reason: 'limit', resumeAllowed: false, once: null };
    else if (remaining.length) {
      // Leaving before binding cannot buy a fresh setup window on re-entry.
      const pending = [...(run.pending ?? []), ...leaving.filter(p => !p.jobId && p.bindBy)];
      run = { ...run, participants: remaining, pending };
    }
    else run = { ...run, reason: expired.length ? 'unbound' : reason, once: null };
    return commit(state, { run });
  }

  async function monitor(state) {
    let run = state.run;
    if (!run) return;
    if (!run.reason && now() < run.deadline) {
      const leaving = participants(run).filter(p => {
        if (!p.jobId) return p.bindBy && now() >= p.bindBy;
        return !['running', 'stopping'].includes(watchedJob(jobs, p, p.jobId));
      });
      if (leaving.length) {
        state = await release(state, leaving, 'job');
        run = state.run;
      }
    }
    const reason = run.reason || (now() >= run.deadline ? 'limit' : null);
    if (!reason && now() < nextCheck) return;
    try {
      const client = connect(state.token, state.uuid);
      if (reason && !run.reason) {
        state = await commit(state, { run: { ...run, reason, resumeAllowed: false, once: null } });
      }
      await reconcile(state, client, reason);
      if (warning === 'CHECK_FAILED') warning = null;
      nextCheck = now() + (run.seen ? 45_000 : 10_000);
    } catch (err) {
      warning = reason ? 'STOP_FAILED' : 'CHECK_FAILED';
      throw err;
    }
  }

  // The reservation already includes a durable stop intent. Never clear it
  // until a fresh single-card rate gives us a usable deadline.
  async function commission(state, actor, input) {
    const run = state.run;
    requireThat(state.created && run?.checkingPrice && run.reason === 'unconfirmed' &&
      run.owner === actor.session && !run.stopAttempts, 'UNCERTAIN');
    try {
      checkActive(actor.signal);
      const snapshot = await connect(state.token, state.uuid).snapshot(run.creation);
      checkActive(actor.signal);
      await checkFirstBoot(state, snapshot);
      requireThat(snapshot.uuid === state.uuid && (!snapshot.bootId || !differentBoot(run, snapshot.bootId)), 'BOOT_NOT_VERIFIED');
      const priced = pricedRun(run, snapshot, input.until, now());
      state = await commit(state, { run: priced, gpu: snapshot.gpu ?? null, defaults: { rate: priced.rate, budget: priced.budget } });
      checkActive(actor.signal);
      requireThat(now() < priced.participants[0].bindBy, 'WINDOW');
      return view(state, actor, { requested: 'create', status: snapshot.status, diskReserveYuan: 0.20,
        ...connectionInfo(snapshot) });
    } catch (err) {
      const error = err instanceof Refusal ? err.message : 'PRICE_UNVERIFIED';
      try {
        let latest = focus(await store.read(), uuid);
        if (latest.run?.creation?.tag === run.creation.tag && !latest.run.reason) {
          latest = await commit(latest, { run: { ...latest.run, reason: 'requested' } });
        }
        await monitor(latest);
      } catch { /* initial stop intent or short unbound deadline persists */ }
      return { ok: false, uuid, error, checkShutdown: true, warning };
    }
  }

  async function tickInstance(state) {
    try { await monitor(state); }
    finally {
      // Recovery never resubmits a create or promotes a lost response into
      // usable access. Only a unique matching resource may be shut down.
      const pending = state.provision;
      if (pending?.phase === 'pending' && now() >= Math.max(nextLookup, pending.start + 30_000)) {
        nextLookup = now() + (now() - pending.start < 10 * MINUTE ? 30_000 : 5 * MINUTE);
        const latest = focus(await store.read(), uuid);
        if (latest.provision?.tag === pending.tag) {
          const found = await recoverOrder(store, latest, connect(latest.token, uuid));
          await worker(found).execute('tick', {}, {});
        }
      }
    }
  }

  async function perform(action, input, actor) {
    const list = await store.read();
    if (action === 'tick' && !list.some(item => item.uuid === uuid)) return;
    let state = focus(list, uuid);
    if (action === 'tick') return tickInstance(state);
    if (action === 'commission') return commission(state, actor, input);
    if (action === 'view') return view(state, actor);
    checkActive(actor.signal);
    if (!actor.ui && action === 'create') {
      nextLookup = 0;
      const created = await orderInstance(store, state, actor, input, connect(state.token, uuid), now, checkActive);
      return { ok: true, uuid: created, until: state.provision.until };
    }
    if (actor.ui) requireThat(input.revision === state.revision, 'STALE');
    else requireThat(allowed(state, actor.session, action, now()), 'NOT_ALLOWED');
    if (actor.ui && ['save', 'select', 'clear'].includes(action)) {
      const locked = !!state.run || state.grant?.until > now() ||
        ['pending', 'armed'].includes(visibleOrder(state, now())?.phase);
      if (action === 'clear') {
        requireThat(!locked, 'ACTIVE');
        return view(await store.remove(state), actor);
      }
      const uuid = typeof input.uuid === 'string' ? input.uuid.trim() : '';
      requireThat(validUuid(uuid), 'UUID');
      if (action === 'select') return view(await store.select(state, uuid), actor);
      requireThat(!state.others.some(item => item.uuid === uuid) && !(input.add && state.uuid === uuid), 'DUPLICATE');
      const same = state.uuid === uuid;
      requireThat(!same || !locked, 'ACTIVE');
      const name = typeof input.name === 'string' ? input.name.trim() : same ? state.name : '';
      requireThat(name.length <= 60 && !/[\p{Cc}\p{Cf}]/u.test(name), 'NAME');
      const token = typeof input.token === 'string' && input.token.trim() ? input.token.trim() : state.token;
      requireThat(!!token && token !== uuid, 'INVALID_CONFIG');
      const snapshot = await connect(token, uuid).snapshot();
      checkActive(actor.signal);
      const profile = { token, uuid, name, gpu: snapshot.gpu ?? null };
      if (same && token !== state.token) { profile.readers = []; profile.provision = null; }
      state = same ? await commit(state, profile) : await store.add(state, profile);
      return view(state, actor, { snapshot });
    }
    requireThat(!!state.token && validUuid(state.uuid), 'NOT_CONFIGURED');
    if (actor.ui && ['allowCreate', 'denyCreate', 'ackCreate'].includes(action)) {
      if (action === 'allowCreate') requireThat(typeof input.session === 'string' && ID.test(input.session), 'SESSION');
      if (action === 'allowCreate' && visibleOrder(state, now())?.detached) {
        const child = state.others.find(item => item.uuid === state.provision.uuid);
        if (child) requireThat(await connect(child.token, child.uuid).status() === 'stopped', 'NOT_STOPPED');
        checkActive(actor.signal);
      }
      const provision = editOrder(state, action, input, now());
      return view(await commit(state, { provision }), actor);
    }
    if (actor.ui && (action === 'allowStatus' || action === 'denyStatus')) {
      const session = input.session, time = now();
      requireThat(typeof session === 'string' && ID.test(session), 'SESSION');
      const current = readers(state, time), add = action === 'allowStatus';
      requireThat(current.some(r => r.session === session) !== add, 'STALE');
      const next = add ? [...current, { session, until: time + 24 * HOUR }] : current.filter(r => r.session !== session);
      return view(await commit(state, { readers: next }), actor);
    }
    if (action === 'usage') return view(state, actor);
    if (actor.ui && (action === 'share' || action === 'revoke')) {
      const grant = grantOf(state), ids = sessions(grant), id = input.session;
      requireThat(grant, 'STALE');
      let next;
      if (action === 'share') {
        requireThat(typeof id === 'string' && ID.test(id), 'SESSION');
        requireThat(!ids.includes(id) && grant.until > now() &&
          (!state.run || (!state.run.reason && now() < state.run.deadline)), 'STALE');
        next = [...ids, id];
      } else {
        requireThat(id === undefined || ids.includes(id), 'STALE');
        next = id === undefined ? [] : ids.filter(item => item !== id);
      }
      const patch = state.run ? { run: updateMembers(state.run, next) } : { grant: next.length ? withSessions(grant, next) : null };
      return view(await commit(state, patch), actor);
    }
    const client = connect(state.token, state.uuid);
    if (action === 'status' || action === 'ssh') {
      if (!actor.ui && !allowed(state, actor.session, 'start', now())) {
        // A settled session can verify its own outcome, not poll the cloud
        // using credentials that may now belong to a different user.
        return view(state, actor, { settled: true });
      }
      const snapshot = await client.snapshot(state.run?.creation);
      state = await verifyBoot(state, snapshot);
      if (!actor.ui) {
        const p = participant(state.run, actor.session);
        if (!p || state.run.reason || !snapshot.bootId || snapshot.status !== 'running' ||
            now() >= state.run.deadline || (!p.jobId && p.bindBy && now() >= p.bindBy)) {
          if (action === 'ssh') throw new Refusal('BOOT_NOT_VERIFIED');
          return view(state, actor, { snapshot: { ...snapshot, ssh: null } });
        }
      }
      if (action === 'ssh') return { ok: true, uuid: state.uuid, status: snapshot.status, ...connectionInfo(snapshot) };
      return view(state, actor, { snapshot });
    }
    if (actor.ui && (action === 'arm' || action === 'armMultiple')) {
      requireThat(!state.run && !(state.grant?.until > now()), 'ACTIVE');
      requireThat(typeof input.session === 'string' && ID.test(input.session), 'SESSION');
      const { rate, budget, until } = policy(input, now());
      const grant = { owner: input.session, rate, budget, until };
      if (action === 'armMultiple') {
        requireThat(Math.round(budget * 100) / 100 === budget, 'CENTS');
        Object.assign(grant, { mode: 'multiple', starts: 0, spentCents: 0 });
      }
      requireThat(await client.status() === 'stopped', 'NOT_STOPPED');
      checkActive(actor.signal);
      policy(grant, now());
      state = await commit(state, { grant, defaults: { rate, budget } });
      return view(state, actor);
    }
    if (action === 'start') return start(state, actor, input, client);
    if (action === 'stop' && actor.ui && !state.run) {
      // Only a direct user confirmation may stop a machine started elsewhere.
      const snapshot = await client.snapshot();
      requireThat(snapshot.status === 'running' && input.bootId === snapshot.bootId, 'STALE');
      checkActive(actor.signal);
      state = await commit(state, { grant: null });
      await client.powerOff();
      return view(state, actor, { requested: 'stop' });
    }
    const own = participant(state.run, actor.session);
    requireThat(state.run && (actor.ui || own), 'NOT_ALLOWED');
    if (action === 'watch') {
      const jobId = input.job_id;
      if (state.run.creation && !state.run.bootId && !state.run.reason) {
        const snapshot = await client.snapshot(state.run.creation);
        state = await verifyBoot(state, snapshot);
        requireThat(state.run?.bootId && snapshot.status === 'running', 'BOOT_NOT_VERIFIED');
        checkActive(actor.signal);
      }
      requireThat(own && now() < (own.bindBy ?? state.run.deadline), 'WINDOW');
      requireThat(!actor.ui && !state.run.reason && !own.jobId && typeof jobId === 'string' && ID.test(jobId) &&
        !!watchedJob(jobs, own, jobId), 'JOB');
      const members = participants(state.run).map(p => p.owner === actor.session ? { ...p, jobId } : p);
      state = await commit(state, { run: { ...state.run, participants: members } });
      return view(state, actor);
    }
    requireThat(action === 'stop', 'NOT_ALLOWED');
    const manualRetry = !!(actor.ui && state.run.reason && warning === 'STOP_FAILED');
    if (actor.ui) {
      state = await commit(state, { run: { ...state.run, reason: state.run.reason || 'requested', resumeAllowed: false, once: null } });
    } else if (!state.run.reason) {
      state = await release(state, [own], 'requested');
      if (!state.run.reason) return view(state, actor, { requested: 'leave' });
    }
    state = await reconcile(state, client, 'requested', actor.signal, manualRetry);
    return view(state, actor, { requested: 'stop' });
  }

  async function execute(action, input, actor) {
    if (isDisposed() || busy) {
      // Repeated status requests must not starve the deadline check.
      if (!isDisposed() && busy && action === 'tick') tickPending = true;
      return { ok: false, error: 'BUSY' };
    }
    busy = true;
    try { return await perform(action, input, actor); }
    catch (err) { return failure(err); }
    finally {
      busy = false;
      if (tickPending && !isDisposed()) {
        tickPending = false;
        if (action !== 'tick') void execute('tick', {}, {});
      }
    }
  }
  return { execute, warning: () => warning };
}

function allowed(state, session, action, time) {
  if (!session) return false;
  const grant = grantOf(state);
  if (participant(state.run, session)) return true;
  if (grant?.until > time && sessions(grant).includes(session)) return true;
  // Let a former user verify shutdown, never read a later run or SSH.
  return !state.run && hasUsed(state.last, session) && ['status', 'usage'].includes(action);
}

export function createManager({ credentials, jobs, connect = api, now = Date.now }) {
  const store = registry(credentials), workers = new Map();
  let disposed = false;
  const isDisposed = () => disposed;
  const warningFor = id => workers.get(id)?.warning() ?? null;
  function worker(uuid) {
    if (!workers.has(uuid)) workers.set(uuid, instanceManager(uuid, { store, jobs, connect, now, isDisposed, warningFor, worker }));
    return workers.get(uuid);
  }
  // Independent of the power-operation lock. Only the status GET is used;
  // never reconcile, mutate the selection, or fetch SSH for an overview.
  async function overview(list, actor) {
    const visible = item => actor.ui || canQuery(item, actor.session, now());
    const targets = list.filter(item => item.uuid && visible(item));
    requireThat(targets.length, 'NOT_ALLOWED');
    const results = [], deadline = now() + 30_000;
    let cursor = 0;
    async function query() {
      while (cursor < targets.length && !disposed && !actor.signal?.aborted) {
        const index = cursor++, { uuid, token } = targets[index];
        try {
          requireThat(now() < deadline, 'REQUEST_FAILED');
          const status = await connect(token, uuid).status();
          results[index] = { uuid, status, checkedAt: now() };
        } catch (err) {
          results[index] = { uuid, error: failure(err).error, checkedAt: now() };
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, targets.length) }, query));
    requireThat(!disposed && !actor.signal?.aborted, 'CANCELLED');
    // A reader may be revoked while a slow request is in flight.
    const latest = new Map((await store.read()).map(item => [item.uuid, item]));
    const statuses = results.filter(({ uuid }, index) => {
      const current = latest.get(uuid);
      return current && current.token === targets[index].token && visible(current);
    });
    requireThat(statuses.length, actor.ui ? 'STALE' : 'NOT_ALLOWED');
    return { ok: true, statuses };
  }
  async function dispatch(action, input, actor) {
    try {
      const list = await store.read();
      if (action === 'tick') {
        const results = await Promise.all(list.filter(item => item.run || item.provision?.phase === 'pending')
          .map(item => worker(item.uuid).execute('tick', {}, {})));
        return results.find(result => result?.error);
      }
      if (!actor.ui && action === 'create') {
        requireThat(list[0].uuid, 'NOT_CONFIGURED');
        requireThat(Object.keys(input).every(k => k === 'spec' || k === 'grant_id'), 'BAD_REQUEST');
        if (!Object.keys(input).length) return creationRequests(list, actor.session, now());
        requireThat(typeof input.spec === 'string' && typeof input.grant_id === 'string', 'BAD_REQUEST');
        const source = list.find(p => p.provision?.id === input.grant_id && p.provision.session === actor.session);
        requireThat(source && source.provision.phase === 'armed' && source.provision.until > now(), 'NOT_ALLOWED');
        const result = await worker(source.uuid).execute('create', input, actor);
        if (!result.ok) return result;
        const priced = await worker(result.uuid).execute('commission', { until: result.until }, actor);
        if (!priced.ok) return { ...priced, uuid: result.uuid, checkShutdown: true };
        return priced;
      }
      if (action === 'overview' || (!actor.ui && action === 'status' && input.all === true)) {
        requireThat(list[0].uuid, 'NOT_CONFIGURED');
        requireThat(!input.uuid, 'BAD_REQUEST');
        return await overview(list, actor);
      }
      let uuid;
      if (actor.ui) uuid = focus(list, input.target).uuid;
      else {
        requireThat(list[0].uuid, 'NOT_CONFIGURED');
        const targets = list.filter(item => allowed(item, actor.session, action, now()) ||
          (action === 'status' && canQuery(item, actor.session, now())));
        if (input.uuid !== undefined) {
          requireThat(targets.some(item => item.uuid === input.uuid), 'NOT_ALLOWED');
          uuid = input.uuid;
        } else {
          const active = targets.filter(item => canQuery(item, actor.session, now()));
          const choices = active.length ? active : targets;
          requireThat(choices.length, 'NOT_ALLOWED');
          if (choices.length > 1) return { ok: false, error: 'AMBIGUOUS', uuids: choices.map(item => item.uuid) };
          uuid = choices[0].uuid;
        }
        const target = targets.find(item => item.uuid === uuid);
        if (action === 'status' && canQuery(target, actor.session, now()) && !allowed(target, actor.session, 'start', now())) {
          const { statuses: [row] } = await overview([target], actor);
          if (row.error) return { ok: false, error: row.error };
          return { ok: true, uuid, readOnly: true, authorization: null, snapshot: row };
        }
      }
      return await worker(uuid).execute(action, input, actor);
    } catch (err) { return failure(err); }
  }
  return {
    ui(action, input, signal) { return dispatch(action, input, { ui: true, signal }); },
    tool(action, input, session, signal) {
      if (!['status', 'usage', 'ssh', 'start', 'stop', 'watch', 'create'].includes(action)) return { ok: false, error: 'NOT_ALLOWED' };
      return dispatch(action, input, { ui: false, session, signal });
    },
    tick() { return dispatch('tick', {}, {}); },
    dispose() { disposed = true; },
  };
}
