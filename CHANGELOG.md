# Changelog

## Unreleased

- 右上「会话面板」新增只读「任务清单」分栏，只列出当前对话派发到工作区的任务，每行显示任务名称和状态；点一行可打开执行会话，没有任务的对话不显示该分栏。
- 任务自动回报提示主管先核对实际结果；能继续的任务直接修复、追加或恢复推进，不再只报告后停在半路。
- 私聊管家不再自动选顾问或读取顾问资料：建议与咨询消息回到当前私聊的数字主管会话作答。各私聊入口共用同一任务账本，任务记录来源渠道；`/new` 只影响当前私聊。
- 任务主管可按写范围冲突、长时间无检查点或方向偏离暂停协调中的任务，记录检查点、回滚位置与需改正项，并交给原主管会话统筹处理；原主管恢复后可继续。
- 重试派发时按任务内容比对原回执，允许 JSON 字段顺序变化。
- 新增独立 A2A 1.0 智能体派发入口。任务中心停用时仍可提交跨设备任务、查询真实执行进度并接收原会话回报。
- 任务审阅可查看独立派发记录、回报状态与产物摘要。旧远端执行重连时按原任务身份对账，失联和宿主重启不会产生新的失败或取消结果。
- Read the current Host model catalog for task acceptance. An open execution that could not resolve its inherited judge at launch can resolve it on its next acceptance attempt and continue using its existing evidence.
- Dispatch plain-turn device cards through the supervisor bridge and record their result and device link. Reject execution settings that the remote bridge cannot honor before creating a session.

## 0.3.6 — 2026-12-09

- 支持实例通过 `DSH_LEGACY_WORKSPACE_ROOT` 指定旧工作区根目录，以 `DSH_WEB_URL` 提供通知链接默认地址。保留原有未配置行为，通知路由的 `webUrl` 仍优先。
- 兼容 DSH 0.2.3-alpha.5 的运行时依赖，更新 TaskNotes 工具的通用示例，并将本地依赖链接移出版本管理。

## 0.3.5 — 2026-12-08

### 新增

- **看板执行会话绑定源对话**：建卡时把动作发起者（agent 会话，或浏览器提交的当前会话）盖成卡片
  `sourceSessionId`；派发新会话时把它作为 `parentSessionId` 连同 `origin: 'task'` 传给 `session/create`，
  于是 DSH 侧栏可以把这次执行缩进挂在源对话下（默认折叠）。没有源会话的卡片（cron、导入、扩展 provider）
  依次回落到「谁点的运行」，两者都没有时仍是普通顶层会话。
- 兼容：老 Host 的 `session/create` 只读已知字段，会忽略这两个值——卡片照常运行，只是仍列在顶层，
  不会因为插件先行升级而失败。
- 持久化：`sourceSessionId` 与其他目标 id 一样修复（空白或非字符串即清空），卡片与执行历史格式不变。

### 门禁

- `verify` 23/23 PASS；`pnpm test` 与基线同项失败（既有环境失败，与本次改动无关）。


## 0.3.4 — 2026-12-08

### 修复

- **启动/恢复补跑 30 分钟内到期的定时卡**（自 0.2.27 移植回 0.3.x）：`recoverSchedule()` 对停摆期间到期的发生
  一律 `skipMissed`，一次短重启就会整次丢掉（2026-12-05 09:00 的 AiiDA 与理财卡因此丢失）。现在
  `CATCH_UP_WINDOW_MS`（30 分钟）内的到期项会延迟启动，更旧的仍按「missed 不重放」处理；run budget 与下一目标
  仍由 ledger 负责。0.3.x 重建时漏掉了 0.2.27 的这处修复，本次补回。
- 门禁：`verify` 23/23 PASS；`pnpm test` 与基线同项失败（10 个既有环境失败，`ctx.inject is not a function`，与本次改动无关）。


## 0.3.1 — 2026-12-08

### 新增

