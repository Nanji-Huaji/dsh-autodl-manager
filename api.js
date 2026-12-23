// API contract: https://docs.autodl.com/api/instance_pro_api
const BASE = 'https://api.autodl.com/api/v1/dev/instance/pro/';
export const GPU_SPECS = Object.freeze([
  'h800', 'v-48g', 'pro6000-p', 'v-32g-p', 'v-48g-350w', '5090-p', '4090D', 'pro5000',
]);
const REJECTED = Symbol('rejected');
const REJECTION_STATUSES = new Set([400, 401, 403, 404, 405, 422, 429]);
const ERRORS = {
  INVALID_CONFIG: 'AutoDL 开发者令牌或 Pro 实例 ID 格式无效。',
  API_REJECTED: 'AutoDL 拒绝了请求，请检查权限和实例状态。',
  REQUEST_FAILED: '无法确认 AutoDL 请求结果，请先核对实例状态。',
};

function failure(code) {
  return Object.assign(new Error(ERRORS[code]), { code });
}

export function validUuid(uuid) {
  return typeof uuid === 'string' && /^pro-[0-9a-f]{12}$/.test(uuid);
}

function validCreation(spec, tag) {
  return GPU_SPECS.includes(spec) && typeof tag === 'string' && /^dsh-[0-9a-f]{20}$/.test(tag);
}

function normalizeStatus(value) {
  switch (value) {
    case 'shutdown': case 'stopped': return 'stopped';
    case 'running': return 'running';
    case 'starting': case 'booting': return 'starting';
    case 'stopping': case 'shutting_down': return 'stopping';
    default: return 'unknown';
  }
}

function sshEndpoint({ proxy_host: host, ssh_port: port }) {
  // Never parse or return ssh_command, root_password or any other credential.
  if (typeof host !== 'string' || host.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:autodl|seetacloud)\.com$/i.test(host) ||
      !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host: host.toLowerCase(), port, user: 'root' };
}

function label(value) {
  return typeof value === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ._()+/-]{0,95}$/u.test(value)
    ? value : null;
}

