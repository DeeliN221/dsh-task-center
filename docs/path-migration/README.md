# 受审计的旧路径迁移（task-center 官方 action）

本目录是 `allin/pathmigration-20261202` 的交付说明：一个**受审计、可预览、可恢复**的看板 action，用来把已执行卡冻结文本里的三个旧绝对目录迁到新路径。它不重建卡片、不改 schedule、不改执行历史，也不开放任意解冻编辑。

> 样例 `samples/*.json` 由隔离测试 Host 生成，**不是真实生产回执**；生产执行后的回执以 `path-migration-audit/` 与 ledger 顶层记录为准。

## 1. 范围与不变量

**只改三个字段**：`prompt`、`description`、`tags`（含 `tags[].name` 与 `tags[].promptPrefix`）。

**三个旧目录根**（存储时不带尾斜杠，匹配同时接受裸根和子路径）：

| 旧目录根 | 新目录根 |
|---|---|
| `/home/xbugs/dsh/zzl/workspace/state` | `/home/xbugs/dsh/zzl/workspace/var/state` |
| `/home/xbugs/dsh/zzl/workspace/scheduled` | `/home/xbugs/dsh/zzl/workspace/var/scheduled` |
| `/home/xbugs/dsh/zzl/workspace/advisors` | `/home/xbugs/dsh/zzl/workspace/config/advisors` |

匹配规则（两侧都按目录 segment 边界）：
- 裸根可修：`"…/workspace/state"`、行末、markdown 链接目标 `[x](…/state)`、`file:///…/state`；
- 子路径可修：`…/workspace/state/a.json`、`…/scheduled/b.md`、`…/advisors/c.md`；
- 不误伤：`stateful/`、`state.json`、`state-backup/`、`my-state/`、`not/home/.../state`；
- 前一个字符不能是路径 segment 字符（字母/数字/`_`/`.`/`-`），后一个字符必须是 `/`、字符串结束，或不能延长 segment 名的终止符（引号/空白/`)`/`]`/反引号/中文标点/换行等）。斜杠本身不被消费，子路径保持原斜杠。

**绝不改动**：`executions`（历史正文/摘要/验收）、owner/发起人、`permission`、`permissionConfirmedAt`、`schedule`、`workspaceId`、`mode`、`model`、`reasoningEffort`、`reuseSession`、`goalRun`、`skipVerification`、`title`、`updatedAt`、父子关系、附件、冻结快照、交接包。测试逐字段断言。

**资格**：仅当前**未运行**（无未结算 execution，且不在 `running` 列）、**未归档**的卡；不满足时跳过并记录 `reason`。

**防并发**：`expectedRevision` 必须等于预览返回的 revision；可选逐字段 SHA-256（`expected`）做内容级 pin。两者任一不符都在写入前拒绝（`stale-revision` / `stale-content`）。

**冻结语义不变**：普通 `update` 对已执行卡的 `title/description/prompt/attachments` 仍然拒绝；本 action 是唯一的受审计文本修复入口，且只认三个前缀。

## 2. 事务与恢复（不声称跨文件整体原子）

两个持久面：
1. **authoritative**：ledger 顶层 `migrationCommits`（有界，最多 20 条，与迁移后的卡片字段在**同一次 ledger 原子提交**里写入；只含 auditId、revision、逐字段前后哈希/字节数/替换计数，无正文）。
2. **projection/export**：`$DSH_HOME/task-board/path-migration-audit/<auditId>.json`（0600、fsync、tmp+rename）。它只是导出，不是判定依据。

状态机：

| 步骤 | 持久事实 | 崩溃/失败后的结果 |
|---|---|---|
| 1 写 pending 投影 | 投影 `status=pending` | 投影写失败 → action 直接失败，ledger 未动 |
| 2 改内存 + 追加 ledger commit 记录 + `commit()` | ledger 原子包含任务字段与该次 `migrationCommits` | commit 失败 → 内存回滚到迁移前（tasks/revision/commits），投影改写 `failed`；卡不会被写成半迁移 |
| 3 投影改写 `committed` | 投影与 ledger 一致 | 投影写失败/崩溃 → 投影留 `pending`；boot/读取按 **auditId + 逐字段 afterHash** 从 ledger 匹配：匹配→`committed`，哈希不符→`failed`；标记已被保留窗口裁掉→`unverifiable`（见下） |
| no-op（无可迁移内容） | 不提交、不涨 revision，只写 `no-op` 投影 | 投影写失败 → action 失败，ledger 未动 |

