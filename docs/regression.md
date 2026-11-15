# 看板宿主吸收回归验证指南（Fixtures & Replay）

本文档说明用于验证 `dsh-task-center` 吸收 `task-board` 宿主前后数据一致性的只读回归夹具与回放脚本。

## 1. 采集日期与样本来源

- **采集日期**：`2026-11-14`
- **真实数据源（只读参考）**：`/data/dsh/task-board/ledger-v2.json`（`schemaVersion: 7`，`revision: 269`，采集时共 23 张任务卡、13 条调度规则、54 条执行记录）。
- **夹具文件**：
  - [test/fixtures/task-board-sample.json](file:///data/workspace/state/tc-absorb/wt-fixtures/test/fixtures/task-board-sample.json)：共 36 张脱敏/合成卡（`t-001`～`t-036`）。
    - `t-001`～`t-023`：基于生产 `ledger-v2.json` 23 张卡脱敏转换。
    - `t-024`～`t-036`：由于生产库采集时仅 23 张卡且缺少 `backlog` 列、`once` 调度、`cancelled`/进行中执行记录及 `parentId` 父子关系，补充 13 张匿名合成卡以覆盖全部 5 列（`backlog`/`todo`/`running`/`done`/`failed`）、`cron`/`once` 两种调度模式、全部执行状态枚举及 3 组父子关系。
  - [test/fixtures/expected.json](file:///data/workspace/state/tc-absorb/wt-fixtures/test/fixtures/expected.json)：夹具对应的期望统计指标。

## 2. 脱敏规则

1. **保留结构与计数特征**：
   - `id`：重编号为递增短 ID（`t-001`～`t-036`）；执行记录重编号为 `exec-XXX-YY`。
   - `title`：保留业务类别结构，移除个人标识、真实主机/服务标识与敏感后缀。
   - `status`：原样保留所在看板列（`backlog` / `todo` / `running` / `done` / `failed`）。
   - `createdAt` / `updatedAt` / `startedAt` / `endedAt` / `schedule.*At`：统一平移到固定基准纪元 `1700000000000` 的相对偏移量，保留任务间先后顺序与耗时关系，不暴露生产真实墙钟时间。
   - `schedule`：保留 `enabled`、`mode`（`cron` / `once`）、`cron`、`timeZone`、`runCount`、`maxRuns`、`skippedReason`、`endedReason`。
   - `parentId`：保留子任务引用关系（`t-029` / `t-030` -> `t-028`，`t-033` -> `t-002`）。
   - `executions`：保留每次运行的记录数量与 `result` 枚举（`succeeded` / `failed` / `cancelled` 及未结算运行中记录）。
2. **删除或替换的敏感字段**：
   - 删除：`sessionId`、`initiatedBy`、`workspaceId`、`model`、`reasoningEffort`、`summary`、`verification`、`ownError`、`runGroupId`、`recentRequests` 内容。
   - 替换：`description`、`prompt`、`error` 分别替换为 `[REDACTED_DESCRIPTION:...]`、`[REDACTED_PROMPT:...]`、`[REDACTED_ERROR]`，不含真实路径、prompt 正文或错误堆栈。
   - 标签 `tags`：仅保留泛化后的 `name`，不含 `promptPrefix`。

> 注：实际 `task-board`（`vendor/task-board/src/core/tasks.ts`）使用 `status` 表示所在看板列，`TaskRecord` 与生产 `ledger-v2.json` 均无独立的 `column` 或 `priority` 字段。

## 3. 夹具回放自检

运行无外部依赖的回放脚本验证夹具与期望统计一致（一致退出 `0`，不一致退出 `1`）：

```sh
node scripts/replay-board.mjs --fixture test/fixtures/task-board-sample.json
```

## 4. 合并前后使用真实 Board 目录做对照

### 第一步：合并前采集只读基线

将基线输出保存到仓库外临时路径（禁止写入 `/data/dsh`）：

```sh
# 打印可读统计表
node scripts/replay-board.mjs --board /data/dsh/task-board

# 导出 JSON 基线供合并后自动比对
node scripts/replay-board.mjs --board /data/dsh/task-board --json > /tmp/task-board-baseline.json
```

### 第二步：合并后复核一致性

在合并 `task-board` 宿主进 `dsh-task-center` 后，再次对同一目录执行只读核对，验证总卡片数、各列计数、调度计数、子任务对数与执行记录分布完全一致：

```sh
node scripts/replay-board.mjs --board /data/dsh/task-board --expected /tmp/task-board-baseline.json
```

- 返回码 `0` 表示合并前后指标完全一致；
- 返回码 `1` 表示存在卡片丢失、列分布漂移或调度/子任务计数变化。

## 5. 只读与不改生产约束

1. **严禁修改生产数据**：任何回归核对流程与脚本都不得对 `/data/dsh/**` 执行写入、创建临时文件、修改权限（`chmod`）、移动（`mv`）或删除操作。
2. **脚本静态保证**：[scripts/replay-board.mjs](file:///data/workspace/state/tc-absorb/wt-fixtures/scripts/replay-board.mjs) 仅导入并使用 `node:fs` 的 `readFileSync` 与 `statSync`，不包含任何文件写入、目录创建或重命名调用。
3. **无副作用对比**：基线 JSON（如 `/tmp/task-board-baseline.json`）必须输出到 `/data/dsh` 之外的位置；`--board` 模式下禁止创建任何锁文件或缓存文件。
