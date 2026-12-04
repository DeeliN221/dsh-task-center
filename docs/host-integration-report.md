# BetterDSH 原生 Host services/API 集成补验


> 说明（2026-12-04）：`docs/host-integration-evidence/` 原始证据已从仓库与提交历史中移除；本文结论按当时固定副本记录。

2026-11-20，NAS，同一 owner 原会话返工。基线候选 `dfceda26861cc480e8b98d8371344e780fae0594` / `0.2.11-betterdsh.1`。本阶段只补测试与证据，没有改变产品范围、运行代码或生产实例。最终补验提交见交付根目录的 `host-integration-acceptance.json`；旧 REPORT.md 和 acceptance.json 保持原样。

## 结论与验收层级

**原生服务层集成通过；完整部署 Host/网关/浏览器 E2E 未执行。** 最终运行是 `host-integration/run-07`。三个独立 Node 进程真实装配 Cordis 和同代 DSH 服务，共 16 个阶段断言（含重复重启断言及清理审计）。没有重跑上一阶段的 163 测试，也不将本轮计数叠加为新的产品回归总数。

真实持久化替换了上轮关键内存 fixture：JSON storage + domain + WorkspaceRegistry、SessionStore + JSONL persistence、SessionProjectionRegistry、SessionQueryEngine、AgentRegistry + AgentLoop、LlmRuntime + 原生工具执行器。实际通过官方 WorkspaceCommands、SessionCommandController、ApiSessionList 与原始 ArchivedSessionGate 执行。所有 dsh 模块解析到当前 `0.2.2-rc.1`，Cordis `4.1.0`，测试 Node `24.11.1`；源码路径和 SHA 见 [原生来源指纹](</data/workspace/state/betterdsh-20261120/task-runtime/host-integration/native-provenance.json>)。

本轮没有启动第二套 Web GUI，也没有尝试复制生产 profile。选择发布包的原生服务装配是为了精确控制持久化和进程退出边界，不能据此声称完整 `dsh web` 启动不受支持。无需重编译。对已安装 controller 的内部发布 JS 通过 file URL 导入，未经修改；这不是稳定公共 export，后续升级需复核文件路径与合同。

## 哪些是真实实现，哪些仍为替身

| 边界 | 实际运行内容 | 不可外推的范围 |
|---|---|---|
| 生命周期 | 真 Cordis plugin 注入、Fiber ACTIVE、AgentHandle disposal、分阶段 OS 进程退出 | 不含 Launcher/profile 配置装载及 Web 热更新 |
| 会话执行 | 真 AgentLoop inbox/claim/turn/step、LlmRuntime、原生工具执行器 | 确定性本地 LlmAdapter 只返回固定文本；无付费供应商或业务工具 |
| 会话/工作区 | 真 JSONL 与 storage-domain 文件、官方 archive/unarchive、跨进程冷读、查询投影 | 全部是授权目录内的合成 session/workspace；不触碰业务会话 |
| API 业务方法 | 原始 SessionCommandController.prompt、WorkspaceCommands、ApiSessionList、归档 gate | 直调业务方法；loopback JSON transport 是测试接线，Typert 路由鉴权和完整 Remote schema 未测 |
| 候选逻辑 | 原样运行 followups、session-admission、notifications | 看板同步 registration 用持久 JSON stand-in；不代表 vendored runner、权限 UI 或真实排程联调 |
| 来源/附件 | 真实 user/message 持久事件供来源检查 | UUID、scheduled/report RPC 标识由测试输入；没有启动生产 scheduler；附件是拒绝非文本的替身，未测上传 |
| 通知出口 | 真实 localhost TCP/HTTP，销毁成功响应连接、HTTP 503/200，队列落盘 | push 服务为隔离 receiver；没有发 IM、真实用户聊天、ntfy 或正式推送 |