**恢复判定不使用 revision 大小**。反例（已测试）：pending 投影写入后 ledger 失败、failed 投影也写失败/崩溃；之后无关 action 把 revision 推过 `revisionAfter`。此时 ledger 里没有该 auditId 的 commit 记录，恢复必须判 `failed`，不能因为 revision 够大就误报 `committed`。

`readMigrationAudit` 会把 ledger 中有、投影缺失的 commit 记录即时投影出来；boot 时 `reconcilePendingMigrationAudits` 也会把缺失投影补齐，因此「ledger 成功、投影丢失」仍可判定。反过来，投影自称 `committed` 但 ledger 的同一 auditId afterHash 不符时判 `failed`——投影不能伪造 commit。

**持久化成功与通知失败隔离**：`commit()` 在 tmp+fsync+rename 完成后才通知 ledger listener；每个 ledger listener 的异常被隔离，**不会把已落盘的写回滚、也不会把 action 报成失败**。此隔离不承诺 `host-service.emit()` 内某个下游订阅者抛错后，其余下游订阅者仍能收到同一次通知。因此迁移的 catch 只在真正的持久化失败时回滚 tasks/revision/commits/floor 并写 `failed`。`resolvedAudit` 以 ledger marker 优先：即使投影因旧缺陷被写成 `failed`，只要同 auditId + afterHash 匹配，读取即纠正为 `committed`。

**保留窗口与 `unverifiable`**：`migrationCommits` 只保留最近 20 条，并把最早被裁记录的 `revisionAfter` 记成 ledger 顶层 `migrationCommitFloor`。因此：
- 已成功的 `committed` 投影，即使它的 ledger 标记已被裁掉，读取结果仍是 **`unverifiable`（附 note），绝不会改判 `failed`**——真实成功历史不因轮转而失败；
- `pending` 且无标记时：`revisionAfter <= migrationCommitFloor` → `unverifiable`（可能在被裁窗口内成功过）；`revisionAfter > floor` → `failed`（保留窗口完全覆盖它，仍无记录即未提交）。
`unverifiable` 不是 `committed` 也不是 `failed`：它表示「投影保留为历史、当前 ledger 无法复核」，审计不会丢失，也不会伪造结论。

## 3. 接口

### 预览（只读）

```sh
curl -sS --cookie "$DSH_AUTH_COOKIE" \
  "http://$AUTHORITY/api/task-board/path-migration/preview?taskId=<card-id>&taskId=<card-id2>"
```

返回 `{ok, revision, entries, skipped, summary}`；省略 `taskId` 则预览全部卡（>500 卡以 `too-many-tasks` 拒绝，需分批）。样本：[preview.json](samples/preview.json)。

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

成功返回看板快照；`taskIds` 重复会保序去重；单请求 ≤500 卡。样本：[apply-response.json](samples/apply-response.json)。

### 审计回执（只读，ledger 权威 + 投影合并）

```sh
curl -sS --cookie "$DSH_AUTH_COOKIE" \
  "http://$AUTHORITY/api/task-board/path-migration/audit?limit=20"
```

返回 `{ok:true, records:[…]}`，`status ∈ pending|committed|failed|no-op`；`failed` 带 `failure`。字段级：`replacements[{from,to,count}]`、`beforeSha256/afterSha256`、`beforeBytes/afterBytes`，**不含正文**。样本：[audit.json](samples/audit.json)。

## 4. 上线后的执行顺序（主管）

1. 备份 `$DSH_HOME/task-board/ledger-v2.json` 与 `path-migration-audit/`。
2. `preview` 分批核对 `summary.changed/skipped` 与卡集合。
3. 每批用该批预览的 `revision` 执行 `action`；失败后重新预览（不要复用旧 revision）。
4. `audit` 核对 `status/revisionBefore/After/summary`；若有 `pending`，重启或再次读取即按 ledger 判定。
5. 抽查一张真实执行：正文只剩新路径，`executions` 与 schedule 未变。
6. `verify-layout.py` 断言 14 的 WARN 归零（历史 `executions` 不计入 active）。

## 5. 源码路径（完整）