- **恢复「会话深链导航」（客户端半）**：新增 `client/index.js`（手写 JS，无构建链，未恢复任何面板），
  启动时按 `?session=`/`?sessionId=` → 登录代理种的一次性 `dsh-session-target` cookie 取目标 id，
  两个列表（sessions/workspaces）就绪后 `uiWorkspace.openSession(id)`，随后 `history.replaceState` 把 URL 清成 `/`。
  cookie 读到即用 `Max-Age=0` 清掉；目标缺失/已归档/打开失败只写一条 console 警告并留在当前会话，不渲染状态面板。
  模块 id 沿用 `dsh-session-links-navigation`，同一脚本另注册 boot 图要求的包 id `dsh-task-center`。
- `package.json`：`dsh.client`（`platform: web`、`immediately: true`、`inject` 会话/工作区/布局四个包）、
  `exports["./client"]`、`files: client`；`pnpm test` 增加 `test/*.test.ts`。
- 单测 `test/session-links.test.ts` 14 项：`node:vm` 直接执行打包后的 `client/index.js`，覆盖 route 解析、
  cookie 消费（含重复/畸形/受限 storage）、URL 清理、就绪后打开与 apply 的启动导航（query 优先、cookie 兜底、无效链接）。
- 门禁改口径：`verify-bundle` 的 `client.removed` 换成 `client.declared` / `client.deep-link-module` /
  `client.no-removed-ui` / `client.assets-scoped` 四条；`package-bundle` 把 `client/index.js` 列入必检条目。
- 文档：`docs/tasknotes-ui-removal.md` 新增第 8 节，`MERGE-SPEC.md`、`docs/standard-bundle.md`、`README*` 同步
  「无面板、唯一浏览器能力是深链导航」的口径。

### 修复

- **TaskNotes 导入改为工作区 fail-closed**：笔记没写 `dshWorkspace`（或只有空白）时，`tasknotes_import` 直接抛中文错误，
  不建卡、不写笔记；错误文案给出取值路径（`handoff.py workspaces` 或看板卡片上照抄）。
  原因是没钉工作区的卡片在运行期被 `host-runner` 兜底到「最近改动的工作区」，定时卡会漂到用户最近待过的工作区
  （2026-12-08 07:30「每日学习」、08:00「每日复盘」实测跑进 `deepseek-harness`）。已链接笔记的幂等返回不受影响。
- 看板快照不发布工作区清单，导入期因此不校验 id 是否存在；写错 id 的卡片在运行期以 `workspace not found: <id>` 拒绝启动。
- 单测 +3（bridge 29 项、tasknotes 31 项全过）：无字段/空白拒绝且 `board.apply` 未被调用、合法 id 透传、幂等不受影响。
- 文档：`docs/tasknotes-bridge.md` 第 8 节与 `docs/tasknotes-ui-removal.md` 参数表同步口径。


## 0.3.0 — 2026-12-05

### 变更（破坏性）

- **host-only**：删除 `client/**`、`scripts/build-client.ts`、`scripts/check-client-asset.ts`、`tsconfig.client*.json`、
  厂商看板客户端（`vendor/task-board/src/client`、`lib/client.js`、`lib/types/client`）与相关断言；插件不再提供任务面板、
  看板与侧栏入口。展示与操作交给 Obsidian TaskNotes（配合 0.2.25 的执行参数字段与 A1′ 权限门）。
- `package.json` 去掉 client 相关 exports/files/scripts/devDeps（react、react-dom、@types/react、lightningcss、marked）；
  `scripts/build-vendor.ts` 只构建宿主 bundle 与三个声明（lightningcss/marked 不再需要）。
- 宿主侧移除仅供 UI 使用的路由：`/plugins/dsh-task-center/panel`、`/plugins/dsh-scheduled-mark/ids`；
  `verify-bundle` 用 `client.removed` 检查（client 目录/`dsh.client`/`./client` 导出必须都不存在），版本放行 0.2.x/0.3.x。
- 门禁：259 项测试 250 过（9 项既有环境失败）、verify 20/20、pack 通过（0.3.0 包不含 client）。


