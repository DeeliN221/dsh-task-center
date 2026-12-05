# 0.2.26 安装验证清单（host-only，无浏览器 UI）

目标：确认去掉 `dsh.client` 之后，任务面板/看板不再出现，但执行账本、工具与 TaskNotes 写回照常。
本清单只做验证与回滚；不验证的部分不要临时改生产配置。

## 0. 前置（必须先做，否则装上后“看不见任务”）

1. TaskNotes 设置 → Task Properties → 新增用户字段：显示名「交给 DSH」、属性名 `dsh`、类型 Boolean、默认 false；
   Modal Fields → Sync User Fields，让它在任务弹窗出现。
2. `cordis.patch.yml` 的 `tasknotes` 段：
   ```yaml
   tasknotes:
     enabled: true
     vaultPath: /mnt/c/Users/xbugs/Documents/notes/content
     writeBack: true
     candidateDays: 7
   ```
3. 确认桥的映射目录可写：`$DSH_HOME/tasknotes/links.json`（默认由 home 推导）。
4. 备份当前已装版本与 profile 配置（回滚用）。

## 1. 安装

- 本地包：`/tmp/dsh-task-center-pack/dsh-task-center-0.2.26.tgz`（或按发布流程从 Release 装）。
- 记录安装前后的 `package.json` 版本、插件目录、DSH 重启时间。

## 2. 验证项（逐条打勾）

| # | 检查 | 期望 |
|---|---|---|
| 1 | 刷新 DSH 页面 | 左侧/侧栏不再有「任务看板」「任务中心」入口；会话行首没有定时日历标记 |
| 2 | 打开任意会话工具列表 | 出现 `task_board_*`、`supervisor_*`、`tasknotes_*`；不依赖面板 |
| 3 | 对话：`tasknotes_scan` | 列出勾了 `dsh` 的笔记；候选列表非空时只列不导 |
| 4 | 勾一条任务 → `tasknotes_import(path)` | 返回 cardId；笔记属性出现 `dshCard`、`dshState: todo` |
| 5 | `tasknotes_import(run:true)` 或 `task_board_run` | 真实执行一次；笔记 `dshState` 变 running→done/failed，`dshSession` 有会话 id |
| 6 | 执行中刷新 Obsidian | 属性 `dshUpdated` 在变化（写回去抖 ≤1s + 轮询） |
| 7 | 高权限用例 | 笔记写 `dshPermission: danger-full-access` 而会话默认更低 → import 报“高于会话默认…请在对话里执行”，不建卡 |
| 8 | 重启 DSH | 桥自动恢复；已链接笔记继续写回；`links.json` 未损坏 |
| 9 | 旧看板账本 | `$DSH_HOME/task-board/ledger-v2.json` 仍在，卡与执行记录未丢 |

## 3. 回滚

- 装回 0.2.25 包（含 `dsh.client`：面板与看板恢复）。
- 关掉 `tasknotes.enabled`，桥停止；`links.json` 保留不影响看板。

## 4. 通过标准

第 2 节 1–9 全部符合，且没有出现：
- 工具列表里缺少 `task_board_*`（说明 host 半没起来）；
- 笔记被改写正文/status/dateModified（说明写回越界）；
- 看板账本卡片数变化异常（说明重复建卡）。

## 发布物（2026-12-05）

- Release：https://github.com/DeeliN221/dsh-task-center/releases/tag/v0.2.26
- 资产：`dsh-task-center-0.2.26.tgz`（1,804,107 B）、`SHA256SUMS`、`manifest.json`
- tgz SHA-256：`30181c3261a43f52e5cffbc7902cfa7ac31d0818522cd6580f5b1202e8dd0a32`
- 已知副作用：重写历史时 v0.2.x 旧 tag 指向被更新，GitHub 上原有的旧 Release 已不在（标签仍在）。
  需要旧包时用 0.2.23 的 tarball（`workspace/var/state/plugin-sync-20261204/tarballs/`）或按旧 tag 重建源码包。

## 静态验证（2026-12-05，已做）

- 解包 `dsh-task-center-0.2.26.tgz`：`package.json` version=`0.2.26`、`dsh.client` 不存在、`exports` 只有
  `.` / `./package.json` / `./icon` / `./locale/*.json`、`main=./lib/index.mjs`；`client/` 目录仍在包内（回滚用，但不加载）。
- DSH 客户端装载器的权威说明：`@deepseek-ai/dsh-client-modules`（0.2.3-alpha.3）的 Node half
  「scans the host Loader's entries for packages declaring `dsh.client`, composes the …」，
  证据见 `profiles/web/node_modules/.pnpm/@deepseek-ai+dsh-client-modules@*/node_modules/@deepseek-ai/dsh-client-modules/lib/types/index.d.ts:2`。
  没有 `dsh.client` 声明的包不会被扫描进客户端模块集合，因此安装 0.2.26 后不会出现任何任务面板/看板。
- Host 半的可用性由仓库单测覆盖：`modules/composition.test.ts` 走真实 vendored board 的 apply / 工具注册，
  `modules/tasknotes/*.test.ts` 覆盖桥的扫描、导入、写回与权限门。
