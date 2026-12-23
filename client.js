window.__ModuleLoader__.load({
  id: '@nanji-huaji/dsh-autodl-manager',
  factory(require) {
    const React = require('react');
    const { createElement: h, useState, useEffect, useRef } = React;
    const ns = 'autodl-manager';
    const zh = {
      nav: 'AutoDL', title: 'AutoDL 实例管理', intro: '各实例独立运行和计费。切换实例只改变查看对象和默认显示，不会更改任何会话的授权或中断任务。',
      managed: '托管中', permitted: '已授权', warning: '警告',
      overview: '云端状态', queryAll: '查询全部状态', querying: '正在查询…', queryFailed: '查询失败',
      overviewHint: '按需查询所有已保存实例的开关机状态，不会启动或关闭实例。',
      readTitle: '会话状态查询权限', allowStatus: '允许当前会话查询 24 小时', denyStatus: '撤销查询',
      readHint: '只允许查询当前实例的开关机状态，不提供 SSH、用量或启停权限。已有启停权限的会话可以直接查询。',
      readPrompt: '允许「{name}」在 24 小时内查询 {uuid} 的开关机状态？不会授予启停权限。',
      readUntil: '查询权限至 {time}', readGranted: '已允许当前会话查询状态。', readRemoved: '已撤销单独的查询权限。已有的启停权限不受影响。',
      createTitle: '授权 Agent 创建新实例', createBudget: '新实例预算（1–10000 元）', allowCreate: '授权当前会话创建一次',
      createAccount: '使用 {uuid} 所属的账号。无需关闭这台实例，也不会改变它的运行状态或启停权限。',
      createPrompt: '允许会话「{name}」创建一台新实例？预算 ¥{budget}。',
      createScope: '24 小时内可创建一台按量单卡实例，不扩容，使用公共镜像 PyTorch 2.8 / CUDA 12.8。创建后才能核价，可能已产生费用。核价失败、预算不足或提交后 10 分钟内未绑定任务，插件会尝试关机。',
      createRef: '授权编号：{ref}', detached: '上台实例已脱离托管或移除连接，可能仍在计费。再次授权前请先在 AutoDL 核对并关机。',
      createSSH: '新实例就绪后，当前授权会话可获取 SSH 连接命令。登录仍需有效的密钥或其他认证方式。',
      BOOT_NOT_VERIFIED: '无法确认本次启动记录。请立即在 AutoDL 核对实例状态及计费，必要时手动关机。',
      createCosts: '先从预算中预留 ¥0.20 支付运行期间的系统盘费用，再按剩余预算估算可用时间，至少提前 2 分钟尝试关机。DSH 主机须在线。预算不是扣费上限，实际费用以 AutoDL 账单为准。',
      createDisk: '任务结束后只关机，不释放实例。关机后系统盘仍约 ¥0.10/天。请自行备份数据并在 AutoDL 控制台释放实例。',
      createArmed: '已授权创建一次', createUntil: '授权有效期至 {time}', createAmount: '预算 ¥{budget}',
      denyCreate: '撤销创建授权', createDenied: '已撤销创建授权。', createPending: '创建结果未确认',
      createCheck: '请勿重试。新实例可能正在计费，请立即前往 AutoDL 控制台，按下方标记和时间核对并手动关机。请先等待后台自动找回，找到后插件也会尝试关机。',
      ackAfter: '提交 10 分钟后（{time} 起）才能手动清除记录。', createSpec: '单卡规格：{spec}', newGpuBudget: '创建时的 GPU 预算不含为系统盘预留的 ¥0.20。',
      createTag: '创建标记：{tag} · 提交时间：{time}', ackCreate: '已核对并停止，清除记录…',
      ackPrompt: '清除来源 {uuid} 下标记为「{tag}」的未确认记录？\n请先在 AutoDL 控制台核对，确认对应实例已关机或没有创建成功。清除后，插件将不再尝试找回并关闭它。此操作本身不会关机或停止计费。',
      createCleared: '已清除这条未确认记录。', createDone: '已创建 {uuid}', inspectNew: '查看新实例',
      createActive: '在确认新实例已关机前，不能再次授权创建。', createdHere: '这台实例由 Agent 创建，不能用它的连接授权创建其他实例。',
      checkingPrice: '正在核实按量价格，实例尚未就绪。核价期间可能已开始计费。',
      noEstimate: '运行约 {mins} 分钟，未确认单价。请在 AutoDL 控制台核对费用。',
      stopCreated: '已请求关机，请刷新确认。关机后系统盘仍会收费，备份后请自行释放。',
      creationLock: '创建授权生效或创建结果未确认时，不能修改或移除来源连接。原实例的启停不受影响。',
      CREATE_BUDGET: '请输入 1 到 10000 元的新实例预算，最多两位小数。', CREATE_BUSY: '已有创建授权、未确认的请求或尚未关机的新实例，请先核对创建状态。',
      inspect: '查看实例', removed: '原实例的连接已在其他页面移除。已重新加载列表，请确认当前实例。',
      selected: '当前实例', add: '添加实例', name: '备注名（选填）', nameHint: '例如：北京训练机',
      switched: '已切换当前实例。', adding: '保存后将选中新实例。若同属一个账号，Token 可留空。',
      DUPLICATE: '这个 UUID 已保存，请从当前实例列表中选择。', NAME: '备注名最多 60 个字符，不能含控制字符。',
      quote: '折后按量报价：¥{price}/小时', applyQuote: '按整机价填入', perCard: '按单卡价 × {count} 填入 ¥{total}',
      pendingQuote: '点击「刷新状态和报价」获取当前折后按量价。',
      checkQuote: '请先在控制台确认报价是单卡价还是整机价，再填写整机单价。',
      noQuote: '未取得折后按量价，请按控制台核对整机单价。', priorRate: '上次使用的整机单价：¥{rate}/小时',
      refreshFailed: '已选中实例，但未能刷新状态和报价。请重试或核对连接。',
      oldHost: '服务端尚未更新，请更新插件后刷新页面。',
      connection: '连接 AutoDL', saved: 'Token 已保存', empty: '未配置', docs: 'AutoDL Pro API 说明',
      token: '开发者 Token', tokenHint: '粘贴原始 Token，不加 Bearer 前缀', keep: '留空沿用已保存的 Token',
      uuid: '实例 UUID', example: '例如 pro-0123456789ab',
      hint: '在 AutoDL 控制台的「账号 → 设置」复制开发者 Token，在「容器实例 Pro」复制实例 UUID。Token 保存在 DSH 主机本地凭据库，不会回显。凭据未加密，请勿与不受信任的人共用系统账号。',
      locked: '此实例正在托管或已授权，暂不能修改或移除。仍可切换或添加实例。', save: '验证并保存', clear: '移除当前实例', edit: '修改连接', cancel: '取消',
      clearPrompt: '移除 {uuid} 的本地连接和用量记录？不会删除或关闭云端实例，也不会移除其他连接。{next}',
      next: '移除后将选中 {uuid}。', verified: '已验证、保存并选中此实例。未授予 Agent 启停权限。', cleared: '已移除本地连接。',
      device: '实例状态', refresh: '刷新状态和报价', pending: '待查询', stopped: '已关机', starting: '开机中', stopping: '关机中', running: '运行中', unknown: '状态未知',
      loading: '正在读取配置…', working: '正在处理…', checked: '已刷新状态', updated: '查询于 {time}',
      external: '这台实例不受插件的自动关机保护，Agent 无权关闭它。切换或移除连接不会停止计费。', stop: '关机', copy: '复制 SSH 命令', copied: '已复制 SSH 命令。',
      ssh: '连接需要另外配置 SSH 密钥或密码。', sshMissing: '暂时无法读取 SSH 地址，请在 AutoDL 控制台核对。',
      power: '开机与授权', limits: '先填整机单价、总预算和截止时间。授权不会立即开机，手动开机也不会授权 Agent。',
      rate: '整机单价（元/小时）', budget: '总预算（元）', until: '最晚关机时间（本地）',
      armMultiple: '授权当前会话多次启停', multiple: '已授权多次启停',
      multiPrompt: '允许会话「{name}」在同一笔预算和截止时间内多次开关机，无需逐次确认？',
      multiNote: '多次授权的每个参与会话，以及加入单次运行的其他会话，都须在参与后 10 分钟内用 autodl_watch 绑定自己的 DSH 后台任务。超时只结束该会话的权限。',
      meter: '已开机 {starts} 次 · 累计预估 ¥{spent} / ¥{total} · 剩余 ¥{left}',
      endedMeter: '后续开机未授权 · 已开机 {starts} 次 · 累计预估 ¥{spent} / ¥{total} · 未用预算 ¥{left}',
      confirmedOff: '上次确认关机：{time}', allowNext: '已授权会话可以按需再次开机。', retryStop: '重试关机',
      bind: '剩余 {left}，请在 {time} 前用 autodl_watch 绑定后台任务。', bindExpired: '绑定期限已到，等待更新。',
      exhausted: '预算或剩余时间不足以再次开机。', unbound: '未按时绑定任务。',
      grantees: '已授权会话（{count}）', participants: '参与本次运行的会话（{count}）', current: '当前会话',
      share: '将当前会话加入授权', shared: '当前会话已获授权。', rules: '共享、任务绑定与自动关机规则',
      sharePrompt: '将会话「{name}」加入此实例的授权？不会增加预算或延长截止时间。',
      onceNote: '所有获授权的会话合计只能开机一次。', repeatedNote: '所有获授权的会话可在同一笔预算和截止时间内多次开机。',
      shareNote: '要授权其他会话，请打开该会话，在「设置 → AutoDL」选择此实例，再加入授权。',
      joinNote: '各会话调用 autodl_start 开机或加入运行，共用预算和截止时间。GPU 和 SSH 环境不隔离，请只授权可信会话。',
      leaveNote: '撤销只禁止后续开机和加入。已参与的会话仍可访问本次运行，直至退出或超时。要立即中断所有任务，请强制关机。',
      revokeOne: '撤销启停', revokeAll: '撤销全部启停授权', revokePrompt: '撤销「{name}」对 {uuid} 的启停授权？', revokeAllPrompt: '撤销所有会话对 {uuid} 的启停授权？',
      keepReaders: '单独授予的查询权限不受影响。', tokenReaders: '更换 Token 会撤销本实例所有单独授予的查询权限。留空则保留。',
      revoked: '已撤销所选会话后续开机和加入的权限。', revokedAll: '已撤销所有会话后续开机和加入的权限。', monitoring: '仅保留本次运行的访问权限，仍在监控任务',
      forceStop: '强制关机', stopAndRevoke: '手动关机会撤销此实例上所有会话的启停授权。单独授予的查询权限不受影响。', CENTS: '总预算最多可填两位小数。',
      caution: '按控制台整机单价估算，不含磁盘等费用。插件会在预计用完预算或到达截止时间前 1 分钟尝试关机。DSH 主机必须在线，实际费用以 AutoDL 账单为准。',
      start: '手动开机', arm: '授权当前会话开机一次', authorized: '已授权开机一次', off: 'Agent 启停未授权', session: '当前会话：{name}',
      noSession: '请先打开要运行实验的会话。',
      armNote: '任务结束后，对应会话退出运行。最后一个参与会话退出时才自动尝试关机；预算耗尽、到达截止时间或手动强制关机除外。',
      armPrompt: '允许会话「{name}」按需开机一次？', startPrompt: '立即启动付费 GPU？AutoDL 将沿用该实例已有的启动设置。',
      confirm: '{uuid} · ¥{rate}/小时 · 预算 ¥{budget} · 最晚 {until} 关机',
      stopPrompt: '确认关闭 {uuid}？这会中断该实例上所有正在运行的任务。',
      startSent: '已提交开机请求，请刷新状态确认。', stopSent: '已请求关机，请刷新状态并在控制台确认已停止计费。',
      live: '本次运行', previous: '上次运行', watch: '已绑定任务：{job}', noJob: '尚未绑定后台任务。请让 Agent 使用 autodl_watch 绑定实验任务。',
      shutdown: '计划发起关机：{time}', stoppingNow: '已进入关机流程，等待 AutoDL 确认。', elapsed: '约 {mins} 分钟 · 预估 ¥{cost} / ¥{budget}',
      changed: '检测到其他开机记录，已停止自动管理，请到控制台核对。',
      BUSY: '已有操作在进行，请稍后刷新。', INVALID_CONFIG: '请填写有效的开发者 Token。', UUID: '请填写 pro- 开头、后接 12 位小写十六进制字符的实例 UUID。',
      API_REJECTED: 'AutoDL 拒绝了请求。请核对开发者权限、Token、实例 UUID、状态和 GPU 库存。', REQUEST_FAILED: '无法确认 AutoDL 的响应，请先在控制台查看实例状态。',
      UNAVAILABLE: '无法访问 DSH 服务或本地凭据库，请刷新网页后重试。', STALE: '配置或运行状态已改变，请刷新后重新确认。',
      ACTIVE: '请先结束当前运行或撤销授权。', NOT_STOPPED: '实例不处于已关机状态，请刷新状态。',
      LIMITS: '整机单价和预算都应在 0.01 到 10000 元之间。', WINDOW: '请将截止时间设在未来 2 分钟至 24 小时内，并预留至少 2 分钟预算。',
      SESSION: '请先打开要授权的会话。', UNCERTAIN: '开机结果未确认，请立即在 AutoDL 核对，不要重复开机。',
      STOP_FAILED: '关机未确认，请立即在 AutoDL 控制台核对并按需手动关机。', CHECK_FAILED: '自动检查失败，请核对网络和控制台状态。',
      NOT_CONFIGURED: '请先验证并保存连接。', NOT_ALLOWED: '无操作权限，请核对当前会话和授权。', BAD_REQUEST: '请求无效，请刷新后重试。', retry: '重试',
    };
    const en = {
      nav: 'AutoDL', title: 'AutoDL manager', intro: 'Instances run and accrue charges independently. Switching changes the view and default selection only, not permissions or running tasks.',
      managed: 'Managed', permitted: 'Authorized', warning: 'Warning',
      overview: 'Cloud status', queryAll: 'Check all instances', querying: 'Checking…', queryFailed: 'Check failed',
      overviewHint: 'Check the power state of every saved instance on demand. No instance will be started or stopped.',
      readTitle: 'Session status access', allowStatus: 'Allow status checks for 24 hours', denyStatus: 'Revoke checks',
      readHint: 'Power state only for this instance. No SSH, usage or power controls. Sessions with power access can already check status.',
      readPrompt: 'Allow “{name}” to check the power state of {uuid} for 24 hours without granting power controls?',
      readUntil: 'Status access until {time}', readGranted: 'Status checks allowed for this session.', readRemoved: 'Separate status access revoked. Power grants are unchanged.',
      createTitle: 'Allow the agent to create a new instance', createBudget: 'New instance budget (CNY 1–10000)', allowCreate: 'Allow this session to create one instance',
      createAccount: 'Use the account linked to {uuid}. This instance can stay on. Its power state and power grants will not change.',
      createPrompt: 'Allow “{name}” to create a new instance with a budget of ¥{budget}?',
      createScope: 'One single-GPU PAYG instance within 24 hours. No extra disk space. Public PyTorch 2.8 / CUDA 12.8 image. The price is checked after creation, when billing may have started. DSH attempts shutdown if pricing fails, funds are insufficient or no job is bound within 10 minutes of submission.',
      createRef: 'Grant reference: {ref}', detached: 'The previous instance is no longer managed or connected and may still incur charges. Check and stop it in AutoDL before granting another creation.',
      createSSH: 'The authorized session can read the SSH command when the new instance is ready. Login still requires a valid key or other authentication.',
      BOOT_NOT_VERIFIED: 'Boot identity could not be verified. Check status and billing in AutoDL now and stop manually if needed.',
      createCosts: 'DSH reserves ¥0.20 for the system disk while running, estimates runtime from the remaining budget and attempts shutdown at least 2 minutes early. Keep the DSH host online. The budget is not a hard cap. AutoDL determines the final charge.',
      createDisk: 'After the job, the instance is shut down, not released. Its system disk still costs about ¥0.10/day while off. Back up your data and release the instance in AutoDL yourself.',
      createArmed: 'One creation authorized', createUntil: 'Grant expires {time}', createAmount: 'Budget ¥{budget}',
      denyCreate: 'Revoke creation grant', createDenied: 'Creation grant revoked.', createPending: 'Creation unconfirmed',
      createCheck: 'Do not retry. Billing may have started. Check AutoDL now using the tag and time below and shut down the instance manually. Wait for automatic recovery before clearing the record. DSH will attempt shutdown if it locates the instance.',
      ackAfter: 'Manual clearing is available 10 minutes after submission, from {time}.', createSpec: 'Single GPU: {spec}', newGpuBudget: 'The GPU budget at creation excludes the ¥0.20 set aside for the system disk.',
      createTag: 'Creation tag: {tag} · Submitted: {time}', ackCreate: 'Verified and stopped — clear record…',
      ackPrompt: 'Clear the unconfirmed record tagged “{tag}” for source {uuid}?\nFirst confirm in AutoDL that the matching instance is off or was never created. Clearing this record ends automatic recovery and shutdown attempts. It does not stop an instance or end billing.',
      createCleared: 'Unconfirmed record cleared.', createDone: 'Created {uuid}', inspectNew: 'View new instance',
      createActive: 'Another creation grant requires confirmation that the new instance is off.', createdHere: 'The agent created this instance. Its connection cannot be used to authorize further creations.',
      checkingPrice: 'Checking the pay-as-you-go rate. This instance is not ready yet, but billing may have started.',
      noEstimate: 'About {mins} minutes. The rate was not confirmed. Check the charge in AutoDL.',
      stopCreated: 'Shutdown requested. Refresh to confirm. The system disk still incurs charges while off. Back up and release the instance yourself.',
      creationLock: 'The source connection cannot be edited or removed while a creation grant or unconfirmed request exists. Its power controls are unchanged.',
      CREATE_BUDGET: 'Enter a new instance budget of 1 to 10000 CNY with at most two decimal places.', CREATE_BUSY: 'Check for an existing creation grant, an unconfirmed request or a new instance that is still on.',
      inspect: 'View instance', removed: 'The connection was removed elsewhere. Check the selected instance in the refreshed list.',
      selected: 'Selected instance', add: 'Add instance', name: 'Nickname (optional)', nameHint: 'e.g. Beijing training GPU',
      switched: 'Selected instance changed.', adding: 'Saving selects the new instance. Leave the token blank to reuse the selected account.',
      DUPLICATE: 'This UUID is already saved. Select it from the list.', NAME: 'Use at most 60 characters and no control characters.',
      quote: 'Discounted PAYG quote: ¥{price}/hour', applyQuote: 'Use as total rate', perCard: 'Use per-card price × {count}: ¥{total}',
      pendingQuote: 'Use “Refresh status and price” to fetch the current PAYG quote.',
      checkQuote: 'Check whether the quote covers one GPU or the whole instance before entering the total rate.',
      noQuote: 'No PAYG quote available. Check the total hourly rate in AutoDL.', priorRate: 'Last total rate: ¥{rate}/hour',
      refreshFailed: 'Instance selected, but status and price could not be refreshed. Retry or check the connection.',
      oldHost: 'Update the plugin host and refresh this page.',
      connection: 'Connect to AutoDL', saved: 'Token saved', empty: 'Not configured', docs: 'AutoDL Pro API guide',
      token: 'Developer token', tokenHint: 'Raw token without a Bearer prefix', keep: 'Leave blank to keep the current token',
      uuid: 'Instance UUID', example: 'e.g. pro-0123456789ab',
      hint: 'Copy the developer token from Account → Settings and the UUID from Pro instances in AutoDL. DSH saves the token locally without encryption and never displays it again. Do not share the host OS account with untrusted users.',
      locked: 'This instance is managed or authorized. You can still switch or add instances, but cannot edit or remove this one.', save: 'Verify and save', clear: 'Remove selected instance', edit: 'Edit connection', cancel: 'Cancel',
      clearPrompt: 'Remove the local connection and usage for {uuid}? This does not delete or stop the cloud instance or remove other connections. {next}',
      next: 'This will select {uuid}.', verified: 'Verified, saved and selected. Agent power controls are off.', cleared: 'Local connection removed.',
      device: 'Instance status', refresh: 'Refresh status and price', pending: 'Not checked', stopped: 'Off', starting: 'Starting', stopping: 'Stopping', running: 'Running', unknown: 'Unknown',
      loading: 'Loading settings…', working: 'Working…', checked: 'Status updated', updated: 'Checked at {time}',
      external: 'Automatic shutdown is not active. The agent cannot stop this instance. Switching or removing it will not stop billing.', stop: 'Shut down', copy: 'Copy SSH command', copied: 'SSH command copied.',
      ssh: 'SSH authentication must be configured separately.', sshMissing: 'No SSH endpoint available. Check the AutoDL console.',
      power: 'Power and permissions', limits: 'Set the rate, total budget and deadline. Granting access does not start the GPU. Starting manually does not grant access.',
      rate: 'Total rate (CNY/hour)', budget: 'Total budget (CNY)', until: 'Shut down by (local time)',
      armMultiple: 'Allow repeated starts in this session', multiple: 'Repeated starts authorized',
      multiPrompt: 'Allow “{name}” to start and stop repeatedly within one budget and deadline without asking again?',
      multiNote: 'Every participant under repeated access, and each additional session joining a one-start run, must bind its own DSH job with autodl_watch within 10 minutes of joining. A timeout ends only that session’s access.',
      meter: '{starts} starts · estimated ¥{spent} of ¥{total} · ¥{left} left',
      endedMeter: 'Further starts not authorized · {starts} starts · estimated ¥{spent} of ¥{total} · unused ¥{left}',
      confirmedOff: 'Last confirmed off: {time}', allowNext: 'Authorized sessions can start again on demand.', retryStop: 'Retry shutdown',
      bind: '{left} left. Bind a background job with autodl_watch by {time}.', bindExpired: 'Binding deadline reached. Waiting for an update.',
      exhausted: 'Insufficient budget or time for another start.', unbound: 'No job was bound in time.',
      grantees: 'Authorized sessions ({count})', participants: 'Participating sessions ({count})', current: 'Current session',
      share: 'Add this session to the grant', shared: 'Access granted to this session.', rules: 'Sharing, job binding and automatic shutdown',
      sharePrompt: 'Add “{name}” to this grant without increasing the budget or extending the deadline?',
      onceNote: 'The grant covers one start in total across all authorized sessions.', repeatedNote: 'All authorized sessions may start repeatedly within one budget and deadline.',
      shareNote: 'To add another session, open it and select this instance in Settings → AutoDL, then add that session to the grant.',
      joinNote: 'Sessions use autodl_start to start or join a run. They share the budget, deadline, GPU and SSH environment without isolation. Grant only trusted sessions access.',
      leaveNote: 'Revocation blocks future starts and joins. Participants retain access to this run until they leave or time out. Force shutdown to interrupt all jobs now.',
      revokeOne: 'Revoke power', revokeAll: 'Revoke all power grants', revokePrompt: 'Revoke power access to {uuid} for “{name}”?', revokeAllPrompt: 'Revoke power access to {uuid} for all sessions?',
      keepReaders: 'Separate status grants are unchanged.', tokenReaders: 'Changing the token revokes all separate status grants on this instance. Leave it blank to keep them.',
      revoked: 'Future starts and joins revoked for the selected session.', revokedAll: 'Future starts and joins revoked for all sessions.', monitoring: 'Current run only; the job is still monitored',
      forceStop: 'Force shutdown', stopAndRevoke: 'Manual shutdown revokes all power grants on this instance. Separate status grants are unchanged.', CENTS: 'Use at most two decimal places for the total budget.',
      caution: 'Estimates use your hourly rate and exclude storage and extras. DSH attempts shutdown one minute before the budget or deadline, whichever comes first. Keep the DSH host online. AutoDL determines the final charge.',
      start: 'Start manually', arm: 'Allow this session one start', authorized: 'One start authorized', off: 'Agent power controls off', session: 'Current session: {name}',
      noSession: 'Open the experiment session first.',
      armNote: 'When a job ends, its session leaves. Automatic shutdown starts when the last participant leaves, unless the budget or deadline is reached or you force shutdown.',
      armPrompt: 'Allow “{name}” to start the GPU once?', startPrompt: 'Start the paid GPU now? Existing AutoDL startup settings will apply.',
      confirm: '{uuid} · ¥{rate}/hour · ¥{budget} budget · shut down by {until}',
      stopPrompt: 'Shut down {uuid}? This interrupts all work on the instance.',
      startSent: 'Start requested. Refresh to confirm.', stopSent: 'Shutdown requested. Refresh and check billing in the console.',
      live: 'Current run', previous: 'Last run', watch: 'Bound job: {job}', noJob: 'No job bound. Ask the agent to bind the experiment using autodl_watch.',
      shutdown: 'Scheduled shutdown request: {time}', stoppingNow: 'Shutdown pending confirmation from AutoDL.', elapsed: 'About {mins} min · estimated ¥{cost} / ¥{budget}',
      changed: 'A different boot was detected. Automatic control stopped. Check the console.',
      BUSY: 'Operation in progress. Refresh shortly.', INVALID_CONFIG: 'Enter a valid developer token.', UUID: 'Enter pro- followed by 12 lowercase hexadecimal characters.',
      API_REJECTED: 'AutoDL refused the request. Check API access, token, UUID, power state and GPU availability.', REQUEST_FAILED: 'Could not confirm the AutoDL response. Check the console first.',
      UNAVAILABLE: 'DSH or its local credential store is unavailable. Reload and retry.', STALE: 'The connection or run changed. Refresh before confirming again.',
      ACTIVE: 'End the active run or revoke the pending grant first.', NOT_STOPPED: 'The instance is not off. Refresh its status.',
      LIMITS: 'Enter a rate and budget between 0.01 and 10000 CNY.', WINDOW: 'Choose a deadline between 2 minutes and 24 hours from now with at least 2 minutes of budget.',
      SESSION: 'Open the session first.', UNCERTAIN: 'Start not confirmed. Check AutoDL immediately. Do not repeat the request.',
      STOP_FAILED: 'Shutdown not confirmed. Check AutoDL now and stop manually if needed.', CHECK_FAILED: 'Automatic check failed. Check the network and AutoDL.',
      NOT_CONFIGURED: 'Verify and save the connection first.', NOT_ALLOWED: 'Permission denied. Check the session and grant.', BAD_REQUEST: 'Invalid request. Reload and retry.', retry: 'Retry',
    };
    const css = `
      .adlm{max-width:760px;display:flex;flex-direction:column;gap:14px;color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.5;overflow-wrap:anywhere;padding-bottom:22px}
      .adlm *{box-sizing:border-box;min-width:0}.adlm h2,.adlm h3,.adlm p{margin:0}.adlm h2{font-size:18px;font-weight:600}.adlm h3{font-size:14px;font-weight:600}
      .adlm section,.adlm form,.adlm .stack{display:flex;flex-direction:column;gap:11px}.adlm section{border-top:1px solid var(--dsw-alias-border-l2);padding-top:15px}
      .adlm .row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.adlm .between{justify-content:space-between}.adlm .grid{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(min(135px,100%),1fr))}
      .adlm .hint,.adlm small{font-size:13px;color:var(--dsw-alias-label-tertiary)}.adlm label{display:grid;gap:5px;font-size:13px;color:var(--dsw-alias-label-secondary)}
      .adlm input,.adlm select,.adlm button{font:inherit;color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-button-elevated-fill);border-radius:8px;min-height:34px;padding:6px 11px}
      .adlm input,.adlm select{width:100%;font-size:14px}.adlm button{cursor:pointer;font-size:13px;font-weight:500}.adlm button:not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover)}
      .adlm button.main{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);border-color:transparent}.adlm button.main:not(:disabled):hover{background:var(--dsw-alias-button-primary-hover)}
      .adlm :is(button,input,select):disabled{cursor:default;opacity:.55}.adlm :focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
      .adlm a{color:var(--dsw-alias-link);font-size:13px}.adlm .danger{color:var(--dsw-alias-state-error-primary)}.adlm .good{color:var(--dsw-alias-state-success-primary)}
      .adlm .note,.adlm code{display:block;background:var(--dsw-alias-bg-module-platform);border-radius:8px;padding:9px 12px;font-size:13px;white-space:normal;user-select:text}
      .adlm .people{list-style:none;padding:0;margin:0}.adlm .people li{padding:7px 0}.adlm .people li+li{border-top:1px solid var(--dsw-alias-border-l2)}
      .adlm .person{flex:1 1 150px}.adlm .person small{display:block;user-select:text}.adlm .countdown{font-variant-numeric:tabular-nums}
      .adlm summary{cursor:pointer;font-size:13px;color:var(--dsw-alias-link)}.adlm details p{margin-top:6px}
    `;
    const stamp = ms => new Date(ms).toLocaleString();
    const initialDeadline = () => {
      const d = new Date(Date.now() + 7 * 3600000);
      return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    };
    async function call(action, payload) {
      try {
        const response = await fetch('./api/autodlManager/action', {
          method: 'POST', credentials: 'same-origin', mode: 'same-origin', redirect: 'error', cache: 'no-store',
          headers: { 'Content-Type': 'application/json', 'X-AutoDL-Manager': '1' },
          body: JSON.stringify({ ...payload, action }), signal: AbortSignal.timeout(45000),
        });
        return await response.json();
      } catch { return { ok: false, error: 'UNAVAILABLE' }; }
    }
    async function readPanel(context) {
      const result = await call('view', context);
      if (result.error !== 'STALE') return result;
      // Recover a removed target without replaying a mutation on its replacement.
      return { ...await call('view', {}), removed: true };
    }
    function Icon({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', 'aria-hidden': true },
        h('rect', { x: 5, y: 5, width: 14, height: 14, rx: 3 }),
        h('path', { d: 'M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3M12 8v4m-2.7-1.4a3.1 3.1 0 1 0 5.4 0' }));
    }
    function Overview({ t, instances, target, onInspect, busy, rows, onQuery }) {
      const [pending, setPending] = useState(false), [error, setError] = useState('');
      async function query() {
        setPending(true); setError('');
        const reply = await onQuery();
        if (!reply.ok) setError(reply.error || 'UNAVAILABLE');
        setPending(false);
      }
      return h('section', { 'aria-busy': pending },
        h('div', { className: 'row between' }, h('h3', null, t('overview')),
          h('button', { type: 'button', disabled: pending || busy, onClick: query }, t(pending ? 'querying' : 'queryAll'))),
        error ? h('p', { role: 'alert', className: 'danger' }, t(error)) : !rows || pending ?
          h('p', { className: 'hint' }, t('overviewHint')) :
          h('ul', { className: 'people', 'aria-live': 'polite' }, instances.map(item => {
            const r = rows[item.uuid];
            return h('li', { key: item.uuid, className: 'row between' },
              h('div', { className: 'person' }, [item.name, item.gpu].filter(Boolean).join(' · '),
                h('small', null, item.uuid)),
              h('div', null, h('strong', { className: r?.error ? 'danger' : r?.status === 'running' ? 'good' : '' },
                t(r?.error ? 'queryFailed' : r?.status ?? 'pending')),
                r && h('small', null, ` · ${stamp(r.checkedAt)}`)),
              item.uuid !== target && h('button', { type: 'button', disabled: busy, onClick: () => onInspect(item.uuid) }, t('inspect')),
              r?.error && h('p', { className: 'hint' }, t(r.error)));
          })));
    }
    function Countdown({ t, bindBy }) {
      const [now, setNow] = useState(Date.now);
      const pending = bindBy > now;
      useEffect(() => {
        if (!pending) return;
        const tick = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(tick);
      }, [pending]);
      const seconds = Math.max(0, Math.ceil((bindBy - now) / 1000));
      const left = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
      return h('p', { className: pending ? 'countdown' : 'danger' },
        pending ? t('bind', { left, time: stamp(bindBy) }) : t('bindExpired'));
    }
    function Panel({ t, useSessions }) {
      const sessions = useSessions?.(s => s.byId) ?? {};
      const session = Object.values(sessions).find(row => row.retainedBy?.mainView > 0);
      const sessionName = id => sessions[id]?.displayTitle || id;
      const identity = id => sessionName(id) === id ? id : `${sessionName(id)} (${id})`;
      const [model, setModel] = useState(null), [snapshot, setSnapshot] = useState(null);
      const [overview, setOverview] = useState(null), updates = useRef({});
      const [edit, setEdit] = useState(false), [uuid, setUuid] = useState(''), token = useRef(null);
      const [name, setName] = useState(''), manualRate = useRef(false);
      const [workingArea, setBusy] = useState(false), lock = useRef(false), [notice, setNotice] = useState(null);
      const generation = useRef(0);
      const busy = !!workingArea;
      const [rate, setRate] = useState(''), [budget, setBudget] = useState(''), [until, setUntil] = useState(initialDeadline);
      const configured = !!model?.configured, run = model?.run, grant = model?.authorization;
      const [createBudget, setCreateBudget] = useState('');
      const creation = model?.provision, phase = creation?.phase;
      const canCreate = !model?.created && (creation === null || (phase === 'created' && creation.active === false));
      const ackAt = phase === 'pending' ? creation.start + 10 * 60_000 : null;
      const instances = model?.instances ?? [], locked = !!(run || grant || phase === 'armed' || phase === 'pending');
      const grantees = grant?.sessions ?? (grant?.session ? [grant.session] : []);
      const readers = model?.readers ?? [];
      const participants = run?.participants ?? [];
      const sharing = model?.supportsSharing === true && Array.isArray(model.instances);
      const grantRule = grant?.mode === 'multiple' ? 'repeatedNote' : 'onceNote';
      const quote = snapshot?.priceYuanPerHour, count = snapshot?.gpuCount;
      const cardTotal = count > 1 && quote ? Math.round(quote * 1000) * count / 1000 : null;
      const enterRate = value => { manualRate.current = true; setRate(String(value)); };
      const status = snapshot?.status || 'pending';
      const message = (key, error = false, area = 'device') => setNotice({ key, error, area });
      const areaFor = action => ['arm', 'armMultiple', 'share', 'revoke', 'start'].includes(action) ? 'power'
        : ['allowCreate', 'denyCreate', 'ackCreate'].includes(action) ? 'create'
        : ['allowStatus', 'denyStatus'].includes(action) ? 'read'
        : ['status', 'stop'].includes(action) ? 'device' : 'connection';
      const btn = (key, onClick, kind = '', disabled = false, data) => h('button', { type: 'button', className: kind, onClick, disabled: busy || disabled }, t(key, data));
      const hint = (key, data) => h('p', { className: 'hint' }, t(key, data));
      const row = (...children) => h('div', { className: 'row' }, ...children);
      const head = (key, right) => h('div', { className: 'row between' }, h('h3', null, t(key)), right);
      const field = (key, props) => h('label', null, t(key), h('input', { disabled: busy, autoComplete: 'off', ...props }));
      const summary = limits => t('confirm', { ...limits, uuid: model.uuid, until: stamp(limits.until) });
      function updateRow(id, value) {
        updates.current[id] = (updates.current[id] ?? 0) + 1;
        setOverview(prev => prev && { ...prev, [id]: value });
      }
      async function checkAll() {
        // A newer detail check or power operation wins over a slow batch.
        const versions = { ...updates.current };
        setOverview({});
        const reply = await call('overview', { target: model.uuid });
        if (!reply.ok) return reply;
        const fresh = reply.statuses.filter(r => versions[r.uuid] === updates.current[r.uuid]);
        setOverview(prev => ({ ...prev, ...Object.fromEntries(fresh.map(r => [r.uuid, r])) }));
        setSnapshot(prev => {
          const row = fresh.find(r => r.uuid === prev?.uuid);
          return row && row.status !== prev.status ? null : prev;
        });
        return reply;
      }
      function accept(result, reset) {
        setModel(result);
        // Refresh can discover a different target saved in another tab. Never
        // carry a draft hourly rate or deadline across instance boundaries.
        const changed = model?.uuid !== result.uuid;
        if (changed || reset || phase !== result.provision?.phase) setCreateBudget('');
        if (reset || changed) {
          manualRate.current = false;
          setUuid(result.uuid); setName(''); setRate(String(result.defaults?.rate ?? '')); setBudget(String(result.defaults?.budget ?? ''));
          setEdit(false); setSnapshot(null);
          if (changed) setUntil(initialDeadline());
        }
        if (changed || model?.revision !== result.revision || !!grant !== !!result.authorization) setNotice(null);
        if (result.snapshot) {
          const { priceYuanPerHour, gpuCount } = result.snapshot;
          updateRow(result.uuid, { status: result.snapshot.status, checkedAt: Date.now() });
          setSnapshot({ ...result.snapshot, time: Date.now() });
          // Refresh may update a suggestion, never an edit or an approved rate.
          if (!manualRate.current && !result.run && !result.authorization) {
            setRate(String(gpuCount === 1 && priceYuanPerHour ? priceYuanPerHour : result.defaults?.rate ?? ''));
          }
        }
        if (result.requested) { updateRow(result.uuid, null); setSnapshot(null); }
      }
      async function perform(action, payload = {}, success) {
        if (lock.current || (!sharing && action !== 'view')) return;
        const area = areaFor(action);
        generation.current++;
        lock.current = true; setBusy(area); setNotice(null);
        const context = { target: model?.uuid, revision: model?.revision };
        const answer = await call(action, { ...payload, ...context });
        if (answer.ok) {
          if (action === 'save') {
            if (token.current) token.current.value = '';
            setEdit(false);
          }
          accept(answer, action === 'view');
          if (success) message(success, false, area === 'power' && answer.run && !answer.authorization ? 'device' : area);
          if (['view', 'select', 'clear'].includes(action) && answer.configured && !answer.run && !answer.authorization && answer.supportsSharing) {
            setBusy('device');
            const fresh = await call('status', { target: answer.uuid, revision: answer.revision });
            if (fresh.ok) {
              accept(fresh, false);
              if (success) message(success, false, area);
            } else message(fresh.error === 'STALE' ? 'STALE' : 'refreshFailed', true);
          }
        } else {
          let target = area;
          if (['status', 'start', 'stop'].includes(action)) { updateRow(model.uuid, null); setSnapshot(null); }
          if (area === 'create' || ['start', 'stop', 'arm', 'armMultiple', 'share', 'revoke'].includes(action) || answer.error === 'STALE') {
            if (area !== 'create') setSnapshot(null);
            const state = await readPanel(context);
            if (state.ok) {
              accept(state, answer.error === 'STALE');
              if (state.removed) { answer.error = 'removed'; target = 'connection'; }
              else if (!state.configured) target = 'connection';
              else if (state.run && area === 'power') target = 'device';
            }
          }
          message(answer.error || 'UNAVAILABLE', true, target);
        }
        lock.current = false; setBusy(false);
      }
      useEffect(() => { void perform('view'); }, []);
      // Other sessions can change permissions even while this instance is idle.
      // Poll local state only. Never replace an edit or a newer selection.
      useEffect(() => {
        if (!sharing || !configured || edit) return;
        let live = true;
        const timer = setInterval(async () => {
          if (lock.current || document.hidden) return;
          const serial = ++generation.current;
          const next = await readPanel({ target: model.uuid, revision: model.revision });
          if (!live || !next.ok || lock.current || serial !== generation.current) return;
          if (!!next.run !== !!run || next.run?.start !== run?.start || next.run?.reason !== run?.reason) {
            updateRow(model.uuid, null); setSnapshot(null);
          }
          accept(next, next.uuid !== model.uuid);
          if (next.removed) message('removed', true, 'connection');
        }, 10000);
        return () => { live = false; clearInterval(timer); };
      }, [model, edit]);
      function save(event) {
        event.preventDefault();
        void perform('save', { uuid, name, token: token.current.value, add: edit === 'add' }, 'verified');
      }
      function beginEdit(add) {
        setUuid(add ? '' : model.uuid); setName(add ? '' : instances[0].name);
        setEdit(add ? 'add' : 'edit'); setNotice(null);
      }
      function remove() {
        const next = instances[1] ? t('next', { uuid: instances[1].uuid }) : '';
        if (window.confirm(t('clearPrompt', { uuid: model.uuid, next }))) void perform('clear', {}, 'cleared');
      }
      function power(action) {
        const limits = { rate: Number(rate), budget: Number(budget), until: Date.parse(until) };
        if ([limits.rate, limits.budget].some(n => !(n >= .01 && n <= 10000))) return message('LIMITS', true, 'power');
        const remaining = Math.min(limits.until - Date.now(), 3600000 * limits.budget / limits.rate);
        if (!(remaining >= 120000) || limits.until > Date.now() + 86400000) return message('WINDOW', true, 'power');
        const multiple = action === 'armMultiple', arm = multiple || action === 'arm';
        if (multiple && Math.round(limits.budget * 100) / 100 !== limits.budget) return message('CENTS', true, 'power');
        const question = arm ? t(multiple ? 'multiPrompt' : 'armPrompt', { name: identity(session.id) }) : t('startPrompt');
        const details = [question, summary(limits)];
        if (multiple) details.push(t('multiNote'));
        if (window.confirm(details.join('\n'))) {
          void perform(action, { ...limits, session: arm ? session.id : null }, multiple ? 'multiple' : arm ? 'authorized' : 'startSent');
        }
      }
      function share() {
        if (!session || !grant?.canShare || grantees.includes(session.id)) return;
        const details = [t('sharePrompt', { name: identity(session.id) }), summary(grant), t(grantRule), t('joinNote'), t('multiNote'), t('armNote')];
        if (window.confirm(details.join('\n'))) void perform('share', { session: session.id }, 'shared');
      }
      function grantRead() {
        if (session && window.confirm(t('readPrompt', { name: identity(session.id), uuid: model.uuid }))) {
          void perform('allowStatus', { session: session.id }, 'readGranted');
        }
      }
      function grantCreation(event) {
        event.preventDefault();
        if (!canCreate || !session || lock.current) return;
        const amount = Number(createBudget);
        if (!/^\d+(?:\.\d{1,2})?$/.test(createBudget) || amount < 1 || amount > 10000) {
          return message('CREATE_BUDGET', true, 'create');
        }
        const details = [t('createPrompt', { name: identity(session.id), budget: amount.toFixed(2) }),
          t('createAccount', { uuid: model.uuid }), t('createScope'), t('createSSH'), t('createCosts'), t('createDisk')];
        if (creation?.detached) details.push(t('detached'));
        if (window.confirm(details.join('\n\n'))) void perform('allowCreate', { session: session.id, budget: amount }, 'createArmed');
      }
      function acknowledgeCreation() {
        if (phase !== 'pending' || !(Date.now() >= ackAt) || !creation.tag || lock.current) return;
        if (window.confirm(t('ackPrompt', { uuid: model.uuid, tag: creation.tag }))) {
          void perform('ackCreate', { tag: creation.tag }, 'createCleared');
        }
      }
      function revoke(id) {
        const prompt = id ? t('revokePrompt', { name: identity(id), uuid: model.uuid }) : t('revokeAllPrompt', { uuid: model.uuid });
        if (window.confirm([prompt, run && t('leaveNote'), readers.length && t('keepReaders')].filter(Boolean).join('\n'))) {
          void perform('revoke', id ? { session: id } : {}, id ? 'revoked' : 'revokedAll');
        }
      }
      function stop() {
        const prompt = t('stopPrompt', { uuid: model.uuid }) + (grant ? `\n${t('stopAndRevoke')}` : '');
        if (window.confirm(prompt)) void perform('stop', { bootId: snapshot?.bootId ?? null }, model.created ? 'stopCreated' : 'stopSent');
      }
      const meter = data => h('p', null, t(grant ? 'meter' : 'endedMeter', {
        starts: data.starts, spent: data.spentYuan.toFixed(2), total: data.totalYuan.toFixed(2), left: data.remainingYuan.toFixed(2),
      }));
      const ssh = !run?.checkingPrice && snapshot?.ssh;
      const command = ssh && `ssh -p ${ssh.port} ${ssh.user}@${ssh.host}`;
      const feedback = area => workingArea === area ? hint('working') : notice?.area === area &&
        h('p', { role: notice.error ? 'alert' : 'status', className: notice.error ? 'danger' : 'good' }, t(notice.key));
      const usage = run || model?.last;
      const retryStop = model?.warning === 'STOP_FAILED';
      const person = id => h('div', { className: 'person' }, sessionName(id),
        id === session?.id && h('span', { className: 'good' }, ` · ${t('current')}`),
        sessionName(id) !== id && h('small', null, id));
      function creationSection() {
        if (!configured || edit || creation === undefined) return null;
        if (model.created) return h('section', null, hint('createdHere'), h('p', { className: 'note' }, t('createDisk')));
        return h('section', null,
          head('createTitle', phase === 'armed' && h('span', { className: 'good' }, t('createArmed'))),
          phase === 'pending' && h('div', { role: 'alert', className: 'danger' },
            h('strong', null, t('createPending')), h('p', null, t('createCheck'))),
          creation && row(person(creation.session), h('strong', null, t('createAmount', { budget: creation.budget })),
            creation.spec && hint('createSpec', { spec: creation.spec })),
          phase === 'armed' && row(h('code', null, t('createRef', { ref: creation.reference })), hint('createUntil', { time: stamp(creation.until) }),
            btn('denyCreate', () => perform('denyCreate', {}, 'createDenied'), 'danger')),
          phase === 'pending' && h(React.Fragment, null,
            h('code', null, t('createTag', { tag: creation.tag, time: stamp(creation.start) })),
            hint('ackAfter', { time: stamp(ackAt) }),
            row(btn('ackCreate', acknowledgeCreation, 'danger', !(Date.now() >= ackAt) || !creation.tag))),
          phase === 'created' && h(React.Fragment, null,
            row(h('strong', null, t('createDone', { uuid: creation.uuid })),
              instances.some(item => item.uuid === creation.uuid) &&
                btn('inspectNew', () => perform('select', { uuid: creation.uuid }, 'switched'))),
            creation.detached && h('p', { className: 'danger', role: 'alert' }, t('detached')),
            !canCreate && hint('createActive')),
          (canCreate || phase === 'armed') && h(React.Fragment, null,
            hint('createAccount', { uuid: model.uuid }), h('p', null, t('createScope')), hint('createSSH'), hint('createCosts')),
          h('p', { className: 'note' }, t('createDisk')),
          canCreate && (session ? h('form', { onSubmit: grantCreation, noValidate: true },
            field('createBudget', { type: 'number', inputMode: 'decimal', required: true, min: 1, max: 10000, step: '0.01',
              value: createBudget, onChange: e => setCreateBudget(e.target.value) }),
            row(h('button', { type: 'submit', disabled: busy, className: 'main' }, t('allowCreate')),
              hint('session', { name: sessionName(session.id) }))) : hint('noSession')),
          feedback('create'));
      }
      if (model && !sharing) return h('div', { className: 'adlm' }, h('style', null, css),
        h('h2', null, t('title')), h('p', { role: 'alert' }, t('oldHost')), row(btn('retry', () => perform('view'))));
      return h('div', { className: 'adlm', 'aria-busy': busy },
        h('style', null, css), h('div', null, h('h2', null, t('title')), hint('intro')),
        !model && (busy ? hint('loading') : row(feedback('connection'), btn('retry', () => perform('view')))),
        instances.filter(item => (item.warning || item.creationPending) && item.uuid !== model.uuid).map(item =>
          h('div', { key: item.uuid, className: 'row between', role: 'alert' },
            h('span', { className: 'danger' }, [item.uuid, item.gpu, item.creationPending && t('createPending'),
              item.warning && t(item.warning)].filter(Boolean).join(' · ')),
            btn('inspect', () => perform('select', { uuid: item.uuid }, 'switched'), '', !!edit))),
        model?.instances && h('section', null,
          head('connection', h('small', { className: configured ? 'good' : '' }, t(configured ? 'saved' : 'empty'))),
          (!configured || edit) ? h('form', { onSubmit: save, autoComplete: 'off' },
            edit === 'add' && hint('adding'),
            edit === 'edit' && readers.length > 0 && hint('tokenReaders'),
            field('name', { type: 'text', value: name, maxLength: 60, onChange: e => setName(e.target.value), placeholder: t('nameHint') }),
            field('uuid', { type: 'text', value: uuid, required: true, readOnly: edit === 'edit', spellCheck: false, autoCapitalize: 'off', maxLength: 64, onChange: e => setUuid(e.target.value), placeholder: t('example') }),
            field('token', { ref: token, type: 'password', autoComplete: 'new-password', required: !configured, maxLength: 8192, placeholder: t(configured ? 'keep' : 'tokenHint'), spellCheck: false }),
            hint('hint'), row(h('button', { type: 'submit', disabled: busy, className: 'main' }, t('save')),
              configured && btn('cancel', () => { setUuid(model.uuid); setEdit(false); setNotice(null); }),
              h('a', { href: 'https://docs.autodl.com/api/instance_pro_api', target: '_blank', rel: 'noopener noreferrer' }, t('docs')))) :
            h(React.Fragment, null,
              h('label', null, t('selected'), h('select', { value: model.uuid, disabled: busy || instances.length < 2,
                onChange: e => perform('select', { uuid: e.target.value }, 'switched') },
                instances.map(item => h('option', { key: item.uuid, value: item.uuid },
                   [item.warning && t('warning'), item.creationPending && t('createPending'), item.uuid, item.running && t('managed'), item.authorized && t('permitted'),
                    item.name, item.gpu].filter(Boolean).join(' · '))))),
              row(btn('add', () => beginEdit(true), 'main'),
                 btn('edit', () => beginEdit(false), '', locked), btn('clear', remove, 'danger', locked)),
              locked && hint(phase === 'armed' || phase === 'pending' ? 'creationLock' : 'locked')),
          feedback('connection')),
        configured && !edit && model.readers && h(Overview, {
          t, instances, target: model.uuid, busy,
          onInspect: id => perform('select', { uuid: id }, 'switched'),
          rows: overview, onQuery: checkAll,
        }),
        configured && !edit && h('section', null,
          head('device', btn('refresh', () => perform('status', {}, 'checked'))),
          row(h('strong', { className: status === 'running' ? 'good' : '' }, t(status)),
            snapshot?.gpu && h('span', null, snapshot.gpu, snapshot.gpuCount ? ` × ${snapshot.gpuCount}` : ''), snapshot?.region,
            snapshot && h('small', null, t('updated', { time: new Date(snapshot.time).toLocaleTimeString() }))),
          model.warning && h('p', { role: 'alert', className: 'danger' }, t(model.warning)),
          run?.checkingPrice && h('p', { className: 'note', role: 'status' }, t('checkingPrice')),
          !run && status === 'running' && hint('external'),
          command && h('code', null, command), status === 'running' && !run?.checkingPrice && hint(command ? 'ssh' : 'sshMissing'),
          !run && usage?.end && usage.reason !== 'differentBoot' && hint('confirmedOff', { time: stamp(usage.end) }),
          (run || status === 'running') && row(btn(retryStop ? 'retryStop' : participants.length ? 'forceStop' : 'stop', stop, 'danger', !!run?.reason && !retryStop), command && btn('copy', async () => {
            try { await navigator.clipboard.writeText(command); message('copied'); } catch { message('UNAVAILABLE', true); }
          })), feedback('device')),
        creationSection(),
        configured && !edit && model.readers && h('section', null,
          head('readTitle'), hint('readHint'),
          readers.length > 0 && h('ul', { className: 'people' }, readers.map(r =>
            h('li', { className: 'row between', key: r.session }, person(r.session),
              h('small', null, t('readUntil', { time: stamp(r.until) })),
              h('button', { type: 'button', disabled: busy, 'aria-label': `${t('denyStatus')} · ${identity(r.session)}`,
                onClick: () => perform('denyStatus', { session: r.session }, 'readRemoved') }, t('denyStatus'))))),
          !session ? hint('noSession') : !readers.some(r => r.session === session.id) && !grantees.includes(session.id) &&
            row(btn('allowStatus', grantRead), hint('session', { name: sessionName(session.id) })), feedback('read')),
        configured && !edit && !run?.checkingPrice && (!run || grant) && h('section', null,
          head('power', h('small', null, t(grant?.mode === 'multiple' ? 'multiple' : grant ? 'authorized' : 'off'))),
          grant ? h(React.Fragment, null,
            h('p', { className: 'note' }, summary(grant)),
            grant.mode === 'multiple' && meter(grant),
            !run && grant.canStart === false && hint('exhausted'),
            !run && grant.canStart && grant.starts > 0 && status !== 'running' && hint('allowNext'),
            h('strong', null, t('grantees', { count: grantees.length })),
            h('ul', { className: 'people' }, grantees.map(id => h('li', { className: 'row between', key: id },
              person(id), h('button', { type: 'button', disabled: busy, onClick: () => revoke(id),
                'aria-label': `${t('revokeOne')} · ${identity(id)}` }, t('revokeOne'))))),
            grant.canShare && (session ? !grantees.includes(session.id) && hint('session', { name: sessionName(session.id) }) : hint('noSession')),
            row(grant.canShare && session && !grantees.includes(session.id) && btn('share', share, 'main'),
              grantees.length > 0 && btn('revokeAll', () => revoke(), 'danger')),
            run && hint('leaveNote'), grant.canShare && grantees.includes(session?.id) && hint('shareNote'),
            hint(grantRule), hint('joinNote'),
            h('details', null, h('summary', null, t('rules')), hint('multiNote'), hint('armNote'), hint('caution'))) :
            h(React.Fragment, null, hint('limits'),
              quote ? h(React.Fragment, null,
                row(h('strong', null, t('quote', { price: quote })),
                  (count !== 1 || Number(rate) !== quote) && btn('applyQuote', () => enterRate(quote)),
                  cardTotal && cardTotal <= 10000 && btn('perCard', () => enterRate(cardTotal), '', false, { count, total: cardTotal })),
                count !== 1 && hint('checkQuote')) : !busy && hint(snapshot ? 'noQuote' : 'pendingQuote'),
              (!quote || count !== 1) && model.defaults?.rate && hint('priorRate', { rate: model.defaults.rate }),
              h('div', { className: 'grid' },
              field('rate', { type: 'number', step: '0.001', min: .01, max: 10000, value: rate, onChange: e => enterRate(e.target.value) }),
              field('budget', { type: 'number', step: '0.01', min: .01, max: 10000, value: budget, onChange: e => setBudget(e.target.value) })),
              field('until', { type: 'datetime-local', value: until, onChange: e => setUntil(e.target.value) }),
              hint('caution'), h('p', null, session ? t('session', { name: sessionName(session.id) }) : t('noSession')),
              hint('shareNote'), hint('multiNote'),
              row(model.supportsMultiple && btn('armMultiple', () => power('armMultiple'), 'main', !session),
                btn('arm', () => power('arm'), '', !session), btn('start', () => power('start')))),
          feedback('power')),
        usage && !edit && h('section', null, head(run ? 'live' : 'previous'),
          !usage.checkingPrice && Number.isFinite(usage.estimatedYuan) &&
            h('p', null, t('elapsed', { mins: Math.ceil(usage.seconds / 60), cost: usage.estimatedYuan.toFixed(2), budget: usage.budget })),
          !run && (usage.checkingPrice || !Number.isFinite(usage.estimatedYuan)) && hint('noEstimate', { mins: Math.ceil(usage.seconds / 60) }),
          model.created && run && !run.checkingPrice && hint('newGpuBudget'),
          run && hint(run.reason ? 'stoppingNow' : 'shutdown', { time: stamp(run.deadline) }),
          !usage.checkingPrice && !grant && usage.cumulative && meter(usage.cumulative),
          run?.source === 'agent' && participants.length > 0 && h(React.Fragment, null,
            h('strong', null, t('participants', { count: participants.length })),
            h('ul', { className: 'people' }, participants.map(({ session: id, jobId, bindBy }) => h('li', { key: id },
              person(id), !grantees.includes(id) && hint('monitoring'),
              jobId ? hint('watch', { job: jobId }) : !run.reason && (bindBy ? h(Countdown, { t, bindBy }) : hint('noJob'))))),
            !run.reason && hint('armNote')),
          usage.reason === 'unbound' && hint('unbound'),
          usage.reason === 'differentBoot' && h('p', { className: 'danger' }, t('changed'))));
    }
    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(ns, { en, zh }), 'AutoDL: languages');
        const t = ctx.locale.bind(ns);
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: ns, order: 38, label: () => t('nav'), locale: ns,
        }, Panel));
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon', id: ns, order: 38,
        }, Icon));
      },
    };
  },
});
