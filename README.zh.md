# dsh-task-center（任务中心）

Use the WebServer-admitted owner Peer supplied to the route handler; do not re-enter scoped Connection authentication. Reproduce the real-token Cookie E2E using DSH_CORE_ROOT, TC_ROOT and FTS_ROOT with the committed admitted-cookie.e2e.ts. Version 0.2.14 missed the strict consumer dependency boundary; this patch verifies actual Cookie exchange and HTTP routes.

Core 0.2.3 兼容：cron 与任务中心 HTTP 防护复用 Connection 的来源与身份准入，只接受存活的 owner。保留旧核心请求拒绝接口；未知或失败的准入一律拒绝。无需新增调度器或修改监听。

<img src="icon.svg" width="56" height="56" alt="任务中心图标" align="right" />

**`0.3.1` 当前版** DeepSeek Harness (DSH) 标准插件包：**任务看板宿主半**（吸收自 `@linxin666/dsh-client-ui-task-board` `0.4.15`）、**任务主管（Supervisor）**、**脚本定时调度（Cron）**、**托管通知（Managed Notifications）** 与 **TaskNotes 桥**合并为一个仓库、一行 bundle 声明。右栏「任务审阅」集中展示待处理事项、交付清单和巡检建议；右上「会话面板」的「任务清单」分栏只列出当前对话派发到工作区的任务名称与状态。Obsidian 中的 `?session=<id>` 链接仍可打开原会话。

[English](README.md)

## 独立智能体派发（A2A 1.0）

本包额外提供 `dsh-task-center/dispatch` 宿主入口，可独立于任务中心 bundle 加载。`dispatch_agent` 可查询设备与模型路线、提交任务、按 ID 查询进度并请求取消。提交时即保存派发回执，执行设备记录原生会话与请求身份，结果回报持久送达原发起会话。任务审阅订阅派发服务的只读状态。配置、故障恢复与验收说明见[独立派发指南](docs/agent-dispatch.md)。