## 0.2.26 — 2026-12-05

### 变更

- **停止加载浏览器 UI**：`package.json` 去掉 `dsh.client`（同时去掉 `exports ./client`），DSH 不再加载任务中心面板、
  看板面板与会话行定时标记。展示交给 Obsidian TaskNotes；DSH 侧只留执行账本、工具与 TaskNotes 桥。
- `client/index.js` 与构建链暂时保留在仓库与包里（便于回滚），0.3.0 再删除；`verify-bundle` 新增
  `client.disabled` 检查，`pkg.exports` 在 host-only 模式下不再要求 `./client`。
- 安装前提：先在 `cordis.patch.yml` 打开 `tasknotes.enabled` 并在 TaskNotes 里加好 Boolean 用户字段 `dsh`，
  否则装上后既没有面板也看不到任务。


## 0.2.25 — 2026-12-05

### 新增

- **TaskNotes 桥执行参数**：笔记可选 `dshWorkspace` / `dshModel` / `dshPermission`，桥读取后透传给卡片；
  缺省仍走看板默认。
- **权限门 A1′**：`dshPermission` 高于看板公布的 `sessionDefaultPermission` 时，`tasknotes_import` 直接拒绝并提示
  “请在对话里让 agent 直接执行”，不建卡不写笔记；未知权限值点名报错。高权限卡不再依赖 GUI 确认。
- 单测 +4（28 项）：覆盖参数透传、高权限拒绝、未知权限、默认继承。


## 0.2.24 — 2026-12-05

### 新增

- **TaskNotes 桥（P1，默认关闭）**：`modules/tasknotes/` 新增只读扫描 + 导入 + 状态投影三层。
  TaskNotes 任务用 Boolean 用户字段 `dsh` 作为交办信号（任务弹窗复选框，桥只读）；
  `tasknotes_import` 经看板动作路径 `apply('create')` 建卡，卡片描述写 `notes:` 回链；
  看板订阅变化后只把执行态写回笔记 frontmatter 的 `dshCard/dshState/dshSession/dshUpdated`
  四个键，写前复核 sha、冲突跳过；`links.json` 为权威映射。
  三个工具：`tasknotes_scan`（含到期候选，只列不导）、`tasknotes_import`（幂等）、`tasknotes_status`。
  配置段 `tasknotes`（`enabled: false` 默认、`vaultPath` 显式、`writeBack`、`candidateDays`）。
  设计与实现清单见 `docs/tasknotes-bridge.md`、`docs/tasknotes-bridge-plan.md`。
- 新增 24 项单测：frontmatter 保字节读写、扫描过滤与候选窗口、映射原子写与损坏恢复、导入幂等、
  写回 CAS/幂等/用户编辑保护、装配注册三工具。


## 0.2.23 — 2026-12-04

### 变更

- **全量 TypeScript 化**：宿主源码改为 `lib/**/*.mts` 与 `modules/**/*.mts`（真实类型，`strict`），由 `tsc -p tsconfig.build.json` 逐文件 emit 出原有 `*.mjs` 运行时文件并提交；`pnpm typecheck` 覆盖宿主与客户端。客户端源码 `client/src/**/*.ts` 由 `scripts/build-client.ts` 先编译再内联成单一 `client/index.js`。测试与开发脚本改为 `.ts`，在 Node 24 上直接运行（类型擦除）。`vendor/task-board` 仍按上游源码用 `scripts/build-vendor.ts` 重建，仅把宿主共享模块（`lib/board-validator`、`modules/cron/auth`）改为 external 引用。
- **构建产物去噪**：不再生成 vendor source map 与声明 map（少 6 个构建产物），`client/index.js` 的 `dsh-scheduled-mark` 段由手工追加改为正式源码 `client/src/scheduled-mark.ts`，构建脚本确定性覆盖全部四个注册。
- **仓库瘦身**：从仓库移除 `docs/{board,host,dependency-repair}-*evidence` 原始证据（约 1.8 MB）、`client/index.js.bak-*` 备份与全部 `*.map`；`verify-bundle` 从 20/22 PASS 恢复为 22/22 PASS。
- 单测 294 项（285 通过，9 项为迁移前既有的真实 Host 集成/回环环境失败，与本版无关）；`verify` 与 `pack` 通过。

