# BetterDSH 真实 vendored board 接线补验


> 说明（2026-12-04）：为压缩仓库体积，`docs/board-integration-evidence/` 原始证据已从仓库与提交历史中移除；本文的结论与断言按当时固定副本记录，不再随证据目录附送。
2026-11-21，NAS；基线 `799afcec9966612c39c4ec933441424180fdc004`。原卡唯一 owner 在原会话续做有限补验，写入仅限 `/data/workspace/state/betterdsh-20261120/task-runtime`。本轮承接已接受的原生 services/API 业务方法层，**不重复其 run-07 全套，不重跑旧 163 测试，不替换既有候选包**。

## 目标、状态和可接受结论

BetterDSH 的整体方向是降低任务推进和回收结果所需的人工注意力。本 owner 负责其中“原任务追加与通知可靠性”一项，不负责其它 BetterDSH 分支。本轮仅补主管审查指出的真实 board rework/ledger/runner 接线缺口。

**实际 vendored board + 原生服务接线通过，未部署。** 最终证据目录为 [run-03](</data/workspace/state/betterdsh-20261120/task-runtime/board-integration/run-03/>)。同一隔离卡的基线执行与追加执行均由真实 runner 读取原生历史后结算；测试没有写 succeeded，没有使用 record-external-outcome/move-done，也没有向账本手写基线执行。重放相同 follow-up 请求及重新打开候选队列后再重放，均未新增执行、prompt 或原生事件。

这只填补上一轮 JSON board stand-in 的接线缺口。原生会话创建和固定模型选择仍有明确测试适配；完整 Host/Web/Typert、生产权限配置、真实通知和任意工具副作用 exactly-once 不在结论内。再次归档 writer 仍未知。

## 实际接口与源码关联

- 候选原样发布模块 `vendor/task-board/lib/index.js`（包 `@linxin666/dsh-client-ui-task-board@0.4.15`）通过其真实 `apply` 装配。原生 Cordis 持有 plugin 生命周期，发布真实 taskBoard service；未抽取/改写 HostTaskLedger、TaskBoardHostService 或 HostExecutionRunner。
- 基线卡通过实际 board `apply(create)`、`apply(run)` 创建和执行。追加通过实际 extension capability `tasks.rework`，调用候选 `createFollowUpQueue` 中同样的同步登记合同。返回时已检查真实 ledger-v2.json 包含新增 execution ID；此时 execution 尚未 ended。
- board 的定时器按真实逻辑读取 roster、调用 runner.inspect，使用原始原生 `WebController.follow` 的 snapshot 及 `HistoryController.events/projections`。原始 session JSONL 中有 inbox/claim/step/assistant/turn/end；runner 据此结算并触发真实 onExecutionSettled。
- 两轮执行只创建一个 worker session；第二轮复用它，保留原始执行、initiatedBy、rework.instructions 中的请求 marker。看板状态、真实 settlement 事件及最终磁盘账本互相对应。
- 当前安装 manifest 仍是 `dsh-task-center@0.2.10`，repository 为 `ssh://git@gitea/zzl/dsh-task-center.git`。只读核验，不编辑安装目录；Git 验证源是现有候选克隆，不将安装目录视为本轮部署。

[来源指纹 sources.json](</data/workspace/state/betterdsh-20261120/task-runtime/board-integration/run-03/sources.json>)记录实际解析路径、同代原生模块版本、vendored board 发布文件和候选 adapter/测试脚本 SHA256。对应入口在脚本中为 import 后的真实导出；controller 内部发布 JS 使用精确 file URL，仍有升级时重核内部路径的维护成本。

## 执行与验收证据

唯一新增入口是 [board-integration.mjs](</data/workspace/state/betterdsh-20261120/task-runtime/repo/scripts/board-integration.mjs>) 与 [run-board-integration.mjs](</data/workspace/state/betterdsh-20261120/task-runtime/repo/scripts/run-board-integration.mjs>)。运行目录必须位于 board-integration 子目录；父 runner 拒绝已存在目录，子进程用 wx 独占标记。环境变量 DSH_HOME/TMPDIR 均精确校验在本次 fixture 内，DSH_TEST_MODULE_ROOT 只读解析同代已安装依赖。没有修改 profile、连接当前运行 Host API 或读取凭据。

实际命令（仓库为 cwd）：

```sh
node scripts/run-board-integration.mjs /data/workspace/state/betterdsh-20261120/task-runtime/board-integration/run-03 > ../board-integration/run-03-launch.log 2>&1
```

重现时必须换用从未创建的新运行目录。父进程为测试子进程设定 35 秒上限；每轮 settlement 仅订阅等待一次，12 秒超时，不通过反复查询人为推进或写回结论。board 原有 roster 定时器按 1 秒配置实际运行，结束时随 board dispose 清理；没有另建常驻 agent/轮询服务。

[process.json](</data/workspace/state/betterdsh-20261120/task-runtime/board-integration/run-03/process.json>)记录子进程命令、参数、cwd、非秘密环境、PID、exit、signal 与进程消失检查。最终父/子退出码均为 0，无 signal；主脚本退出后不存在残留子进程。

