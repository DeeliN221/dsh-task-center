# 去 UI 化提案：TaskNotes 管展示，DSH 只做执行与桥（待批）

背景：2026-12-05 用户拍板——TaskNotes 已是完善的任务管理体系（另队维护），DSH 侧不再重复维护看板 UI，
最多只做数据桥接，展示全部交给 TaskNotes。

## 1. 现在仓库里有哪些 UI

| UI | 归属 | 体量 |
|---|---|---|
| 看板面板 / 侧栏 tab / 设置页（截图那个 kanban） | 上游 `@linxin666/dsh-client-ui-task-board` 的客户端，被我们 vendored 重打包 | `vendor/task-board/lib/client.js` ≈ 700 KB |
| 任务中心面板（任务/定时/通知/设备/文件预览） | 我们自己的 `client/src/*` | `client/index.js` ≈ 1.09 MB，源码 ≈ 2.5k 行 |
| 会话行首「定时任务」日历标记 | 我们自己加的 `scheduled-mark` 模块 | 小 |

三者都注册在同一个 client 资产里；`package.json` 的 `dsh.client` 决定 DSH 是否加载它。

## 2. 去 UI 后的形态

![host-only](</home/xbugs/dsh/zzl/workspace/var/state/tasknotes-bridge-20261205/diagrams/06-no-ui.png>)

保留（Host 半，无界面）：
- 看板执行服务与账本 `ledger-v2.json`、`task_board_*` 工具、会话执行与结算；
- cron 调度、通知 worker、supervisor（跨设备/追加要求/协调）；
- tasknotes 桥与三个工具、写回。

移除：
- `dsh.client` 与整份 client 资产（含 vendor 看板客户端）；
- `client/src/**`、`scheduled-mark`、client 构建链（build-client / check-client-asset）与客户端测试；
- `verify-bundle` / `package-bundle` 里对 `client/index.js` 的必检项；
- cordis.patch 的 client 相关配置。

## 3. 原来 UI 的功能去哪

| 功能 | 替代 |
|---|---|
| 任务创建 / 编辑 / 排期 / 看板拖动 | TaskNotes（已有） |
| 卡片执行参数（工作区/模型/权限） | TaskNotes 可选 frontmatter（`dshWorkspace` / `dshModel` / `dshPermission`），桥读取；缺省用看板默认 |
| 启动执行 | 对话里 agent 调 `tasknotes_import(run:true)`；可选 TaskNotes 字段 `dshRun: true` 一次性触发（桥消费后清空） |
| 执行状态 / 结果 / 会话 | 写回 `dshState` / `dshSession` / `dshUpdated`，Obsidian 属性与看板直接显示 |
| 定时任务编辑 | 对话/工具；或 TaskNotes `recurrence` 任务由桥映射成看板 cron（后续） |
| 通知历史 | 写回字段 + ntfy 推送；面板去掉 |
| 远程设备/会话 | 工具 `supervisor_remote` / `supervisor_status`；面板去掉 |
| 文件预览 | 会话里直接打开 |
| 会话行定时标记 | 去掉（信息在笔记侧） |
| **权限确认门（高危卡）** | **唯一硬缺口，见第 4 节** |

## 4. 两个必须先定的点

**A. 权限确认门**：现在“卡片绑定权限高于会话默认”时必须由人在 GUI 确认才会执行（工具刻意不提供确认）。
没有 UI 后：
- 方案 A1（推荐）：桥只建“≤ 会话默认权限”的卡；需要更高权限的工作不建卡，直接由 agent 在对话里执行。
  代价：高危卡不再走看板，权限确认退回 DSH 的审批弹窗。
- 方案 A2：留一个极简确认页（只为确认门存在），违背“无 UI”但风险最低。
- 方案 A3：复用 DSH 基座审批事件做确认（要改基座，改动最大）。

**B. 执行参数来源**：TaskNotes 可选字段 vs 一律看板默认 vs 对话指定。推荐前者（字段缺省即默认）。

## 5. 分阶段

1. **P1.5 字段化**：桥读取 `dshWorkspace/dshModel/dshPermission/dshRun`；写回键注册为 TaskNotes 展示字段
   （只显示不编辑），让 TaskNotes 侧完整呈现执行态。
2. **P2 关 UI**：`dsh.client` 撤下（或加 `ui.enabled:false` 开关默认关）→ 真实页面验证：侧栏不再有任务面板、
   工具照常、写回照常。此阶段可回滚（旧版本包）。
3. **P3 删代码**：删除 client 源码/资产/构建脚本/测试、vendor 看板客户端、verify 与 pack 的 client 必检项；
   `package.json` 去掉 `./client` 导出与 `dsh.client`；文档与 README 同步；发 0.3.0（破坏性：前端消失）。
4. **P4 回填缺口**：按第 4 节落实权限确认与执行参数的最终方案。

## 6. 收益与代价

收益：少维护 ~2.5k 行客户端 + 1.09 MB 资产 + 上游 700 KB 看板客户端；版本只需管宿主半与桥；
UI 迭代交给 TaskNotes 团队。
代价：DSH 内没有看板/任务面板；高危卡确认门要重做；文档与验收流程要改；属于破坏性版本（0.3.0）。

## 7. 决策与阶段（2026-12-05 更新）

已定：执行参数用 TaskNotes 可选字段（已随 0.2.25 实现）；S7 权限门用 A1′（桥拒绝高权限导入，转对话执行）；
S4 cron 以看板为主；S9 保留父子并发；S5/S10 不建总览页；S8 暂不写回远端结果。

阶段（注意：DSH 的 `dsh.client` 是安装级开关，没有运行时开关）：

1. **0.2.25（已完成）**：桥支持 `dshWorkspace/dshModel/dshPermission` 与 A1′ 权限拒绝；UI 不动。
2. **0.2.26（已完成代码）**：`package.json` 去掉 `dsh.client`（UI 不再加载），客户端文件暂留仓库以便回滚；
   调整 verify/pack 的 client 必检项为“存在但未启用”的说明性检查；装到 home 实例验证：侧栏无任务面板、看板不可用、工具与写回照常（设备验证待做）。
3. **0.3.0（代码已就绪，分支 remove-client-20261205）**：删除 `client/**`、build-client / check-client-asset、客户端测试、
   vendor 看板客户端与相关 vendor 构建段；包变 host-only；破坏性版本。待 0.2.26 设备验证通过后合并。
4. 回滚：0.2.26 阶段可装回 0.2.25；0.3.0 后只能装回旧版本包。