## 0.2.22 — 2026-12-02

### 新增

- **受审计的旧路径迁移 action**（`migrate-legacy-paths`）：只对未运行、未归档卡片的 `prompt`/`description`/`tags` 替换三个明确旧绝对前缀（`workspace/state|scheduled|advisors/` → `var/state`、`var/scheduled`、`config/advisors`），按路径边界匹配；`expectedRevision` 与可选逐字段 SHA-256 双重防并发；一次 ledger 原子提交，无内容可迁时不涨 revision；`GET /api/task-board/path-migration/preview` 只读预览、`GET /api/task-board/path-migration/audit` 读字段级审计回执。`executions`、owner、权限、schedule、工作区、模型与历史正文都不动，普通冻结语义仍由既有测试保护。见 `docs/path-migration/README.md`。


## 0.2.21 — 2026-12-01

### 变更

- **定时任务视图回补主分支**：2026-11-30 该视图只写入了部署目录的 `client/src` 与 `client/test`，主分支没有对应源码。本次从部署产物还原 `client/src/client.mjs`、`client/src/translations.mjs`、`client/test/client.test.mjs`，用标准构建流程重建 `client/index.js`；在隔离 worktree 中以 9a2cf69 + 三个还原文件重建，产物与部署的 1066410 字节文件逐字节一致，主分支重新成为唯一可信来源。
- **Agent 预设入口隐藏（随本次发版首次上线）**：0.2.20 起执行设置只保留工作区、权限、模型与思考档位，不再显示 Agent 预设；本次发布包含该改动。
- `client/index.js` 由 `scripts/build-client.mjs` 确定性重建（含 vendor 重建）。


## 0.2.20 — 2026-12-01

### 变更

- **隐藏 Agent 预设入口**（用户 2026-12-01 要求：预设模式只保留一个默认值、前端不展示、用户不需要操心当前模式）：任务看板新建卡片与卡片详情的执行设置不再显示「Agent 预设」，交接摘要与设置页「新建卡片默认值」中的预设项一并移除；执行目标只剩工作区、权限、模型与思考档位。
- 默认模式仍由部署配置决定（本部署只有标准一个预设），卡片不再显示或改动预设；底层 `mode` 字段与已有数据保持不变，历史卡片照常执行。
- 同步更新执行设置提示与设置页说明文案，不再提及 Agent 预设；`client/index.js` 由 `scripts/build-client.mjs` 确定性重建。

## 0.2.19 — 2026-11-30

### 变更

- **看板头部精简**（用户 2026-11-30 要求）：移除「返回会话」按钮与「任务看板」标题，工具组（全部/搜索/标签筛选/筛选任务/新建等）与左侧栏折叠按钮**同一行**，不再另起一行；头部改为 sticky 并去掉面板顶部 padding，窄屏下工具条横向滚动。

## 0.2.18 — 2026-11-29

- Merge the board toolbar into the header row: the back control, the title and every filter/view/create control now share one row at every width, and a narrow panel keeps that row instead of wrapping into three (search line, picker line, actions line). The create action stays on the same row instead of moving to its own line.
- Give each tool an icon form: the label filter, subtask switch, archive view and create action render a 16px glyph on a narrow panel, and the back control drops to its chevron; the wide layout still shows the labels it shows today. The narrow strip never wraps — it scrolls inline with the scrollbar hidden — and every icon-only control keeps its `aria-label` and `title`, so no control loses its name. Hit areas stay at least 32×32 (44px tall on a coarse pointer).
- Collapse the per-column source-group header when there is only one source (the ordinary case): cards render straight into the column instead of under a "本地任务 14 / 收起" row. Two or more sources keep the header, and with it the per-source fold.
- The label panel becomes a bottom sheet on a narrow panel; an anchored dropdown would be clipped by the scrolling strip. It remains the same `<details>` element and the same chips.
- Tighten column density: card gap 8px → 6px, card vertical padding 10px → 8px, source-group gap 8px → 6px; horizontal insets are unchanged so no card gains a line wrap.
- Keep every `data-dsh-part` hook and the existing client asset contract unchanged; the builder is deterministic and injects no version, so the widened `client/index.js` carries no version string.

