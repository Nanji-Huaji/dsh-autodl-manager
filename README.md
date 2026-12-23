# AutoDL Manager for DeepSeek Harness

在 DSH 的「设置 → AutoDL」管理多台 AutoDL Pro 实例。你可以只允许某个会话查询状态，也可以给它运行预算，授权开机、共享现有任务环境，或创建一台新的单卡实例。安装插件本身不会下单。

**预算是估算，不是平台扣费上限。** 新机创建后才会核价。自动关机依赖 DSH 主机在线和 AutoDL API 可用。关机不等于释放，系统盘仍计费。请在控制台确认关机，备份后自行释放不再使用的实例。

## 安装

适用于 DSH `^0.3.0-rc.4`。在「插件 → 发现」中添加下面的独立索引，搜索 `AutoDL`，核对来源和版本后安装。若未启用自定义索引，可使用下方命令。

```text
https://raw.githubusercontent.com/Nanji-Huaji/dsh-autodl-manager/main/index.json
```

也可直接安装固定版本的 [GitHub Release](https://github.com/Nanji-Huaji/dsh-autodl-manager/releases/tag/v1.5.0) 安装包：

```sh
dsh plugin add https://github.com/Nanji-Huaji/dsh-autodl-manager/releases/download/v1.5.0/dsh-autodl-manager-1.5.0.tgz
```

只选一种安装方式。不要在同一个配置中同时启用本地开发副本和发行版。切换版本或停用插件前，请先核对并关闭托管任务，避免中断关机监控。

## 第一次使用

1. 准备具有 [AutoDL Pro API](https://docs.autodl.com/api/instance_pro_api) 权限的账号和已有 Pro 实例。只在设置页填写开发者令牌和实例 UUID。请勿把令牌、SSH 私钥或密码贴入对话、截图或 Issue。
2. 保存后刷新状态。若只想检查机器是否空闲，授权当前会话查询 24 小时即可。这不会授予开关机、SSH 或创建权限。
3. 若要执行任务，选择已有实例的开机授权，或在「授权 Agent 创建新实例」中输入人民币预算并确认。创建授权使用所选实例的账号，不会给会话该实例的启停权限。每笔授权在 24 小时内限用一次，使用前可撤销。
4. 准备好代码与 SSH 认证，再让 Agent 开始。新机采用按量单卡、公共 PyTorch 2.8 / CUDA 12.8 镜像，不扩盘。核价并确认启动后，工具返回 SSH 主机、端口、用户名及连接命令，**不提供登录密码或密钥**。

例如：「用本次授权创建适合任务的单卡实例。先确认 SSH 可用，再绑定运行到结果保存结束的 DSH 后台任务。任务完成或遇到阻塞时及时关机，并核对状态。创建结果不确定时不要重试。」

## 费用和权限

- 新机从预算中预留 ¥0.20 用于运行期间的系统盘费用，按折后报价估算时长，至少提前两分钟尝试关机。核价失败、预算不足或创建提交后最多十分钟内未绑定任务时也会尝试关机。实际费用以 [AutoDL 账单](https://docs.autodl.com/guide/expense/price) 为准。已有多卡实例请核对整机小时费率。
- 同一实例上的会话共用 GPU、SSH 环境、预算和截止时间，没有隔离。各自绑定自己的任务，最后一个参与者退出时才请求关机；截止时间和用户手动关机优先。同一会话有多台实例时请指定 UUID。
- 如果创建结果不确定，不要再次下单。设置页会显示创建标记，插件尝试按标记找回并关机。若无法匹配、启动记录不明、主机断线或关机失败，请立即到 AutoDL 控制台核对并手动处理。只有确认未创建或已关机后才能清除待核对记录。
- 插件使用 DSH 凭据服务保存账号连接信息和托管记录。带开发者令牌的请求仅发送至 `https://api.autodl.com`，不跟随重定向。工具不接受自定义 API 地址、镜像、启动命令或令牌。会话授权限制的是插件工具，不是对具有本机文件或命令访问权限的 Agent 的系统级隔离。

## Agent tools

| Tool | Purpose |
| --- | --- |
| `autodl_status` | Check one permitted instance or use `all: true` for power states. |
| `autodl_create` | Inspect grants with no arguments. Pass `grant_id` and `spec` to create **one paid GPU**. Never retry an uncertain order. |
| `autodl_start` | Start an authorized existing instance or join a shared run. Do not start a newly created instance again. |
| `autodl_ssh` | Read the verified endpoint and SSH command. Authentication is separate. |
| `autodl_watch` | Bind an owned foreground workload running as a DSH job before `run.bindBy`. Do not bind a detached launcher. |
| `autodl_usage` | Read estimates and deadlines, not invoices. |
| `autodl_stop` | Leave the run, then verify shutdown when the last participant leaves. |

This independent community plugin is not affiliated with AutoDL or DeepSeek. Pricing is verified **after** creation. Budgets are estimates; keep DSH online and confirm shutdown in AutoDL. Stopped disks still incur charges. Back up data and release unused instances yourself.

## Development

The repository contains the runnable JavaScript bundle. No build or install scripts are required. Run the offline tests with Node.js 24:

```sh
node --test test/*.test.js
```

Tests use synthetic credentials, mock provider responses and an in-memory store. No real GPU is needed. Licensed under MIT.
