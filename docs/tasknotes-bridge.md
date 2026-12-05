# TaskNotes × 任务中心：使用场景与边界（设计稿，未提交）

状态：P1 已实现（0.2.24，默认关闭）。实现在 `modules/tasknotes/`；启用步骤见文末。

## 0. 一句话

TaskNotes 管「人要做什么、怎么排」；任务中心管「机器怎么跑、跑成什么样」。
两者用**卡片 id 映射**交接：笔记只读进看板；执行结果只写回笔记的 `dsh` 字段，不碰 TaskNotes 自己的字段。


## 名词：Host / Client / 看板 Host

- **Host**：DSH 的服务端进程（本机 WSL 里的 `dsh` Node 进程）。插件、cordis 服务、路由、工具、会话执行、文件都在这一侧。
- **Client**：浏览器里的界面侧，只负责渲染，通过 HTTP/SSE 读写 Host。
- **看板 Host**：看板插件（vendored `vendor/task-board/lib/index.js`）的服务端半边，被 `lib/index.mjs` 挂载后以 `taskBoard` 服务存在：
  账本在 `$DSH_HOME/task-board/ledger-v2.json`，工具是 `task_board_*`，路由是 `/api/task-board/*`，会话执行与结算也在这里。
- **TaskNotes 看板**：Obsidian 里对任务笔记 frontmatter 的视图（排期/状态/日历），没有执行能力；执行靠桥把「勾选」交给看板 Host。

## 1. 已核实的环境事实（2026-12-05）

| 事实 | 证据 |
|---|---|
| 本机是用户 Windows PC 上的 WSL2 | `uname -r` = `6.18.58.1-microsoft-standard-WSL2` |
| 活跃笔记库在**本机**：`C:\Users\xbugs\Documents\notes\content`，WSL 路径 `/mnt/c/Users/xbugs/Documents/notes/content`，**可写** | `touch` 成功；`ignis-home` 容器把该目录 rw bind 到 `/vaults/notes` |
| 右侧栏 Obsidian 就是这台机器上的 Ignis | `ignis-home`（`ignis-fork:dev`，127.0.0.1:8080）；插件 README：iframe 指向同源 `/_ignis/`，vault `notes` |
| TaskNotes 配置：任务目录 `90-System/TaskNotes/Tasks`，归档 `40-Archive/Tasks`，任务靠 `#task` 识别 | 库内 `.obsidian/plugins/tasknotes/data.json` |
| 31 条任务，frontmatter 含 **`id` UUID**、`status`（todo/done）、`priority`（A/B/C）、`scheduled`、`contexts`、`timeEstimate`、`reminders`、`recurrence`、`dateCreated/dateModified`、`tags:[task]` | 例：`Tasks/261124羽毛球.md` |
| NAS 上的 `notes/content` 是只读副本/旧同步，不是活跃库 | `/home/xbugs/mnt/nas-ro` 是 sshfs ro（`deelin@192.168.2.5:/homes/zzl/agent_data`）；不要拿它当桥的目标 |
| 看板账本在本机 DSH：117 张卡、481 次执行 | `$DSH_HOME/task-board/ledger-v2.json` |

结论：写回**不需要 NAS**，本机就能做；真正要防的是「Obsidian 正在编辑同一文件」的并发覆盖。

## 2. 使用场景

**S1 个人事务（不同步）**
“羽毛球”“拔智齿”“买意外险”这类没有机器执行内容的任务，只在 TaskNotes 里排期。
规则：没有 `dsh` 标记的 `#task` 一律不进入看板。

**S2 交办给 DSH（v1 主场景）**
交办信号 = 笔记 frontmatter 的布尔属性 `dsh: true`，由 **TaskNotes 自定义字段（Boolean → 任务弹窗里的复选框）** 提供：
打开任务弹窗 → Custom Fields 组里勾上「交给 DSH」→ frontmatter 写入 `dsh: true`。
用户随后在对话里点名（“把 TaskNotes 里勾了 DSH 的排一下”或“把羽毛球那条建成卡”）；agent 用 `tasknotes_scan` 列候选（已在看板链接的标注出来）→ `tasknotes_import` 建卡（卡片描述写回链 `notes: 90-System/TaskNotes/Tasks/261126羽毛球.md`）→ 需要执行时走现有 `task_board_run`。
不自动轮询、不批量导入：勾选是显式动作，导入仍由对话触发。

**S3 定时/重复任务（留在看板）**
每日摘要、每周复盘这类由看板 cron 负责；TaskNotes 的 `recurrence` 任务**不导入**，避免两套调度器互相打架。

**S4 回看（v1 只读 → P2 写回）**
v1：`tasknotes_status` 只读投影「笔记 ↔ 卡片执行态」，面板/对话里看，笔记不改。
P2：把执行结果写回笔记 frontmatter 的 `dsh` 字段（见第 3 节契约），用户在 TaskNotes 里直接看到“已跑 / 失败 / 会话链接”。

## 3. 权威边界与数据契约

| 对象 | 唯一写入者 | 说明 |
|---|---|---|
| 笔记正文、`status`、`priority`、日期、提醒、`tags` | 用户 / TaskNotes | 桥一个都不碰 |
| `dsh` frontmatter 字段 | 桥（P2） | 只写这一个键，先读后写 + CAS |
| 看板卡片与执行记录 | 任务中心 Host | 桥不直接改卡片状态 |
| `links.json` 映射 | 桥（单实例） | `noteId(UUID) → {cardId, path, sha256, syncedAt}` |