## 0.2.17 — 2026-11-29

- Add per-device probe backoff: consecutive failures cool a device down for 30s → 60s → 120s → 300s → 600s (the last step repeats), and no SSH connection is opened while it cools — the last error is replayed instead. One success resets the device to the normal poll cadence immediately, so a recovered device is not stuck on a slow poll.
- Enforce at most one probe per device in flight and share one refresh between concurrent callers, so a slow or dead device can never be probed twice at once. Devices are still probed in parallel.
- Keep the online/offline row shape unchanged; add an additive `probeCooldown` field (`failures`, `cooldownMs`, `retryAt`, `remainingMs`) that the panel ignores. A failed session enumeration (list timeout) never starts a cooldown and keeps its existing degraded, still-online semantics.
- Make the ladder configurable through `remoteProbeBackoffMs` (supervisor settings or row config); an absent, empty or out-of-range ladder falls back to the shipped policy, and entries are clamped to 1s-600s.
- Add 7 backoff state-machine tests (ladder escalation and ceiling, success reset, configured ladder, one probe per device, parallel devices, and list failure without cooldown) and document the behaviour in README.md / README.zh.md.

## 0.2.16 — 2026-11-24

- Pass the WebServer-admitted Peer through every vendored board HTTP route and reuse the shared owner guard. Keep the actual Connection service instead of filtering out the modern contract.
- Regenerate vendor assets from source and cover actual packaged board state/action with real token-provider cookies and fail-closed controls.

## 0.2.15 — 2026-11-24

- Forward the WebServer-admitted live owner Peer through shared HTTP guards instead of re-authenticating from a strict consumer scope.
- Reproduce 0.2.14/FTS 0.3.10 failures and corrected routes with real token-provider cookies and the actual WebServer; preserve legacy guards and fail closed for missing, foreign or aborted peers.

## 0.2.14 — 2026-11-24

- Admit authenticated live owner requests through the core Connection API while retaining legacy requestRejection support.
- Preserve source checks and fail closed on refused, malformed, unavailable or throwing admission; an unrecognized mounted Connection never falls back to loopback.

## 0.2.11-betterdsh.5 — 2026-11-22

- Supervisor device liveness is layered: a ping (SSH plus loopback bootstrap) decides online/offline, while `session/list` keeps its own 50-180 s budget and a list timeout degrades to 在线（列表超时） with `sessionsAvailable`/`listError` instead of flipping the device offline; authentication failures report 认证失败.
- Dispatch paths are credential-free: follow-ups and remote prompts mask loaded environment secrets and bearer-like tokens (only kind/offset/length are recorded) and refuse unresolved `{{NAME}}` placeholders.
- Add the token-guard scanner plus remote-probe/token-guard regression tests (12 new tests) and regenerate the client bundle.

## 0.2.11-betterdsh.4 — 2026-11-22 (candidate source, not released)

- Archive the already deployed mobile layout patch: compact task-center and board headers, align project/search filters, allow task metadata and tags to wrap, and pair primary button foreground/background colors.
- Preserve coarse-pointer touch targets and visible keyboard focus; retain the embedded board and task execution behavior unchanged.
- Integrate the deployed client source and asset byte for byte on top of a6b4624. The deterministic client builder does not inject the package version; the candidate manifest bump leaves the deployed client bytes unchanged.
- No local tag exists for this version. Remote tag availability remains unverified because the canonical Gitea SSH hostname was unreachable; this is an archival candidate version, not a canonical release. No tag, publication or deployment is performed.