站点所有者可以绑定微信、企业微信和飞书私聊，向指定的本机项目交办任务，在原会话补充要求。私聊管家默认关闭，启用前请查看[绑定、通知和数据保留说明](docs/agent-dispatch.md#私聊管家)。

## 先看图

<p align="center"><img src="docs/architecture.svg" alt="dsh-task-center 架构图" width="100%" /></p>

架构图源文件：[``docs/architecture.puml``](docs/architecture.puml)。发布与同步路径见 [``docs/release-flow.svg``](docs/release-flow.svg)，对应 PlantUML 源文件为 [``docs/release-flow.puml``](docs/release-flow.puml)。

## 0.2.4 当前变更

- 移除对话输入区底部「新建会话继续」按钮及对应 dock 注入。
- 保留 `dsh-session-links-navigation` 会话深链导航。

<p align="center"><img src="docs/release-flow.svg" alt="私有 bundle 发布流程图" width="100%" /></p>

## 0.2.0 合并说明

`dsh-task-center` `0.2.0` 吸收了 `@linxin666/dsh-client-ui-task-board` `0.4.15`（位于 `vendor/task-board/`），由单一插件同时提供 `taskBoard` 服务与主管、定时脚本、托管通知能力：

- **唯一插件包**：`dsh-task-center`
- **统一宿主入口**：`lib/index.mts` 在同一次 `apply` 中挂载任务看板宿主（提供 `taskBoard` 服务）、任务主管、脚本定时调度与托管通知 worker。
- 右栏「任务审阅」、会话面板「任务清单」与会话深链共用 `client/index.js`。原看板仍可通过 TaskNotes 桥和任务工具操作。
- **可选 TaskNotes 桥**（`tasknotes`，默认关闭）：TaskNotes 的 Boolean 用户字段 `dsh` 即「交给 DSH」勾选；`tasknotes_scan`/`_import`/`_status` 把勾选变成看板卡片，并把执行态写回笔记的 `dshCard`/`dshState`/`dshSession`/`dshUpdated`。见设计稿。已关联的卡片由定时器启动时，使用最新笔记正文作为会话消息和 `/goal` 目标。正文为空或读取失败时，该次执行会记录失败原因。
- **单行配置声明**：`cordis.patch.yml` 仅保留 `dsh-task-center` 一行，不再单独挂载 `ui-task-board`。

## TypeScript 源码与构建

宿主模块在 `lib/**/*.mts` 与 `modules/**/*.mts`，由 `pnpm build:host`（`tsc -p tsconfig.build.json`）逐文件 emit 出提交在仓库里的同名 `*.mjs`，因此 git/压缩包安装都不需要构建步骤。嵌入看板的宿主半由 `node scripts/build-vendor.ts` 重建（`--check` 逐字节比对）。浏览器半 `client/index.js` 是手写 JavaScript，不经过构建链（`node scripts/verify-bundle.ts` 校验浏览器入口）。测试与开发脚本为 `.ts`，在 Node 24+ 上直接运行（类型擦除）。

```sh
pnpm -s run typecheck   # lib/modules .mts
pnpm -s run build       # 宿主 emit
pnpm -s test            # 先 build:host，再跑完整 node --test
pnpm -s run verify      # vendor --check、看板回放、bundle 校验
```

## 网络传输

看板状态支持强 ETag 与无响应体的条件 304。看板 SSE 发送 revision 与变化 ID；可证明连续的增量更新客户端镜像，未知基点则回退到条件整读。主管状态和面板默认返回回执摘要；显式记录及详情请求保留完整数据。紧凑任务中心布局与已评审的看板 toolbar 均保留在源码，构建统一生成 vendor JavaScript、map、声明及合并客户端。详见[验证与源码归属](docs/network-transport-validation.md)。本次源码移植不发布或部署；0.2.13 候选需要完整 core 0.2.3 peers，并另做安装闭包验证。

## 功能

- **任务看板（`vendor/task-board`）**
  - Host 权威多列看板（`backlog` / `todo` / `running` / `done` / `failed`），由 v2 账本持久化驱动。
  - 支持子任务树（深度 `1..3` 可配）、工作区/预设/权限/模型钉住、高权限人工确认门禁、AI 解析建卡、附件上传、交接包与冻结快照、`/goal` 多轮执行与验收门禁、卡片级 cron/一次性定时以及可选空闲防休眠。
- **任务主管（`modules/supervisor`）**
  - 自动跟踪看板执行，并在完成、失败或取消后向发起主管会话排队回报（`[任务自动回报]`）。
  - 支持向运行中或已结束的看板任务原会话追加要求（`supervisor_follow_up`）。
  - 跨设备 DSH 会话管理（`supervisor_remote`）与本机会话轮询采样。
  - 持久多任务协调（`supervisor_coordination`）：任务依赖、写范围占用、检查点、只读对账与产物验收。
  - 在右栏「任务审阅」打开原对话、答复问题、验收已登记的交付项或安排只读巡检。
- **脚本定时调度（`modules/cron`）**
  - 纯 Node 实现的 5 段 cron 与一次性脚本调度器（argv 直接执行，不经 shell）。
  - 支持按任务配置 IANA 时区、防重入锁、标准输出/错误日志捕获，以及 `/plugins/dsh-cron/state`、`/plugins/dsh-cron/action` 接口。
- **托管通知（`modules/notifications`）**
  - 托管通知 worker（`dsh_card_notify.py`）结合看板快照、路由配置与会话日志发送用户通知，支持送达状态查询与重试（`/plugins/dsh-task-center/notifications`）。

## 安装

本仓库是标准 DSH bundle（含 `dsh.bundle.patch` 与 `dsh.manifestVersion: 1`）。可在 Web **插件** 页面或命令行安装，在 `dsh.profile.bundles` 中占一行：

```bash
dsh plugin add git+ssh://git@gitea/zzl/dsh-task-center.git
```

或在 profile 的 `bundles` / `cordis.patch.yml` 中配置单行 `dsh-task-center`：

```yaml
- insert:
    - id: dsh-task-center
      name: dsh-task-center
```

> **从 `0.1.x` + `@linxin666/dsh-client-ui-task-board` 升级注意：**
> 启用 `0.2.x` 前，必须从 `cordis.patch.yml` 和 `dsh.profile.bundles` 中删除单独的 `ui-task-board` / `@linxin666/dsh-client-ui-task-board` 条目；否则两个入口会重复注册 `taskBoard` 服务与客户端模块，导致启动失败。

## 配置

宿主配置位于 `cordis.patch.yml` 中 `dsh-task-center` 条目的 `config` 下（代码默认按 `DSH_HOME` 推导，以下为 NAS 生产站点路径配置示例）：

```yaml
- insert:
    - id: dsh-task-center
      name: dsh-task-center
      config:
        supervisor:
          settingsFile: /data/dsh/supervisor/settings.json
          statePath: /data/dsh/supervisor/notifications.json
          deviceName: NAS
          pollMs: 3000
          remoteWaitMs: 60000
          remoteIdleMs: 60000
        cron:
          dir: /data/dsh/cron
        notifications:
          enabled: true
          routesFile: /data/dsh/cron/notify-routes.json
          statePath: /data/dsh/cron/state/card-notify.json
          sessionRoot: /data/dsh/sessions
          pollMs: 3000
          timeoutMs: 180000
```

| 配置段 | 字段 | 说明 |
|---|---|---|
| `supervisor` | `settingsFile` | 主管设备与 ntfy 推送配置文件路径 |
| `supervisor` | `statePath` | 通知发件箱状态文件（`followups.json` 与 `coordination.json` 默认同目录） |
| `supervisor` | `deviceName`, `pollMs`, `localListMs`, `localListTimeoutMs`, `remoteWaitMs`, `remoteIdleMs`, `probeTimeoutMs` | 本机/远端设备轮询与超时参数 |
| `cron` | `dir`, `pollMs` | 脚本定时目录（支持 `DSH_CRON_DIR` / `$DSH_HOME/cron`）与扫描周期 |
| `notifications` | `enabled`, `routesFile`, `statePath`, `sessionRoot`, `pollMs`, `timeoutMs`, `pythonBinary`, `dryRun` | 托管通知路由文件、状态文件、会话根目录及执行参数 |

### 设备在线判定与分层超时

设备列表把“在线”和“会话列表”分开：

- `ping` 只验证 SSH 与远端 DSH 回环 cookie 交换，不枚举会话。
- `online` 仅由 `ping` 决定。`session/list` 失败或超时仍保持 `online: true`，带 `sessionsAvailable: false` 与有界的 `listError {code, message, at}`，并保留 `lastSuccessfulListAt` 与上次会话数作为过期数据（`sessionsStale: true`）。
- SSH 或 bootstrap 凭据失败单独报 `status: "auth-failed"`，不再笼统算离线。
- 超时分层：`remoteTimeoutMs`（5-45s，默认 25s）约束 `prompt`、`history`、`status`、`create`、`wait` 等交互动作；`remotePingTimeoutMs`（6-8s，默认 7s）约束探针；`remoteListTimeoutMs`（50-180s，默认 60s）约束 `session/list`，而 helper 自身给该调用 45s，外层不得低于此契约。
- 按设备探活退避：可达设备复用系统 ControlMaster socket；不可达设备建不起 master，每次探活都是全新 SSH 握手，因此连续失败后按 30s→60s→120s→300s→600s 冷却（停在 600s 重复），冷却期内不再发起 SSH、只回放上次错误（`probeCooldown` 给出重试时刻与剩余时间），一次成功立即回到正常轮询节奏。阶梯可用 `remoteProbeBackoffMs`（`settings.json` 或 supervisor 配置）覆盖；同一设备同一时刻只允许一个探活在途。
- 派发的 prompt 与追加要求文本经过纯函数扫描：已加载的凭据值与不透明 bearer-like 串会脱敏，未替换的 `{{NAME}}` 占位符直接拒绝；只记录类型与位置，不记录值。

## 数据位置

升级后既有磁盘数据原地保留，无需迁移（默认基于 `$DSH_HOME`，NAS 上为 `/data/dsh`）：

| 模块 | 数据目录 | 核心文件 |
|---|---|---|
| 任务看板 | `/data/dsh/task-board/`（`$DSH_HOME/task-board/`） | `ledger-v2.json`、`ledger-v2.lock` |
| 任务主管 | `/data/dsh/supervisor/`（`$DSH_HOME/supervisor/`） | `settings.json`、`notifications.json`、`followups.json`、`coordination.json` |
| 脚本定时与托管通知 | `/data/dsh/cron/`（`$DSH_HOME/cron/`） | `jobs.json`、`state.json`、`runs.jsonl`、`runs/<id>-<ts>.log`、`locks/<id>.lock`、`notify-routes.json`、`state/card-notify.json` |

## 工具清单

以下看板与主管工具包括原有 13 个工具和新增的 `supervisor_review`。

### 任务看板工具（`task_board_*`，8 个）

1. `task_board_list` — 列出并筛选看板卡片，返回看板摘要（revision、时区、子任务深度上限、会话默认权限）。
2. `task_board_get` — 读取单张卡片的完整信息、Prompt、标签、父子链接、执行目标、定时规则、权限门状态与最近 10 次执行记录。
3. `task_board_create` — 创建根任务或子任务（传入 `parentId`），落入 `todo` 列。
4. `task_board_update` — 修改标题、描述、Prompt、标签与执行目标。
5. `task_board_set_parent` — 挂载或解除父子任务关系。
6. `task_board_run` — 立即执行或重跑已结算卡片（受高权限人工确认门禁约束）。
7. `task_board_manage` — 移动列、归档/恢复/删除、强制结算卡住的运行中任务、重置验收异常计数，或 `record-external-outcome` 登记外部执行结论。
8. `task_board_schedule` — 配置 5 段 cron 循环调度（可选 `maxRuns`、IANA `timeZone`）或指定时间戳 `at` 的一次性计划。

### 任务主管工具（`supervisor_*`，最多 6 个）

1. `supervisor_status` — 查询本机任务、已配置远端设备会话状态、本机会话观测、协调摘要与自动通知送达状态。
2. `supervisor_follow_up` — 向看板任务的原执行会话追加要求（运行中排队等待当前轮结束，已结束则原地续跑）。
3. `supervisor_notification_retry` — 对明确失败的 `chat` 或 `push` 投递发起重试。
4. `supervisor_coordination` — 登记任务、依赖、优先级与写范围占用，查询 ready 与设备建议，绑定执行、记录检查点、只读对账并验收产物文件；`supervise` 按冲突、停滞或方向偏离暂停任务并把需改正项交回原主管会话，`resume` 由原主管恢复。
5. `supervisor_remote` — 操作已配置远端设备上的 DSH 会话（`list`、`create`、`history`、`prompt`、`cancel`；配置了 `settings.remoteMachines` 时注册）。
6. `supervisor_review` 仅允许当前看板执行会话为本任务登记事项或现场检查结果。

### 协调监管

主管在 `supervisor_coordination` 中登记任务的写范围、依赖与检查点后，可用 `supervise` 检查运行中的任务。写范围冲突（活动任务的写入范围重叠，或检查点产物落入其他活动任务范围）、停滞（运行中任务超过 `stallMs` 没有新检查点，默认 30 分钟）和方向偏离（检查点产物超出自身写入范围与验收产物，或主管显式报告偏离）会暂停相关任务，记录冻结时的检查点、回滚到的上一检查点和需改正项；暂停后的任务拒绝继续写检查点、验收或释放写占用。结论交给登记任务的原主管会话：调用方不是原主管时投递到原会话并返回送达状态，否则在调用结果中返回（`caller_handles`）。原主管用 `resume` 恢复后继续。监管只按任务状态判断，不做逐进程归因。

### 任务审阅

打开右栏「任务审阅」，点击「刷新」获取最新报告。收件箱按待我决定、等外部结果和待复查分类。已读的问题仍置顶。答复仅追加到原任务，两台设备同时提交时只入队一次。

右上「会话面板」另有只读「任务清单」分栏：只列出当前对话派发到 Git 仓库工作区的任务卡，保持父子缩进，每行只显示任务名称和状态。点击有执行会话的行可打开对应会话；当前对话没有任务时分栏自动隐藏。调研、整理、咨询等不涉及 Git 编码的工作由当前对话直接派子智能体，显示在已有「子智能体」分栏，不在任务清单里。

让执行会话按项目和设备分别用 `kind=check` 登记运行版本、目标版本、检查结果和带时间的证据。清单只汇总已登记项，现场数据由执行会话采集。检查失败、版本未知或不符都会阻止整体验收。单项复查保留其他行。验收仅记录清单状态，不改变看板执行结果。

巡检默认关闭。选择一组设备和项目，按宿主时区设置每日时间。到点只读取启用后收到的新报告，保留最近 12 条，不远程探测或修改项目。同一运行版本和目标版本连续两次出现相同错误时合并为一条建议。创建只读跟进任务后，连续失败的提醒仍然可见，同一错误持续期间无法重复建卡。待办不会自动派发。选择「仅忽略此错误」只会停止提醒这两个版本下的同一错误。「忽略此版本」会隐藏该运行版本的所有错误，旧版保存的忽略记录仍按整个运行版本生效。暂停期间不收集新报告，切换范围会重置历史和忽略列表。

## 回滚

验证 `0.2.4` 期间请保留旧版 `@linxin666/dsh-client-ui-task-board` 与 `0.1.2` 归档包：

1. 卸载当前 bundle：`plugin_manager remove_bundle dsh-task-center`（或从 profile bundles 中移除 `dsh-task-center`）。
2. 装回 `0.1.2` 版 `dsh-task-center` 归档包并恢复 `@linxin666/dsh-client-ui-task-board`（`ui-task-board`）条目。
3. **不要**删除或改动 `/data/dsh/task-board`、`/data/dsh/supervisor`、`/data/dsh/cron` 数据目录，底层账本与状态完全兼容。

## 许可与致谢

- `dsh-task-center` 打包、主管、脚本定时、托管通知与统一面板代码：[MITNC-1.0](LICENSE) © zzl。
- 吸收的任务看板代码（`vendor/task-board/`，源自 `@linxin666/dsh-client-ui-task-board@0.4.15`）：Apache-2.0 许可，详见 [NOTICE.md](NOTICE.md) 与 [`vendor/task-board/LICENSE`](vendor/task-board/LICENSE)。