契约细节：
- **主键**：TaskNotes frontmatter 的 `id` UUID；没有 `id` 的旧任务以「仓库相对路径」为备选键。
- **映射以 `links.json` 为主**（Host 侧），笔记里的 `dsh` 字段是给人看的副本；即便 TaskNotes 重写 frontmatter 丢掉未知键，映射也不会丢。
- **用户字段 `dsh`（布尔）只归用户**：桥只读它，绝不回写它；取消勾选表示“不再交办”，桥只停止同步、不改已建卡片。
- **桥的写回键**（与用户字段分开，避免被误勾）：`dshCard`（卡片 id）、`dshState`（todo/running/done/failed）、`dshSession`（会话 id）、`dshUpdated`（ISO 时间）。四项都只写不删；`dshState` 只随卡片状态更新。
- **不把写回键注册成 TaskNotes 用户字段**：它们是机器数据，不提供给人编辑；需要筛选/看状态时由任务中心面板或后续只读视图承担。
- **写回安全**：写前记录 sha256，写前再校验一次；不一致就跳过并回报，不覆盖；只替换 frontmatter 中的 `dsh` 块，保留其余字节与换行风格（Windows 侧可能是 CRLF）。
- **并发**：Windows 文件系统没有可靠锁，靠「sha 校验 + 小重试 + 失败显式回报」；不在用户编辑的同一秒强写。

## 4. 分期与验收

**P1 只读桥（先做）**
- host 模块 `modules/tasknotes/`：配置 `vaultPath`、只读/越界检查、扫描（`#task` + `dsh` 标记）、解析 frontmatter（不改文件）。
- 工具：`tasknotes_scan`、`tasknotes_import`、`tasknotes_status`。
- 验收：本机真实库（31 条）扫描正确、只出带 `dsh` 的；导入 1 条生成卡片 + 回链；不带标记的 #task 一条都不出现；只读模式下文件 sha 不变。

**P2 写回（本机可写，随 P1 之后做）**
- 单实例、写前 sha 校验、失败跳过并回报；CRLF 保留；只写 `dsh` 键。
- 验收：写回后 Obsidian 打开无报错、除 `dsh` 外文本逐字节不变；第二次写回幂等；并发编辑时跳过而不是覆盖。

**P3 UI 收敛（可选，最后再说）**
- 任务中心面板保留执行/协调/通知；是否隐藏右侧栏看板入口要改 vendored 资产，单独立项。

## 5. 明确不做

- 不做双向全量镜像、不批量导入历史任务。
- 不把 `#task` 默认当执行任务（必须显式 `dsh`）。
- 不改笔记正文、不写 TaskNotes 的 `status/priority/日期`。
- 不在 Host 里实现 Obsidian 插件或库同步（Obsidian 自己负责）。
- 不拿 NAS 只读副本充当活跃库。

## 6. 待拍板

已定（2026-12-05）：

1. 写回进 P1：执行结果写进 `dshCard/dshState/dshSession/dshUpdated`，只写这几个键。
2. 交办标记用 frontmatter 布尔 `dsh`，通过 TaskNotes 自定义字段在任务弹窗里勾选（复选框按钮）。
3. 扫描时除了 `dsh: true`，额外列出「有 `scheduled` 且未完成」的任务作为候选（只列不导）。

仍需确认：

- TaskNotes 设置里新增 Boolean 用户字段（Display Name「交给 DSH」、Property Name `dsh`、Default `false`），并在 Modal Fields → Sync User Fields 里让它出现在创建/编辑弹窗；这一步在 GUI 里点一次即可，桥随后才能读到勾选。
- 需要验证 TaskNotes 保存任务时不会丢掉桥写入的 `dshCard/dshState/...`（P1 用一条测试任务验证；若会丢，则只保留 `links.json` 映射，笔记侧降级为只读展示）。

## 7. 启用步骤（0.2.24 起）

1. TaskNotes → 设置 → Task Properties → 新增用户字段：显示名「交给 DSH」、属性名 `dsh`、类型 Boolean、默认 false；
   再到 Modal Fields → Sync User Fields，让它在任务创建/编辑弹窗的 Custom Fields 组里出现。
2. `cordis.patch.yml` 的 `tasknotes` 段：`enabled: true`，`vaultPath` 指向本机库
   （例如 `/mnt/c/Users/xbugs/Documents/notes/content`）。`writeBack` 默认 true。
3. 重启 DSH 后，对话里说“把 TaskNotes 里勾了 DSH 的排一下”，agent 用 `tasknotes_scan` /
   `tasknotes_import` / `tasknotes_status` 工作。

## 8. 执行参数与权限（0.2.25 起）

- 笔记可选字段：`dshWorkspace`（工作区 id）、`dshModel`（模型）、`dshPermission`（read-only / workspace-write / danger-full-access）。
  没有字段就走看板默认（`applyCardDefaults`）。
- 权限门（A1′）：`dshPermission` 高于看板公布的 `sessionDefaultPermission` 时，`tasknotes_import` 直接报错，
  提示“请在对话里让 agent 直接执行”，不建卡、不写笔记；未知权限值也会被点名。
- `dshRun` 不实现：启动执行仍由对话里的 `task_board_run` 或 `tasknotes_import(run:true)` 显式触发。
