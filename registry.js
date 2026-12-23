import { randomUUID } from 'node:crypto';

// All profiles remain in the same credential record. The first is the UI
// default, not an authority or routing decision. Never persist a stale copy
// of any other instance when a network operation finishes.
const KEY = 'autodl-manager/pro';
const empty = { revision: '', uuid: '', token: '', name: '', gpu: null,
  grant: null, run: null, last: null, defaults: null };

export class Refusal extends Error {}
export function requireThat(ok, code) { if (!ok) throw new Refusal(code); }

function unpack(record) {
  if (!record) return [empty];
  requireThat(record.kind === 'grant' && typeof record.payload?.revision === 'string', 'UNAVAILABLE');
  const { others = [], ...first } = record.payload;
  // v1.2 secondary profiles had no revision or runtime fields.
  return [{ ...empty, ...first }, ...others.map(item => ({ ...empty, revision: `${first.revision}:${item.uuid}`, ...item }))];
}

export function focus(list, uuid = list[0].uuid) {
  const selected = list.find(item => item.uuid === uuid);
  requireThat(selected, 'STALE');
  return { ...selected, others: list.filter(item => item !== selected) };
}

export function registry(credentials) {
  async function read() { return unpack(await credentials.readRecord(KEY)); }

  // Serialize only the short record updates, never provider I/O.
  let writes = Promise.resolve();
  function change(before, transform) {
    const result = writes.then(() => modify(before, transform));
    writes = result.catch(() => {});
    return result;
  }
  async function modify(before, transform) {
    let result;
    await credentials.modifyRecord(KEY, async current => {
      const list = unpack(current);
      const index = list.findIndex(item => item.uuid === before.uuid);
      requireThat(index >= 0 && list[index].revision === before.revision, 'STALE');
      const target = transform(list, index);
      result = focus(list, target);
      const [first, ...others] = list;
      return { kind: 'grant', payload: { ...first, others } };
    });
    return result;
  }

  return {
    read,
    commit: (before, patch) => change(before, (list, index) => {
      list[index] = { ...list[index], ...patch, revision: randomUUID() };
      return before.uuid;
    }),
    // Settle the one-shot order and install its shutdown guard atomically.
    // Neither the source's running work nor the UI selection changes.
    attach: (before, provision, profile, recovered) => change(before, (list, index) => {
      requireThat(list[index].provision?.phase === 'pending', 'STALE');
      const existing = list.findIndex(item => item.uuid === profile.uuid);
      if (existing >= 0) {
        // A user may have saved the new UUID while the create reply was lost.
        // Only tag-verified recovery may adopt a completely unused connection.
        const p = list[existing];
        requireThat(recovered && p.token === profile.token && !p.run && !p.last && !p.grant &&
          !p.provision && !p.readers?.length && !p.created, 'STALE');
        list[existing] = { ...p, created: true, run: profile.run, revision: randomUUID() };
      } else list.push({ ...empty, ...profile, revision: randomUUID() });
      list[index] = { ...list[index], provision, revision: randomUUID() };
      return profile.uuid;
    }),
    add: (before, profile) => change(before, list => {
      requireThat(!list.some(item => item.uuid === profile.uuid), 'DUPLICATE');
      if (!list[0].uuid) list.pop();
      list.unshift({ ...empty, ...profile, revision: randomUUID() });
      return profile.uuid;
    }),
    select: (before, uuid) => change(before, list => {
      const index = list.findIndex(item => item.uuid === uuid);
      requireThat(index >= 0, 'STALE');
      list.unshift(...list.splice(index, 1));
      return uuid;
    }),
    remove: before => change(before, (list, index) => {
      list.splice(index, 1);
      if (!list.length) list.push({ ...empty, revision: randomUUID() });
      return list[0].uuid;
    }),
  };
}
