# 受审计的旧路径迁移（task-center 官方 action）

本目录是 `allin/pathmigration-20261202` 分支的交付说明：一个**受审计、最小、可预览**的看板 action，用来把已执行卡冻结文本里的三个旧绝对路径前缀迁到新路径。它不重建卡片、不改 schedule、不改执行历史，也不开放任意解冻编辑。

## 1. 范围与不变量

**只改三个字段**：`prompt`、`description`、`tags`（含 `tags[].name` 与 `tags[].promptPrefix`）。
**只改三个前缀**（字面量、带尾斜杠）：

| 旧前缀 | 新前缀 |
|---|---|
| `/home/xbugs/dsh/zzl/workspace/state/` | `/home/xbugs/dsh/zzl/workspace/var/state/` |
| `/home/xbugs/dsh/zzl/workspace/scheduled/` | `/home/xbugs/dsh/zzl/workspace/var/scheduled/` |
| `/home/xbugs/dsh/zzl/workspace/advisors/` | `/home/xbugs/dsh/zzl/workspace/config/advisors/` |

**绝不改动**：`executions`（历史正文/摘要/验收）、owner/发起人、`permission`、`permissionConfirmedAt`、`schedule`、`workspaceId`、`mode`、`model`、`reasoningEffort`、`reuseSession`、`goalRun`、`skipVerification`、`title`、`updatedAt`、父子关系、附件、冻结快照、交接包。除上述三个字段外，卡片对象逐字段不变（测试断言）。

**资格**：仅当前**未运行**、**未归档**的卡。运行 = 有未结算 execution，或人为停在 `running` 列；归档卡只读。命中不满足时跳过并记录 `reason`，不报错、不写。

**边界匹配**：前缀自带尾斜杠，且匹配前有路径段边界断言；`stateful/`、`my-state/`、`not/home/.../state/` 不会被替换。引用、引号、`file:///`、行首、markdown 链接中的真实旧路径会替换。

**防并发**：请求必须带 `expectedRevision`（预览返回的 revision）。revision 不一致 → `stale-revision`；另可带逐字段 SHA-256（`expected`）做内容级 pin，不一致 → `stale-content`。两种拒绝都在任何写入之前发生。

**原子与幂等**：整个迁移是一次 ledger 提交（现有 `commit()`：0600 临时文件 + fsync + rename）。全部无可迁移内容时**不提交、不涨 revision**，只记一条 `applied:false` 审计。同一 `requestId` 复用走既有 fingerprint 幂等缓存。

**审计**：每次成功/显式 no-op 追加一条 JSONL 到 `$DSH_HOME/task-board/path-migration-audit.jsonl`（0600，原子重写）。回执含 `auditId/requestId/initiator/expectedRevision/revisionBefore/revisionAfter/summary`，以及**字段级**条目：`field`、`replacements[{from,to,count}]`、`beforeSha256`、`afterSha256`、`beforeBytes`、`afterBytes`。**不记录卡片正文**。

## 2. 接口

### 预览（只读，不写）

```sh
# 指定卡片；省略 taskId 则预览全部卡
curl -sS --cookie "$DSH_AUTH_COOKIE" \
  "http://$AUTHORITY/api/task-board/path-migration/preview?taskId=<card-id>&taskId=<card-id2>"
```

返回：

```json
{
  "ok": true,
  "revision": 2029,
  "entries": [{"taskId": "...", "fields": [{"field": "prompt", "replacements": [{"from": ".../state/", "to": ".../var/state/", "count": 1}], "beforeSha256": "...", "afterSha256": "...", "beforeBytes": 120, "afterBytes": 128}]}],
  "skipped": [{"taskId": "...", "reason": "no-legacy-paths"}],
  "summary": {"selected": 1, "changed": 1, "skipped": 0, "fields": {"prompt": 1, "description": 0, "tags": 0}, "replacements": 1}
}
```

样本：[preview.json](samples/preview.json)。

### 应用（官方 action，与其它看板动作同一入口）

```sh
curl -sS --cookie "$DSH_AUTH_COOKIE" \
  -H 'content-type: application/json' -H 'origin: http://'"$AUTHORITY" \
  -X POST "http://$AUTHORITY/api/task-board/action" \
  --data '{
    "requestId": "path-migration-20261202-001",
    "initiator": "session-<operator>",
    "action": {
      "kind": "migrate-legacy-paths",
      "taskIds": ["<card-id>"],
      "expectedRevision": 2029,
      "expected": {"<card-id>": {"prompt": "<beforeSha256 from preview>"}}
    }
  }'
```