| 文件 | 作用 |
|---|---|
| `vendor/task-board/src/core/path-migration.ts` | 前缀表、裸根/segment 边界匹配、digest、资格、计划、回执、ledger 记录校验与精确匹配 |
| `vendor/task-board/src/protocol.ts` | action 联合、严格线协议（字段/上限/SHA-256），拒绝额外字段（如 `unfreeze`） |
| `vendor/task-board/src/host-ledger.ts` | revision/digest 门、ledger 顶层 `migrationCommits` 原子记录、投影状态机、boot/读取恢复 |
| `vendor/task-board/src/host-service.ts` | 注册 action kind、预览方法、审计读取 |
| `vendor/task-board/src/host-routes.ts` | `GET /path-migration/preview`、`GET /path-migration/audit`，复用同一认证围栏 |
| `modules/board/path-migration.test.mjs` | 19 项端到端测试（含 listener 抛错、boot 重建投影、failed 投影纠正、floor 恢复、保留窗口轮转） |
| `vendor/task-board/lib/**`、`client/index.js` | `node scripts/build-client.mjs` 确定性重建产物 |

生命周期：action 只显式调用时运行；执行后卡回到普通冻结语义（普通 `update` 仍拒绝文本，测试保护）；重复调用为 no-op。移除该分支即回滚代码。

## 6. 验证证据（证据在 workspace，PR 不携带日志）

本轮证据目录：`/home/xbugs/dsh/zzl/workspace/var/state/dsh-allin-20261202/layout/c2/`

| 命令 | 结果 |
|---|---|
| `node --test modules/board/path-migration.test.mjs` | 19/19 PASS |
| `node --test modules/board/{state,routes,validator,delta}.test.mjs` | 34/34 PASS |
| 全量 `npm test`（本分支） | 263 项 / 255 通过 / 8 失败（`tests-full-branch.txt`） |
| 全量 `npm test`（master 249522d 基线，独立 detached worktree） | 244 项 / 236 通过 / **同样 8 项失败**（`tests-full-baseline-master.txt`）：coordination-wiring×4、panel-sampling、remote-probe、session-admission、unified-index —— 与本改动无关，非猜测 |
| `node scripts/build-client.mjs --check` | 12 产物 + 客户端资产一致 |
| `node scripts/replay-board.mjs --fixture …` | PASS |
| `node scripts/verify-bundle.mjs` | 22/22 PASS |
| TypeScript 6.0.3 `--strict --noEmit`（`path-migration.ts` + `protocol.ts` + `host-ledger.ts`） | exit 0（`typecheck-core.txt`） |
| `host-service.ts` + `host-routes.ts` | 仅缺 peer 类型声明（`TS2307`）与由此产生的 `TS7006`；无本改动新增类型错误（`typecheck-service-routes.txt`） |

## 7. 回退到旧 0.2.21 时的审计留存

旧 0.2.21 不认识 ledger 顶层 `migrationCommits` / `migrationCommitFloor`：它读取时忽略这些字段，下一次由旧版本写入 ledger 时会以自己的 document 重新序列化，**未知顶层 metadata 会因此丢失**（迁移后的卡片字段、revision、`executions` 不受影响）。旧版本完全不触碰 `path-migration-audit/`。

因此回退与再升级按以下策略保留证据：

1. 回退前复制 `$DSH_HOME/task-board/ledger-v2.json` 与整个 `path-migration-audit/` 到独立目录（例如 `var/state/.../layout/c2/rollback-evidence-<时间>/`）；这是权威历史快照。
2. 回退期间审计以该复制件与投影目录为准；旧版本不会写迁移标记，也不会改写历史 `executions`。
3. 重新升级到含本 action 的版本后，已迁移字段仍是新路径；再执行一次同范围会全部 `no-op` 并留下 `no-op` 回执，不会重复改写。
4. 旧版本已丢掉的 ledger 标记无法凭空恢复；对应历史 `committed` 投影会显示 **`unverifiable`**（note 说明标记轮转/缺失），**不会显示 `failed`**。需要「可复核」时以回退前复制件为准，必要时人工比对 auditId/afterHash。
5. 不做历史执行清理；回退/再升级都不改 `executions`。

## 8. 已知限制

- 只处理三个明确前缀；旧 `/data/workspace` 等不处理，避免泛化。
- ledger 与投影是两个文件：只有 ledger 提交是原子的；投影靠 `pending → committed/failed/unverifiable` + auditId/afterHash/floor 恢复，不声称跨文件原子。
- `migrationCommits` 有界保留 20 条 + 精确 floor；更老的只剩投影（`unverifiable` 而非 `failed`）。需要长期可复核留档，执行前复制 `path-migration-audit/` 与 ledger。
- 没有 UI 按钮；这是运维 action，预览与审计是只读路由。
- 单请求 ≤500 卡；省略 `taskIds` 且看板超过 500 张会拒绝，必须分批。