function timestamp(value) {
  if (typeof value !== 'string' ||
      !/^20\d\d-\d\d-\d\dT(?:[01]\d|2[0-3]):\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return NaN;
  // Date.parse alone silently rolls an invalid date such as Feb 30 into March.
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  if (new Date(Date.UTC(year, month - 1, day)).getUTCDate() !== day) return NaN;
  return Date.parse(value);
}

function bootTime(row) {
  const start = row?.started_at;
  if (row?.status !== 'running' || start?.Valid !== true) return null;
  const time = timestamp(start.Time);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function matchesOrder(row, { tag, spec, start }) {
  if (!validCreation(spec, tag) || !validUuid(row?.uuid) || row.name !== tag || row.gpu_spec_uuid !== spec ||
      row.req_gpu_amount !== 1 || row.charge_type !== 'payg') return false;
  const created = timestamp(row.created_at);
  return created >= start - 60_000 && created <= start + 600_000;
}

export function api(token, uuid, fetchImpl = globalThis.fetch) {
  if (!validUuid(uuid) || typeof token !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(token)) {
    throw failure('INVALID_CONFIG');
  }

  // Only the closures below select an endpoint or supply a request body. GET uses
  // query parameters (https://github.com/NannaOlympicBroadcast/autodl-agent-package/blob/main/src/p101_autodl/client.py#L55-L61).
  async function request(endpoint, body, timeoutMs = 10_000) {
    const url = BASE + endpoint + (body ? '' : `?instance_uuid=${uuid}`);
    const controller = new AbortController();
    async function read() {
      const response = await fetchImpl(url, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: token, 'Content-Type': 'application/json' },
        ...(body && { body: JSON.stringify(body) }),
        signal: controller.signal,
        credentials: 'omit', cache: 'no-store', redirect: 'error',
      });
      if (response.redirected) return null;
      if (!response.ok) return REJECTION_STATUSES.has(response.status) ? REJECTED : null;
      return response.json();
    }

    // Bound the whole operation, including reading JSON. Never attach a transport
    // error or a server message to the public error, and never retry a POST.
    let timer, result;
    const deadline = new Promise(resolve => { timer = setTimeout(resolve, timeoutMs); });
    try {
      result = await Promise.race([read(), deadline]);
    } catch {
      throw failure('REQUEST_FAILED');
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
    if (result === REJECTED) throw failure('API_REJECTED');
    if (typeof result?.code !== 'string' || !result.code.trim()) throw failure('REQUEST_FAILED');
    if (result.code !== 'Success') throw failure('API_REJECTED');
    return result.data;
  }

  async function status() {
    const value = await request('status');
    if (typeof value !== 'string' || !value) throw failure('REQUEST_FAILED');
    return normalizeStatus(value);
  }

  async function uniqueRow(matchesRow, timeoutMs) {
    // Take a single page, never expose the account-wide list to callers.
    const data = await request('list', { page_index: 1, page_size: 100 }, timeoutMs);
    if (!Array.isArray(data?.list) || data.list.length > 100) return null;
    const matches = data.list.filter(matchesRow);
    return matches.length === 1 ? matches[0] : null;
  }

  async function create(options) {
    const { spec, tag } = options ?? {};
    if (!validCreation(spec, tag)) throw failure('INVALID_CONFIG');
    const id = await request('create', {
      instance_name: tag, req_gpu_amount: 1, expand_system_disk_by_gb: 0,
      image_uuid: 'base-image-ec1e9vdbd3', cuda_v_from: 128, gpu_spec_uuid: spec,
    });
    if (!validUuid(id) || id === uuid) throw failure('REQUEST_FAILED');
    return id;
  }

  async function findCreated(options) {
    const { spec, tag, start } = options ?? {};
    if (!validCreation(spec, tag) || !Number.isSafeInteger(start)) return null;
    // Resolve ambiguity by reading only. A second row with the tag is a
    // conflict even if only one of the two rows matches all the other fields.
    const row = await uniqueRow(item => item?.name === tag);
    return matchesOrder(row, options) && row.uuid !== uuid ? row.uuid : null;
  }

  async function snapshot(order) {
    const [details, state] = await Promise.all([request('snapshot'), status()]);
    if (!details || typeof details !== 'object' || Array.isArray(details) ||
        (details.uuid != null && details.uuid !== uuid) ||
        (details.instance_uuid != null && details.instance_uuid !== uuid)) {
      throw failure('REQUEST_FAILED');
    }
    const row = await uniqueRow(item => item?.uuid === uuid, 3_000).catch(() => null);
    const count = row?.req_gpu_amount;
    // The discounted PAYG quote is in thousandths of a yuan. Never substitute
    // the undiscounted price or assume that a multi-GPU quote is per card.
    const price = details.payg_price;
    const payg = [row?.charge_type, details.charge_type].every(type => type == null || type === 'payg');
    return {
      uuid, status: state,
      ...(order ? { matchesOrder: matchesOrder(row, order) } : {}),
      gpu: label(details.snapshot_gpu_alias_name),
      region: label(details.region_sign),
      gpuCount: Number.isSafeInteger(count) && count > 0 ? count : null,
      priceYuanPerHour: payg && Number.isSafeInteger(price) && price >= 10 && price <= 10_000_000
        ? price / 1000 : null,
      ssh: state === 'running' ? sshEndpoint(details) : null,
      bootId: state === 'running' ? bootTime(row) : null,
    };
  }

  return {
    snapshot, status, create, findCreated,
    async powerOn() { await request('power_on', { instance_uuid: uuid, payload: 'gpu' }); },
    async powerOff() { await request('power_off', { instance_uuid: uuid }); },
  };
}