成功返回**看板快照**（与所有 action 一致），revision 前进 1；应用后的字段在快照里可见。样本：[apply-response.json](samples/apply-response.json)。

> 建议按 `taskIds` 分批（单请求上限 500 卡），每批用该批预览的 revision；批次之间重新预览。

### 审计回执（只读）

```sh
curl -sS --cookie "$DSH_AUTH_COOKIE" \
  "http://$AUTHORITY/api/task-board/path-migration/audit?limit=20"
```

返回 `{ok:true, records:[...]}`，按时间序。样本：[audit.json](samples/audit.json)。

## 3. 上线后的执行顺序（主管）

1. 备份 `$DSH_HOME/task-board/ledger-v2.json`（迁移没有回滚 action；审计只存哈希，不存正文，恢复依赖备份）。
2. `preview` 全量或分批 → 核对 `summary.changed`、`skipped` 与卡集合。
3. 记下 `revision`，逐批 `action`（每批同一 revision；失败重试要重新预览）。
4. `audit?limit=N` 核对每批 `applied/revisionBefore/revisionAfter/summary`。
5. 抽查一张卡真实执行：session 首条 user 消息的卡片正文应只剩新路径；`executions` 与 schedule 未变。
6. `verify-layout.py` 断言 14 的 WARN 归零（历史 `executions` 不计入 active）。

## 4. 源码路径与设计

| 文件 | 作用 |
|---|---|
| `vendor/task-board/src/core/path-migration.ts` | 纯计划/应用/审计：前缀表、边界匹配、digest、资格、计划与回执 |
| `vendor/task-board/src/protocol.ts` | action 联合、严格线协议（字段/上限/SHA-256），拒绝额外字段（如 `unfreeze`） |
| `vendor/task-board/src/host-ledger.ts` | revision 门、原子提交、no-op 不涨 revision、JSONL 审计（0600 原子重写） |
| `vendor/task-board/src/host-service.ts` | 注册 action kind、预览方法、审计读取 |
| `vendor/task-board/src/host-routes.ts` | `GET /path-migration/preview`、`GET /path-migration/audit`，复用同一认证围栏 |
| `modules/board/path-migration.test.mjs` | 9 项端到端测试 |
| `vendor/task-board/lib/**`、`client/index.js` | `node scripts/build-client.mjs` 确定性重建产物 |

生命周期：action 只在显式调用时运行；执行后卡回到普通冻结语义（普通 `update` 仍然拒绝改文本，测试保护）；本 action 可重复调用但第二次为 no-op。产品层面没有新增工具/UI，浏览器不感知；移除该分支即回滚代码。

## 5. 验证证据

| 命令 | 结果 | 日志 |
|---|---|---|
| `node --test modules/board/path-migration.test.mjs` | 9/9 PASS | [tests-migration.txt](tests-migration.txt) |
| `node --test modules/board/{state,routes,validator,delta}.test.mjs` | 34/34 PASS | [tests-board.txt](tests-board.txt) |
| 全量 `npm test` | 253 项 / 245 通过 / 8 失败；失败均为已知环境项（`ctx.inject` 协作/Supervisor 夹具、`panel-sampling`、`remote-probe`、`session-admission`、`unified-index`），与本改动无关 | [tests-full.txt](tests-full.txt) |
| `node scripts/build-client.mjs --check` | 12 产物 + 客户端资产一致 | [build-check.txt](build-check.txt) |
| `node scripts/replay-board.mjs --fixture …` | PASS | [replay.txt](replay.txt) |
| `node scripts/verify-bundle.mjs` | 22/22 PASS | [verify-bundle.txt](verify-bundle.txt) |

## 6. 已知限制

- 迁移只替换三个字面前缀；其它旧路径（如旧 `/data/workspace`）不处理，避免泛化。
- 审计回执在 ledger 提交**之后**写；若两步之间进程崩溃，迁移已生效但该条回执缺失（ledger 本身原子）。执行前备份可覆盖该窗口。
- 没有 UI 按钮；这是运维 action，预览与审计是只读路由。若需要页面入口，后续单独评审。
- `expected` 摘要与 `expectedRevision` 二选一即可用，但建议同时带：revision 挡住整库变化，digest 挡住同 revision 内容被别处改写的极端情况。
- 请求最多 500 张卡；省略 `taskIds` 且看板超过 500 张时，preview/apply 会以 `too-many-tasks` 拒绝，必须分批传 `taskIds`（选择在预览时就确定）。
- 审计 sidecar 只保留最新 1000 条，超过后旧的被裁掉；需要长期留档时在执行前把 `path-migration-audit.jsonl` 复制出去。
