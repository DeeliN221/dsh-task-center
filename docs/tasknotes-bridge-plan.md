# TaskNotes 桥 P1 实现清单（已实现于 0.2.24）

配套设计：`docs/tasknotes-bridge.md`。P1 已按本清单实现，落地文件与签名以 `modules/tasknotes/` 为准。

## A. 新增文件（`modules/tasknotes/`）

| 文件 | 职责 | 规模 |
|---|---|---|
| `protocol.mts` | frontmatter 读写：解析顶层标量、按行替换 `dsh*` 键、保留其余字节/注释/顺序/CRLF；路径安全（realpath 必须在 tasksFolder 内，拒绝符号链接逃逸） | ~200 行 |
| `scan.mts` | 扫描任务：读 `.obsidian/plugins/tasknotes/data.json` 的 `tasksFolder/archiveFolder/taskTag`（可被配置覆盖），识别 `#task`、`dsh: true`、候选（有 `scheduled` 且未完成） | ~150 行 |
| `links.mts` | `links.json` 映射：原子写（临时文件 + rename）、损坏恢复、单实例、schema 版本 | ~120 行 |
| `bridge.mts` | 卡片 ↔ 笔记：`board.apply('create', …)` 建卡、订阅 `board.subscribe()` 去抖后写回、串行队列、幂等 | ~250 行 |
| `tools.mts` | 3 个工具定义（`defineTool`）与输出整形 | ~180 行 |
| `index.mts` | 插件入口：Config schema、`apply()`、装配、注册 board extension（id `tasknotes`）与工具 | ~150 行 |
| `*.test.ts` | 见 H 节 | ~400 行 |

## B. 现有文件改动

- `lib/index.mts`：`Config` 增加 `tasknotes` 段；`apply()` 末尾按开关调 `applyTaskNotes(ctx, config.tasknotes)`；`inject` 不变（复用 `taskBoard`）。
- `cordis.patch.yml`：加一段示例配置（`enabled: false` 默认，`vaultPath` 显式）。
- `docs/tasknotes-bridge.md`：补实现链接与字段表；`CHANGELOG.md` 0.2.24。
- 客户端：**P1 不改** `client/src/**`（工具优先，按已定方案）。

## C. 配置

```ts
tasknotes: {
  enabled: boolean;            // 默认 false，避免未验证就上生产
  vaultPath: string;           // 例如 /mnt/c/Users/xbugs/Documents/notes/content
  tasksFolder?: string;        // 缺省从 TaskNotes data.json 读
  archiveFolder?: string;
  linksPath?: string;          // 缺省 $DSH_HOME/tasknotes/links.json
  writeBack: boolean;          // P1 默认 true
  candidateDays?: number;      // 候选窗口，默认 7
}
```

## D. 核心签名（TypeScript）

```ts
export interface TaskNote {
  key: string;                 // frontmatter id UUID，缺省用 "path:<相对路径>"
  path: string;                // vault 相对路径
  title: string;
  status: string;              // todo/done/...
  priority?: string;
  scheduled?: string;
  dsh: boolean;                // 用户勾选
  dshCard?: string; dshState?: string; dshSession?: string; dshUpdated?: string;
  sha256: string; mtimeMs: number;
}

export function readFrontmatter(text: string): {data: Record<string, string | boolean | string[]>, bodyOffset: number, eol: '\n' | '\r\n'};
export function setUserKeys(text: string, keys: Record<string, string>): string;   // 只动 dsh* 行
export function scanVault(options: VaultOptions): Promise<{tasks: TaskNote[]; warnings: string[]}>;
export function openLinks(file: string): Promise<Links>;
export function createCardFromNote(board: BoardFace, note: TaskNote, requestId: string): Promise<string>;
export function writeBack(file: string, patch: Record<string, string>): Promise<'written' | 'skipped' | 'missing'>;
```

## E. 工具（3 个）

