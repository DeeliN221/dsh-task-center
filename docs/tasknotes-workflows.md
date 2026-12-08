# 高频工作流规格（工具与交互）

依据：2026-12-05 你选出的高频故事 S1、S2、S3、S4、S5、S6、S8、S9、S10（S7 低频但存在，单列）。
每个故事写清：谁在哪个界面做什么 → 用哪些工具 → 写回到哪 → 失败怎么办 → 是否依赖我们的 UI。

## S1 日常规划（不进 DSH）

- 界面：Obsidian 右侧栏 TaskNotes 看板/日历。
- 交互：新建任务、拖状态、设 scheduled/提醒。
- 工具：无（TaskNotes 自身）。
- 数据：笔记 frontmatter。
- UI 依赖：无。

## S2 单条交办

- 交互示例：在任务弹窗勾「交给 DSH」→ 对话说“把示例任务那条交给 DSH 跑”。
- 工具序列：`tasknotes_scan`（确认勾选与路径）→ `tasknotes_import({path})` → 你点头后 `task_board_run({taskId})`；
  或一步 `tasknotes_import({path, run: true})`。
- 写回：`dshCard`、`dshState`（todo→running→done/failed）、`dshSession`、`dshUpdated`。
- 失败：未勾选 → 工具明确报错；建卡失败 → 返回错误、不写笔记；执行失败 → 写回 failed，保留会话 id。
- UI 依赖：无（0.2.24 已实现）。

## S3 批量交办

- 交互：勾多条 → “把 TaskNotes 里勾了 DSH 的都跑了，最多同时 3 个”。
- 工具序列：`tasknotes_scan` → 逐条 `tasknotes_import({key})`（或 path）→ 需要时逐条 run；agent 汇总每条 cardId/结果。
- 并发：agent 按对话里的上限分批；写入串行由桥保证。
- 失败：单条失败不阻塞其余；汇总标注失败原因。
- UI 依赖：无。

## S4 定时/重复

- 两种定时：
  - 一次性：`task_board_schedule({mode:'once', at})`（对话里给时间，agent 换算 epoch）；
  - 重复：`task_board_schedule({mode:'cron', cron:'分 时 日 月 周'})`。
- 交互：笔记里写意图（例如“每天 9 点”），对话里让 agent 设；或笔记 recurrence 由桥映射（待定）。
- 查看定时：`task_board_list` 过滤 scheduled，或问 agent；无面板后不能“一眼看全部”。
- 失败：cron 非法 → 工具报错；错过触发点不补跑（既有语义）。
- UI 依赖：现在有（cron 列表/编辑面板）。

## S5 执行中跟进

- 交互：“跑到哪了/多久/成功没”，或看笔记属性 `dshState`/`dshUpdated`。
- 工具：`tasknotes_status`（笔记↔卡片）、`supervisor_status`（设备/会话/通知）。
- 写回：看板订阅 → 去抖 800ms → 更新四个 `dsh*` 键。
- 失败：桥没启动 → 属性不更新；可让 agent 调一次工具触发对账（后续把 reconcile 暴露到 status 工具）。
- UI 依赖：现在有（看板/面板总览）。

## S6 返工/追加要求

- 交互：“让它把 X 补上”“重做一遍”。
- 工具：`supervisor_follow_up({taskId, text})` 追加到原会话；`task_board_rework` 复用卡会话返工。
- 写回：`dshState`/`dshUpdated` 随新执行更新。
- UI 依赖：无。

## S8 跨设备

- 交互：“在 work/mac 上跑这条”。
- 工具：`supervisor_remote({action:'list'})` → `create`/`prompt`；长期会话用 `history`/`cancel`；本机侧用 `supervisor_status` 汇总。
- 写回：目前桥只跟看板卡片；**远端执行结果没有写回笔记的通道**（缺口，见 D5）。
- UI 依赖：现在有（设备/会话面板）。

## S9 拆子任务

- 交互：“这件事拆成三步并行跑”。
- 工具：`task_board_create({parentId})` × N → `task_board_run(parentId)`（父卡并发子卡）。
- 写回：只有父笔记一条；子卡在账本里，笔记侧不可见（可选写回 `dshChildren`）。
- 失败：子卡失败不阻塞父卡结算，结果汇总在父卡执行摘要。
- UI 依赖：现在有（父子卡视图）。

## S10 通知与复盘

- 交互：完成/失败 ntfy 推送；问“上周跑了什么” → agent 汇总；或看笔记属性。
- 工具：通知 worker（自动）、`supervisor_notification_retry`、`task_board_list`、`supervisor_status`。
- 写回：`dshState` 即单条结论；批量历史只能查账本或 ntfy。
- UI 依赖：现在有（通知历史面板）。

## S7 高风险/高权限（低频但要有出路）

- 现状：卡片绑定权限 > 会话默认 → `task_board_run` 返回 confirmation-required → 只能人在 GUI 点确认。
- 无 UI 的候选方案：A1′ 拒绝并提示对话执行；A2 留极简确认页；A3 基座审批。

## 由这些规格推出的待定项

| 编号 | 决策 | 选项 |
|---|---|---|
| D1 | 定时任务以谁为主 | 只保留看板 cron（对话配置）／TaskNotes recurrence 映射成 cron／两者并存 |
| D2 | 子任务能力 | 保留父子卡并发（仅账本，无 UI 展示）／简化为单层卡 |
| D3 | 总览 | 接受“问 agent + 笔记属性”／要一个只读“执行流水”出口（不是看板） |
| D4 | S7 权限门 | A1′／A2／A3 |
| D5 | 跨设备结果写回 | 需要把远端执行结果也写回笔记／暂不做 |

## 决策结果（2026-12-05）

- D1 看板 cron 为主（对话配置）。
- D2 保留父子卡并发，笔记只写父卡。
- D3 问 agent + 笔记属性，不做只读流水页。
- D4 A1′：桥拒绝高于会话默认权限的导入，提示对话执行。
- D5 远端执行结果暂不写回笔记。