测试 runner 只接受授权根目录的子目录，每个运行目录 `run.lock` 以 wx 创建，避免覆盖旧证据；监听仅 127.0.0.1 随机端口，每个阶段有 45 秒进程上限。所有请求内容为合成测试文本。基线已安装 manifest 仍为 `0.2.10`，未切换日常插件。

## 已覆盖路径与原始证据

1. **原生 gate 的负向对照。** 对已归档合成原会话调用官方 prompt，真正入队并被 driver claim，最终原生 turn/end=blocked，step/start 为零。没有修改门禁或人工插入这些事件。
2. **明确继续、精确恢复、真实启动。** 合成 owner 先产生一个 UUID user RPC 的真实 user/message 与模型步骤，来源检查据此授权；候选调用官方 unarchive 精确恢复 worker，unrelated 始终归档。原请求 marker 通过官方 prompt 入队，真实 step/start 和完成输出落盘，候选观察 started=true。三个进程总计只发生一次 unarchive、一次看板 stand-in 登记、一次该 marker 的 user/message。
3. **自动来源不能恢复。** 通过同样的原生消息路径提交 scheduled/report 来源标识，restorationAuthorization 拒绝。普通回报指向已归档 unrelated 时返回 archived，事件数量未增加。这里覆盖来源检查和通知 adapter，不冒充完整 scheduler 实测。
4. **接受成功但响应丢失。** localhost receiver 执行官方 prompt、等待 AgentLoop idle 并 flush 后销毁 HTTP 响应连接。客户端得到 fetch failed，chat 保持 uncertain；同轮 push receiver 返回 503，push 为 retry。下一进程在 owner 未附着时调用原生 SessionQueryEngine.readSession 读 JSONL 收据，chat 变 sent、attempts 仍为一次，无新 prompt；push 独立重试到 200。
5. **持久队列与重启。** 第一进程用真实 inbox.append 写入待处理消息并 flush，以预期退出码 73 跳过 AgentHandle 正常 dispose。正常 dispose 会取消 pending，因此不能用它伪装崩溃。下一进程从原目录重新装配服务，恢复的 inbox 恰有该 pending 一条。**resume 本身不被宣称会自动唤醒 driver**；测试随后提交新的显式合成 wake 消息，原 pending 被真实消费一次并产生模型步骤。第三进程再次只读确认原 pending 和 follow-up marker 各出现一次 user/message，同请求再次 enqueue/tick 不登记第二个执行。这不是任意模型/工具副作用 exactly-once 的证明；workerCumulativeSteps 为 worker 累计步数，不是 pending 独占步数。
6. **另一方向的部分失败。** archived chat 保持 archived，push receiver 返回成功并记录 sent；无关会话的 archive 位跨进程保持。仍不将通知成功当产物验收，也不将 turn/end 当进程终止证据。

[机器运行结果](</data/workspace/state/betterdsh-20261120/task-runtime/host-integration/run-07/result.json>)包含每项断言及通知前后状态；[接收与恢复收据](</data/workspace/state/betterdsh-20261120/task-runtime/host-integration/run-07/receipts.jsonl>)包含实际请求序列。会话原始 JSONL 留在 [sessions](</data/workspace/state/betterdsh-20261120/task-runtime/host-integration/run-07/sessions/>)；[官方冷读快照](</data/workspace/state/betterdsh-20261120/task-runtime/host-integration/run-07/cold-before-resume.json>)和 verify-session-*-events.json 为 query API 读回证据，未自行构造事件。三个阶段原始 stdout/stderr 为 [prepare.log](</data/workspace/state/betterdsh-20261120/task-runtime/host-integration/run-07/prepare.log>)、[restart.log](</data/workspace/state/betterdsh-20261120/task-runtime/host-integration/run-07/restart.log>)、[verify.log](</data/workspace/state/betterdsh-20261120/task-runtime/host-integration/run-07/verify.log>)。