## 0.2.11-betterdsh.3 — 2026-11-21 (candidate, not deployed)

- Initialize asynchronous consumers in a native Cordis child injection after publishing taskBoard. Real Host loading of intermediate .2 exposed the missing service dependency; preserve that failed artifact and log.

## 0.2.11-betterdsh.2 — 2026-11-21 (superseded intermediate, not deployed)

- Align the owning Schemastery dependency with the embedded board's ^3.19.0 requirement.
- Declare the board's actual Cordis/dsh-llm/dsh-tools external imports as owning package peers.
- Preserve the original upstream manifest separately; make the embedded runtime manifest distinguish bundled marked and DSH host compatibility from Node package dependencies.
- Verify fresh installed root/vendor resolution and load the installed candidate in an isolated real DSH Host; keep production installation with the integration owner.

## 0.2.10 — 2026-11-19

- Add the task board as an optional conversation right-sidebar tab, reusing the existing board and refreshing when shown.

## 0.2.9 — 2026-11-18

### Added

- **File preview from a task card.** A path in the last reply or the description
  that points at a text file (`/data/workspace/state/report.md`) is now a
  button; clicking it opens a side sheet with the rendered markdown, or the raw
  text for anything else. `Esc`, the backdrop and 关闭 all dismiss it.
- `GET /plugins/dsh-task-center/file?path=…` backs the sheet: it resolves the
  path through symlinks, requires it to land inside `$DSH_HOME/../workspace`
  (or `DSH_WORKSPACE`), refuses directories, files over 2 MiB and anything with
  a NUL byte in the first 4 KiB. Same trusted-origin guard as the other routes.

### Changed

- **The board has four columns.** 待规划 is no longer rendered; the ledger still
  accepts `backlog` so existing data and tools keep working.

### Verification

- Client tests: `26/26` passed; preview unit tests: `2/2`.
- Bundle checks: `22/22` passed.
- Private artifact: `dsh-task-center-0.2.9.tgz`.

## 0.2.8 — 2026-11-18

### Changed

- **Task cards render markdown.** The last reply and the card description go
  through a small in-house renderer (headings, lists, quotes, fenced and inline
  code, emphasis, horizontal rules). Web links open in a new tab; a local path
  such as `/data/workspace/state/x.md` stays plain text so a click cannot
  navigate the app away. No HTML is injected — the renderer builds React nodes.
- **The board's tag bar folds.** It is a `<details>` now: closed it shows one
  「按标签筛选」 control, open it lays the chips out for multi-select. The chips,
  their tone and the toggle behaviour are unchanged.

### Vendor note

- One deliberate patch to `vendor/task-board/lib/client.js` (`div`→`details`,
  `span`→`summary`); documented in `MERGE-SPEC.md` so an upstream merge can
  reapply it. Styling lives in `client/src/client.mjs` (`BOARD_CSS`).

### Verification

- Client tests: `24/24` passed.
- Bundle checks: `22/22` passed.
- Private artifact: `dsh-task-center-0.2.8.tgz`.

## 0.2.7 — 2026-11-17

First release cut from the linear history: the panel work below lands on top of
`origin/master` (`19506ce`, host-side notification paths derived from
`DSH_HOME`) instead of the earlier release branch, so the bundle no longer
carries a divergent base.

### Changed

- Panel and README describe the single-scroll layout: one row per card, the body
  opening in place, devices / scripts / records as collapsed sections.
- No client change beyond `0.2.6`; the host-side notification path fix from
  `master` is included, and takes effect on the next restart of the host.

### Verification

- Client tests: `23/23` passed.
- Bundle checks: `22/22` passed.
- Private artifact: `dsh-task-center-0.2.7.tgz`.

## 0.2.6 — 2026-11-17

Follow-up to 0.2.5 after the first look at the running panel.

### Changed

- **The collapsed row is the title, the status tint and the session link.** The
  elapsed / "N ago" figure, the one-line result and the row handle are gone.