| 工具 | 入参 | 出参 | 语义 |
|---|---|---|---|
| `tasknotes_scan` | `{includeCandidates?: boolean}` | `{tasks:[{key,title,path,status,scheduled,dsh,linkedCard?}], candidates:[…], warnings}` | 只读；列出 `dsh:true` 的笔记 + 可选候选 |
| `tasknotes_import` | `{key?:string, path?:string, run?:boolean}` | `{cardId, noteKey, linked:true, ran:boolean}` | 幂等建卡（已链接直接返回）；`run` 走 `board.apply('run')` |
| `tasknotes_status` | `{key?:string, path?:string}` | `{note:{…}, card:{status, executions, sessionId?, lastResult?}}` | 只读投影 |

建卡时 `NewTaskInput`：`title`=笔记标题，`description`=回链 `notes:<path>` + 导入时 sha，`prompt`=正文（空则用标题），`applyCardDefaults: true`。

## F. 同步与写回

- 扫描只在工具调用时发生，无后台轮询。
- 写回触发：bridge 注册 board extension，`board.subscribe()` 去抖 1s，对比卡片执行态变化 → 对已链接笔记写 `dshCard/dshState/dshSession/dshUpdated`。
- 取消勾选：停止后续写回，不删卡。卡片被删：`links` 标 `orphan`，笔记的 `dsh*` 保留最后状态。
- 所有写操作串行（单队列），并发导入同一笔记返回同一卡片。

## G. 安全边界

- vault 必须是绝对路径且存在；任务文件 realpath 必须位于 tasksFolder 内；拒绝越界/符号链接。
- 只写 frontmatter 的 4 个 `dsh*` 键；正文、行尾、编码（仅 UTF-8，其它跳过并报错）不动。
- 写前记录 sha256 并复核；不一致返回 `skipped` + 原因，不覆盖。
- Windows 9p：临时文件 + rename，失败重试 1 次；仍失败则回报。

## H. 测试矩阵（`node:test` + 临时目录 fixture）

1. frontmatter：CRLF/注释/键顺序保留；只替换 `dsh*`；幂等；无 frontmatter 时拒绝写。
2. scan：`#task` 过滤；`dsh:true`；候选窗口；archive 排除；畸形/非 UTF-8 跳过并告警。
3. links：原子写、损坏恢复、并发读、单实例。
4. import：建卡字段正确、同笔记二次导入同卡、重复 requestId 防护。
5. writeBack：sha 不一致跳过；只 4 键变化；重复写同值幂等；文件删除 `missing`。
6. 集成：复用 `modules/composition.test.ts` 的 fake host + 真实 vendored board，验证工具注册与 create/run。
7. 真库冒烟（手动脚本，不进 CI）：只读扫描 31 条任务 → 当前 `dsh:true` 应为 0；在副本上验证导入与写回。

## I. 风险与对策

| 风险 | 对策 |
|---|---|
| TaskNotes 保存时丢未知 frontmatter 键 | `links.json` 为权威；P1 用一条测试任务验证，丢失则笔记侧降级为只读展示 |
| Obsidian 正在编辑，写入覆盖用户改动 | sha 复核 + 跳过回报，不强行重写 |
| 9p 文件系统写延迟/非原子 | 临时文件 + rename + 一次重试 |
| 重复导入同一笔记 | `key` 幂等 + description 回链去重 |
| 工具误用（大面积改笔记） | 只 3 个工具、只写 4 个键；`enabled` 默认 false |

## J. 交付与门禁

- 版本 0.2.24；CHANGELOG；设计文档互链。
- 门禁：`pnpm typecheck`（含资产 --check）、`pnpm test`、`pnpm verify`。
- 验收证据：单测全绿 + 真库只读扫描输出 + 一条「勾选 → 导入 → 执行 → 写回」的真机日志。

## K. 前置条件（需要你在 GUI 点一次）

TaskNotes → 设置 → Task Properties → 新增用户字段：显示名「交给 DSH」、属性名 `dsh`、类型 Boolean、默认 false；
再到 Modal Fields → Sync User Fields，让它出现在任务创建/编辑弹窗的 Custom Fields 组。
在字段配好前，桥也能读手写的 `dsh: true`，所以不阻塞开发。