| 有界断言 | 证据 |
|---|---|
| 基线由真实 runner 结算 | baseline-board.json；onExecutionSettled；原生完成 turn；ledger 原始基线 |
| 追加真实登记至同一原生 step，再由 runner 结算 | registered-board.json；real-rework-returned 收据；对应 inbox ID/turn/step/assistant/turn-end；final-board.json |
| 同请求重放与队列重开去重 | result.json 的 before/after：执行数、事件数、prompt 次数、provider 次数均相同；始终只创建一个 session |

[机器结果](</data/workspace/state/betterdsh-20261120/task-runtime/board-integration/run-03/result.json>)和[原始日志](</data/workspace/state/betterdsh-20261120/task-runtime/board-integration/run-03/raw.log>)记录上述断言；[原始接线收据](</data/workspace/state/betterdsh-20261120/task-runtime/board-integration/run-03/receipts.jsonl>)保存原生 follow/page 返回内容与真实 board settlement；[原生事件读回](</data/workspace/state/betterdsh-20261120/task-runtime/board-integration/run-03/native-events.json>)对应 sessions 下实际 JSONL。磁盘 ledger 位于本次 home/task-board/ledger-v2.json，**不是生产任务账本**。docs/board-integration-evidence 保留最终固定副本和源文件校验值，提交无需依赖可变生产数据。

本轮“成功”只表示真实 runner 对合成执行的原生生命周期结算；隔离 fixture 中配置 goalVerification=false、goalRunEnabled=false，未做产物验收或模型评审。不存在测试人工赋 succeeded 后冒充 runner 结果。

## 保留的测试边界

- local gateway 为进程内 allowlist 接线：invoke/stream 直接委托已安装官方业务实现，没有网络连接当前 Host，没有 Typert schema/鉴权或 GUI。
- session create 使用官方 SessionCommandController.create；其 activation resolver 由测试适配到真 AgentRegistry.create，指定固定本地 LlmAdapter。不是完整 ApiSessionAgentController 的 profile/preset/default-model 路径。
- LLM 是 deterministic 固定文本，无付费 provider。真 native tool executor 已装配，但未执行业务工具。
- 文本附件/上传与 webServer route register 是窄替身。HTTP 服务器未启动；注册的 route 只保存在测试集合用于清理验证。modelCatalog 提供固定本地选择，卡没有钉住 model/preset/permission override；如 runner 意外请求 permission/goal 命令会抛错，不伪装执行成功。
- 没有归档/恢复场景、没有 push，也没有启动 scheduler 的真实计划。归档保护插件仍原样装配；上一轮已接受的相关验证不重复。
- 队列重开在同一测试进程完成，只证明候选记录重新加载后的同请求去重，不增加跨进程/断电保证。

## 失败尝试、修正与清理

run-01 在 create 输入缺必填 description 时直接拒绝；这是手写测试调用遗漏前置字段，补齐合成输入，没有修改产品 API。run-02 已由真实 runner 完成两次执行，但测试错误地要求 step/start 在 user/message 之后；原生 JSONL 明确 step/start 在前。修正断言为按持久 inbox 中的 message ID 找所属 turn，再验证同 turn 的 step/start、user/message 和 completed turn/end，未改变原生顺序或注入事件。不同失败均保存原始日志、failure.json 和退出清理信息，不反复运行同一未修复错误。

[cleanup.json](</data/workspace/state/betterdsh-20261120/task-runtime/board-integration/run-03/cleanup.json>)记录 activeTimers=0、registeredRoutes=0、所有创建 agent 已 dispose、networkListenersStarted=0；父 runner 检查 PID 不存在。两次失败尝试也由 finally 清理，进程记录 exit=1，不伪装通过。

本轮没有产品缺陷需要修补；仅新增测试、报告及固定证据。旧 run-07、原 HOST_INTEGRATION_REPORT、旧 acceptance、候选 tgz 和产品源码保持原样。[完整性复核](</data/workspace/state/betterdsh-20261120/task-runtime/repo/docs/board-integration-evidence/integrity.json>)逐项核验旧交付指纹、实际 board/adapter 与旧 tgz 字节一致、原生 JSONL 等于 query 读回、ledger 等于最终快照，并被动确认写范围内无其它残留进程。

## 交付、回退与下一步

在既有分支 `fix/followup-archive-reconciliation-20261120` 提交新增文件；精确 commit 与改动文件 hash 见独立 board-integration-acceptance.json。工作树交付时干净。原包不重打、不改版本，新增脚本不宣称已包含于旧包。

回退仅需撤销本轮测试/证据提交，不涉及产品或服务回滚。隔离 fixture 作为审查证据保留，无常驻进程需要移交。

本轮补验完成后由原任务自动回报主管。若后续要做完整 Host 网关、浏览器或真实通知验收，应按已披露清单另行限定授权；本轮不自动扩大，也不重复派发原卡或恢复其它归档会话。