- **The last reply is shown in full once the card is expanded**, with its line
  breaks intact and a bounded scroll, instead of being squeezed into the row.
- **No manual run button.** A card is triggered by its schedule or by the agent
  that created it; the panel is a monitor. Running or re-running a card stays in
  the board UI, where the permission gate is confirmed.

### Verification

- Client tests: `23/23` passed.
- Bundle checks: `22/22` passed.
- Private artifact: `dsh-task-center-0.2.6.tgz`.

## 0.2.5 — 2026-11-17

Client-only release: the task center panel is reorganized around one row per
card, after the information architecture of Agent Deck (one line per task, the
body opening in place, one handle per row).

### Changed

- **One row per card.** Title, status, elapsed (running) or age (settled), a
  one-line result, the session deep link and one handle share a single line.
  The four-column table (task / status / latest execution / actions) is gone.
- **Status is a tint, not a label.** The row carries a left stripe and a
  background tint by status tone; the status name is exposed as the row tooltip
  and as screen-reader text only. Completed cards stay untinted.
- **Icons instead of verbs.** The session link and the row handle are icon
  buttons whose verb (执行 / 重跑 / 追加 / 执行会话) appears on hover. The handle
  runs a settled card, opens the follow-up form on a running card, and stays
  disabled on an archived one. The high-permission gate still refuses on the
  server and the refusal renders inside the row.
- **The card body opens in place**: execution target chips (model, permission,
  reasoning effort, workspace, schedule, tags), verification state, description
  (folded above 200 characters), the last five executions with their own session
  links, and the follow-up form.
- **No tab strip.** The task list is the only primary surface; devices, scripts
  and notifications/records are closed sections below it that mount lazily, so a
  collapsed section issues no polling request.

### Verification

- Client tests: `22/22` passed.
- Bundle checks: `22/22` passed.
- Private artifact: `dsh-task-center-0.2.5.tgz`.

## 0.2.4 — 2026-11-15

### Changed

- Remove the bottom “新建会话继续” continuation button and its `conversation.input.dock` injection.
- Keep `dsh-session-links-navigation` session deep-link navigation.
- Preserve the existing task-board, supervisor, cron, notification tools, routes, and on-disk data locations.

### Verification

- Client tests: `12/12` passed.
- Bundle checks: `22/22` passed.
- Private artifact: `dsh-task-center-0.2.4.tgz`.
- SHA-256: `cbdc7a275bfa9c0b8f70a246e8f9613d24710efef1ee82334c94784647fdae94`.
- Source tag: `v0.2.4`.
## 0.2.3 — 2026-11-15

Bundle-patch release: the shipped `cordis.patch.yml` was the last file still
pinning NAS paths, so installing the bundle anywhere else recreated
`/data/dsh/{cron,supervisor,sessions}` and failed when it could not.

### Changed

- Every path in the bundle patch is derived at load time from `DSH_HOME`
  (falling back to `$HOME/.dsh`): supervisor settings/state, cron directory,
  notification routes/state, and the session root.
- `deviceName` follows `DSH_DEVICE_NAME`, else the host name, else `NAS`, so a
  second station no longer reports itself as the NAS.
- Library code (`lib/`, `modules/`) stays free of absolute DSH paths; the
  bundle patch is now the only place that maps environment to paths, which
  `pnpm run verify` checks (`code.no-hardcoded-dsh-home`).

## 0.2.2 — 2026-11-15

Portability release. The 0.2.1 tree had only ever run on the NAS; three path
assumptions made coordination unusable — and its tests unrunnable — on any
other station. No behaviour change for the NAS deployment.

### Fixed

- **Artifact verification roots** are derived from `DSH_HOME` instead of the
  hardcoded `/data/workspace`, and only directories that exist are used. On a
  station without that directory `createCoordination()` threw
  `ENOENT … realpath '/data/workspace'` and the whole port reported
  `协调不可用`; those roots are now skipped instead. The NAS still resolves
  `/data/dsh` → `/data/workspace`.
