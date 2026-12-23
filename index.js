import { createManager } from './manager.js';
import { validUuid, GPU_SPECS } from './api.js';

export const inject = ['connection', 'credentials', 'tools', 'jobs'];

const actions = ['view', 'save', 'select', 'clear', 'status', 'overview', 'allowStatus', 'denyStatus',
  'arm', 'armMultiple', 'share', 'revoke', 'start', 'stop', 'allowCreate', 'denyCreate', 'ackCreate'];
const descriptions = {
  create: 'No arguments: inspect this session’s grants for free. If ambiguous, ask which reference. Only for requested work, pass grant_id AND spec to create one paid GPU (PyTorch 2.8, CUDA 12.8). Price checked after creation; estimated budget, stopped disks still cost money. Returns ssh and sshCommand when ready; otherwise check status then autodl_ssh. Never start again. Bind via autodl_watch before run.bindBy, then stop promptly. Never retry uncertain creation; check orders and alert the user.',
  status: 'Check AutoDL Pro status. AMBIGUOUS lists permitted UUIDs. For status only, request read-only access in Settings → AutoDL, never a token. A quote may not cover all GPUs.',
  usage: 'Read the shared instance budget, estimated CNY costs and deadlines (Unix ms) for this session. Not an invoice.',
  ssh: 'Read the SSH command, host, user and port after creating, starting or joining. Authentication is separate. Coordinate GPU allocation with other users.',
  start: 'For requested work only, when authorization.canStart: start a paid GPU or join the existing run (canJoin). Prepare first. Multiple grants allow repeat starts within shared limits. Bind a job before run.bindBy via autodl_watch. Never retry an uncertain start.',
  stop: 'Release this session promptly when done, failed, cancelled, blocked or idle. A leave keeps others running; only the last release requests shutdown. Verify shutdown via autodl_status.',
  watch: 'Bind this session’s job after starting or joining. Keep it attached through result saving. Completion, failure, cancellation or disappearance releases this session. Never bind a detached launcher.',
};

function route(manager) {
  // DSH Connection applies its authentication, Host/Origin and owner checks
  // before dispatching this exact route. Never mount an unguarded webServer path.
  return {
    path: '/api/autodlManager/action', methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      const respond = (body, status = 200) => Response.json(body, {
        status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      });
      if (request.headers.get('x-autodl-manager') !== '1' ||
          request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
        return respond({ ok: false, error: 'NOT_ALLOWED' }, 403);
      }
      try {
        const body = await request.text();
        const input = body.length <= 12000 ? JSON.parse(body) : null;
        if (!actions.includes(input?.action)) return respond({ ok: false, error: 'BAD_REQUEST' }, 400);
        if (input.action !== 'view' && typeof input.target !== 'string') return respond({ ok: false, error: 'STALE' });
        return respond(await manager.ui(input.action, input, request.signal));
      } catch { return respond({ ok: false, error: 'BAD_REQUEST' }, 400); }
    },
  };
}

function definition(manager, action, description) {
  const watch = action === 'watch';
  const properties = action === 'create' ? {
    grant_id: { type: 'string', description: 'One-use handle from an armed order. Omit both fields to inspect.' },
    spec: { type: 'string', enum: [...GPU_SPECS], description: 'Choose the least costly suitable spec. v-48g: 4090 48GB; v-32g-p: 4080(S) 32GB; v-48g-350w: 3090 48GB; pro6000-p: 96GB; pro5000: 72GB.' },
  } : { uuid: { type: 'string', description: 'AutoDL instance UUID. Required for multiple targets.' } };
  if (action === 'status') properties.all = { type: 'boolean', description: 'Query power states of all permitted instances. Omit uuid.' };
  if (watch) properties.job_id = { type: 'string', description: 'DSH job ID created after joining this run.' };
  return {
    name: `autodl_${action}`, description,
    parameters: { type: 'object', properties, required: watch ? ['job_id'] : [], additionalProperties: false },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      if (!args || typeof args !== 'object' || Array.isArray(args) ||
          Object.keys(args).some(key => !Object.hasOwn(properties, key)) ||
          (action === 'create' && Object.keys(args).length > 0 &&
            (typeof args.grant_id !== 'string' || !GPU_SPECS.includes(args.spec))) ||
          (args.uuid !== undefined && !validUuid(args.uuid)) ||
          (args.all !== undefined && (typeof args.all !== 'boolean' || (args.all && args.uuid !== undefined))) ||
          (watch && typeof args.job_id !== 'string')) return { ok: false, error: 'BAD_REQUEST' };
      return manager.tool(action, args, exec.agent?.id, exec.signal);
    },
  };
}

export function apply(ctx) {
  const manager = createManager({ credentials: ctx.credentials, jobs: ctx.jobs });
  ctx.connection.fetch.register(route(manager));
  for (const [action, description] of Object.entries(descriptions)) {
    ctx.tools.register(definition(manager, action, description));
  }
  ctx.effect(() => {
    const check = () => { void manager.tick(); };
    const timer = setInterval(check, 10_000);
    timer.unref();
    check();
    return () => { clearInterval(timer); manager.dispose(); };
  }, 'AutoDL: recover active run and enforce shutdown');
}