[processes.json](</data/workspace/state/betterdsh-20261120/task-runtime/host-integration/run-07/processes.json>)记录独立 PID 和退出码；[cleanup.json](</data/workspace/state/betterdsh-20261120/task-runtime/host-integration/run-07/cleanup.json>)证明 PID 不存在且所有本轮 listener 端口连接被拒绝。退出码 73 是脚本显式设计的进程边界，不是假装异常进程通过；它测试 flush 后的进程重启，不代表断电/半写/磁盘损坏测试。

## 失败尝试与修正记录

未覆盖失败证据，也没有把 mock 更名为 E2E。bootstrap 初期修正了 Cordis 不存在 start/stop、并行 await 未保证依赖 ACTIVE 的测试装配；每次都在新的隔离目录。后续 run-01 缺原生工具执行器，原生循环在 gate 前 error；run-02 未调用 ApiSessionList.initialize，预检无法取得完整绑定；run-03 重放时遗漏 restore 参数，正确触发 input-conflict；run-04 文本附件替身未声明 imageLimits，原生冷投影拒绝；run-05 无关会话一直空白，原生惰性持久化未生成磁盘会话，收尾读回报 not-found。修正均限测试装配和输入；run-06 全程通过；只读复核后将“二次重启不重复执行”的测试标签收紧为“不重复对应 marker 消息”，最终 run-07 再次通过。没有候选产品修补。

## 复现与变更

从候选仓库运行（新目录，不复用 run-07）：

```sh
node scripts/run-host-integration.mjs /data/workspace/state/betterdsh-20261120/task-runtime/host-integration/review-new-run
```

脚本使用既有测试 resolver 只读引用 runtime 同代模块，DSH_HOME/TMPDIR 均指向授权范围；不安装依赖、不拉取远端、不读取生产凭据。保留原始失败目录以供复核。新增文件仅为：

```text
scripts/host-integration.mjs
scripts/run-host-integration.mjs
docs/host-integration-report.md
docs/host-integration-evidence/  # 固定最终结果、收据、清理、原生日志和来源副本
```

本轮没有改 lib、modules、vendor、client、package.json，运行修复仍是基线提交 dfceda2。原安装候选 tgz 及其 SHA256 保持；无需以相同版本重打一个内容不同的包。补验脚本在新 Git 提交中，不声称包含于旧 tgz。

## 剩余部署与真实通知验收清单

- 完整隔离 Host/profile 的 plugin mount、Typert session/workspace 端点 schema 与鉴权，follow-up tool/HTTP action 和真实 vendored board runner 共同接线；当前合成 board 未覆盖该层。
- 在独立授权维护窗口安装固定 SHA 的候选后，验证插件加载、真实 UI 状态和回退；本阶段没有批准或执行生产安装。
- 用户明确指定的测试会话/接收人下，验证真实聊天和 push、实际接收、超时/去重、跨 worker 路由。当前只证明本地 receiver 和原生 inbox 接受。
- 浏览器实际操作：归档原因/可操作恢复状态、明确继续的入口、权限确认、归档祖先/后代保守处理；本轮无浏览器。
- 真实 scheduler/IM/其他入口的来源格式与授权合同；未知格式继续 fail-closed，不用测试 UUID 推断所有入口兼容。
- 完整 Host 非正常退出与进程监督、取消后的后台任务终止；本轮仅控制性 flush 后退出，不代表全栈 crash/断电保证。

主管只读背景记录表明会话曾在恢复后再次归档，writer 来源尚未查明。本候选没有查明或修复该 writer，没有改 gate、排程、鉴权或生产设置；不能将本轮精确恢复成功解释为再次归档根因解决。

回滚：本轮只新增测试/证据文件，隔离源码中回退本轮提交即可；旧候选包未变。未来若部署产品候选，仍执行上一份可靠性合同的整包回退与 receipt-preserving 状态迁移纪律。本轮没有常驻进程需要运维接管。