- **Artifact identity re-check** no longer relies on Linux `/proc/self/fd`;
  macOS and Windows compare the open handle's inode/device against a fresh
  `lstat()`, so the TOCTOU guard works everywhere.
- **`remote.test.mjs`** canonicalises its temporary root: macOS `tmpdir()`
  returns `/var/folders/...` while the real path is `/private/var/folders/...`,
  which made every cwd comparison in that test fail.
- **New test** `modules/supervisor/artifact-roots.test.mjs` covers the derived
  roots (existing kept, missing skipped, de-duplicated).

## 0.2.1 — 2026-11-15


## 0.2.0 — 2026-11-14

Merged release: `dsh-task-center` absorbs `@linxin666/dsh-client-ui-task-board` (`0.4.15`) into a single standard DSH bundle.

### Added

- Absorbed Task Board (`vendor/task-board/`, from `@linxin666/dsh-client-ui-task-board@0.4.15`):
  - Host-authoritative v2 ledger (`$DSH_HOME/task-board/ledger-v2.json`), multi-column Kanban board, subtasks (configurable depth 1–3), card cron/one-shot schedules, AI draft parsing, attachments, handover/freeze snapshots, `/goal` + verification gate, and optional idle-sleep inhibitor.
  - All 8 `task_board_*` agent tools (`task_board_list`, `task_board_get`, `task_board_create`, `task_board_update`, `task_board_set_parent`, `task_board_run`, `task_board_manage`, `task_board_schedule`).
  - `taskBoard` Cordis service provided directly by the `dsh-task-center` host entry.
- Single unified browser bundle (`client/index.js`) registering both `dsh-task-center` (including `dsh-session-links-navigation`) and `@linxin666/dsh-client-ui-task-board`.
- Standard DSH bundle manifest assets:
  - `icon.svg`: 24×24 monochrome `currentColor` Task Center icon.
  - `locale/zh.json` & `locale/en.json`: DSH bundle metadata (`meta`) and unified `taskCenter.*` UI localization keys.
  - `README.md`, `README.zh.md`, `LICENSE` (MIT © zzl), `NOTICE.md`, `CHANGELOG.md`, and `docs/standard-bundle.md`.

### Breaking / Incompatible Changes

- **Two plugins consolidated into one bundle**: `@linxin666/dsh-client-ui-task-board` (`ui-task-board`) is no longer a separate plugin in `cordis.patch.yml` or `dsh.profile.bundles`.
  - Profiles upgrading from `0.1.x` + `@linxin666/dsh-client-ui-task-board` **must remove** the standalone `ui-task-board` / `@linxin666/dsh-client-ui-task-board` entry. Leaving both enabled causes duplicate `taskBoard` service registration, duplicate HTTP routes, and duplicate client module loading at boot.
- **Standard bundle manifest fields**: `package.json` transitions from `private: true` to a standard installable DSH bundle (`dsh.manifestVersion: 1`, `icon`, `exports ./icon` and `./locale/*.json`, `engines.dsh`).

### Unchanged

- All 8 `task_board_*` tools and 5 `supervisor_*` tools keep their exact names and parameter schemas.
- Existing on-disk data directories (`/data/dsh/task-board`, `/data/dsh/supervisor`, `/data/dsh/cron`) and HTTP routes (`/plugins/dsh-task-center/*`, `/plugins/dsh-cron/*`, `/api/task-board/*`) remain compatible without data migration.

## 0.1.2 — 2026-11-13

- Ported persistent multi-task coordination (`supervisor_coordination`: dependencies, write-scope reservations, checkpoints, artifact review/acceptance) into the unified `dsh-task-center` baseline.

## 0.1.1 — 2026-11-12

- Unified Task Center performance release: pagination in the unified client, gated background polling, decoupled local session sampling, and `prepare-candidate.py` release packaging.

## 0.1.0 — 2026-11-12

- Initial unified `dsh-task-center` baseline combining `modules/supervisor`, `modules/cron`, `modules/notifications`, and unified `client/index.js` (including `dsh-session-links-navigation`).
