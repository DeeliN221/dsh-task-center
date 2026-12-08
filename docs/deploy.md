# 上线与验收：`dsh-task-center` 0.2.x（吸收 task-board）

> **本文只作 0.2.x 历史记录**：0.3.0 起不再有面板与看板客户端，0.3.1 起的浏览器半只有 `client/index.js`
> 的会话深链导航（无面板、无侧栏、无 `ui-task-board` 第二个模块）。现行口径见 `MERGE-SPEC.md`
> 与 `docs/tasknotes-ui-removal.md` 第 8 节。

本文档给主控与执行者一套可重复的上线流程：只读检查 → 打包 → 备份 → 安装 → 生效 → 验证现象 → 失败判定。
回滚见 [docs/rollback.md](rollback.md)。

## 1. 范围与前提

| 项 | 要求 |
|---|---|
| 包 | `dsh-task-center` `0.2.x`，唯一 bundle，`cordis.patch.yml` 只有一行 `id: dsh-task-center` |
| 宿主 | DSH `>= 0.2.2-rc.1`（`package.json.engines.dsh`），Node `>= 22` |
| 客户端 | 单资产 `client/index.js`，一个文件注册 `dsh-task-center` 与 `@linxin666/dsh-client-ui-task-board` 两个模块 |
| 数据 | `/data/dsh/task-board`、`/data/dsh/supervisor`、`/data/dsh/cron`、`/data/dsh/sessions` 原样读写，**不做迁移** |
| 旧包 | `@linxin666/dsh-client-ui-task-board` 的安装**保留**，回滚依赖它 |

本流程不重启 `dsh-nas` 容器、不改线上 profile 之外的任何配置；生效时机由主控确认窗口决定。

## 2. 上线前检查（全部只读）

在待发布仓库根目录执行：

```sh
# (1) 清单与合流检查：必须 Result: PASS，退出码 0
node scripts/verify-bundle.ts

# (2) 采集数据基线（写到 /data/dsh 之外）
node scripts/replay-board.ts --board /data/dsh/task-board --json > /tmp/task-board-baseline.json

# (3) 打标准 bundle 包并校验内容
node scripts/package-bundle.ts --out /data/dsh/plugins/dist
```

期望：

- (1) 输出 `Summary: 22 checks — 22 PASS, 0 FAIL` 与 `Result: PASS`；
- (2) 生成 `totalTasks` / `byStatus` / `executionsByResult` 基线，供上线后比对；
- (3) 打印 `tarball` 绝对路径、`sha256` 与 8 项 `PASS`，并给出可直接使用的 `file:` 安装串。

任一条退出码非 0 就停止上线：`verify-bundle.ts` 的 FAIL 项直接指向未合流的工作流（`package.json` 清单、`cordis.patch.yml`、`client/index.js`、宿主 `lib/`、可移植路径、`locale/`、`vendor/`）。

```sh
sha256sum /data/dsh/plugins/dist/dsh-task-center-<version>.tgz   # 必须与 (3) 打印值一致
```

## 3. 备份最小集

只备份“绑定”和“旧包”，不复制运行时账本：

```sh
TS=$(date +%Y%m%d-%H%M%S)
cp -a /data/dsh/profiles/web/package.json       /data/dsh/profiles/web/package.json.bak-$TS
cp -a /data/dsh/profiles/web/cordis.patch.yml   /data/dsh/profiles/web/cordis.patch.yml.bak-$TS
cp -a /data/dsh/plugins/dsh-task-center         /data/dsh/plugins/dsh-task-center.bak-$TS
```

现状参考（2026-11-14 只读核对）：

- profile 依赖：`"dsh-task-center": "link:/data/dsh/plugins/dsh-task-center"`；
- profile bundle 列表同时含 `@linxin666/dsh-client-ui-task-board` 与 `dsh-task-center`；
- 回滚归档目录：`/data/dsh/plugins/dsh-task-center-gui-0.1.2-213968be8456`（`release.json` 标注 `version: 0.1.2`）。

## 4. 安装与更新（固定位置）

原则：**插件只有一个位置** `/data/dsh/plugins/dsh-task-center`，它同时就是 git 检出目录。更新是让这个目录前进，不新建版本目录、不动 profile 的 `node_modules`。

```sh
# 在宿主进程内执行
cd /data/dsh/plugins/dsh-task-center
git fetch origin && git reset --hard origin/master
ln -sfn /data/dsh/vendor/dsh-task-center-deps/node_modules node_modules
```

**两个入口必须同时指向这个目录**，否则启动时会被改回去：

| 文件 | 键 | 值 |
|---|---|---|
| `/data/dsh/plugin-links.json` | `dsh-task-center` | `/data/dsh/plugins/dsh-task-center` |
| `/data/dsh/profiles/web/package.json` | `dependencies["dsh-task-center"]` | `link:/data/dsh/plugins/dsh-task-center` |

`/app/service/run.py` 的 `ensure_plugin_links()` 每次启动都会按 `plugin-links.json` 重建 `/app/profile-template/node_modules` 的符号链接，所以**改 profile 自己的 `node_modules` 无效**，必须改上表两个文件；改错了重启后会自动退回旧目标。

依赖来自 `/data/dsh/vendor/dsh-task-center-deps/node_modules`（含 `@deepseek-ai/dsh-llm`、`dsh-session`、`dsh-tools` 等宿主包）。依赖不全时启动日志会报 `failed to import: ERR_MODULE_NOT_FOUND`，面板随即 404，而其余路由仍返回 403——看到这个组合先查 `node_modules`。

`dsh.profile.bundles` 保留 `dsh-task-center`，**移除** `@linxin666/dsh-client-ui-task-board`（否则两个面板与两个 `taskBoard` 提供者同时存在）；`dependencies` 里 `@linxin666/dsh-client-ui-task-board` **不要删**，回滚要用。

`/data/dsh/profiles/web/cordis.patch.yml` 的 `- id: dsh-task-center` 配置段（`supervisor.*`、`cron.*`、`notifications.*`）随版本保持原样：配置键在 0.1.2 与 0.2.x 之间一致。

回滚：`git reset --hard v0.2.6`（或任一 tag）后重启；`plugin-links.json` 与 `profiles/web/package.json` 都有 `.bak` 备份，不需要改回版本目录。

## 5. 生效方式

1. 宿主进程重载后，profile 树才按 `dsh.profile.bundles` → `cordis.patch.yml` 重新组装，新 `apply` 才执行；
2. 浏览器刷新后才会拉取新的 `client/index.js`（一个资产两个模块）；
3. 本文档**不含**重启命令：容器重载、上线窗口与回退由主控执行，避免误重启影响其他会话。

## 6. 验证现象（逐条可观察）

| # | 现象 | 判定方式 |
|---|---|---|
| 1 | `dsh-task-center` 为 `0.2.x`，bundle 列表不再含 `@linxin666/dsh-client-ui-task-board`，但 `dependencies` 仍保留该包 | `plugin_manager list_bundles` + 读 `package.json` |
| 2 | 侧栏同时出现「任务中心」与「看板」两个面板，来自同一份客户端资产 | GUI 目视 + 浏览器网络面板只有一次 `/plugins/dsh-task-center/client.js` |
| 3 | 工具表齐全：8 个 `task_board_*`（`list`/`get`/`create`/`update`/`set_parent`/`run`/`manage`/`schedule`）+ 5 个 `supervisor_*`（`coordination`/`follow_up`/`notification_retry`/`remote`/`status`） | 新会话工具列表 |
| 4 | 路由可用：`/plugins/dsh-task-center/panel`、`/state`、`/action`、`/notifications` 均返回 200，且 `state` 含 `supervisor`/`cron`/`notifications` 三段 | HTTP 请求或 GUI 面板数据自更新 |
| 5 | 数据未漂移：`totalTasks`、`byStatus`、`executionsByResult` 与 `/tmp/task-board-baseline.json` 完全一致 | `node scripts/replay-board.ts --board /data/dsh/task-board --expected /tmp/task-board-baseline.json` 退出码 0 |
| 6 | 宿主日志无 `taskBoard` 重复 provide、无未满足 `inject`、无 `ui-task-board` 加载记录 | 宿主日志 |

## 7. 失败判定

命中任一条件即停止上线并按 [docs/rollback.md](rollback.md) 回滚，不做“再试一次”。

| 现象 | 判定 |
|---|---|
| `verify-bundle.ts` 任一 FAIL，或 `package-bundle.ts` 报告缺件 | 包不完整，禁止安装 |
| `plugin_manager install_bundle` 报 `engines.dsh` 不满足、包解析失败 | 版本或打包不匹配 |
| 宿主启动报 `provide` 冲突 / `taskBoard` 重复注册 / `inject` 缺失 | 宿主 `apply` 未合流 |
| GUI 控制台报模块加载失败、两个面板缺一、或出现两套看板 | 客户端资产或 bundle 绑定未生效 |
| 8 个 `task_board_*` 或 5 个 `supervisor_*` 有缺失 | 工具面不完整 |
| `replay-board` 与基线不一致，或 `ledger-v2.json` 卡片数下降 | 数据异常，立即回滚并只读排查 |
| `/plugins/dsh-task-center/state` 500 或超时 | 宿主路由未挂载 |

## 8. 兼容性与数据

- 0.1.2 与 0.2.x 都通过 task-board `0.4.15` 读写同一份 `ledger-v2.json`（`schemaVersion: 7`），因此**不需要迁移脚本，也不存在降级转换**；
- 上线与回滚都不触碰 `/data/dsh/task-board`、`/data/dsh/supervisor`、`/data/dsh/cron`、`/data/dsh/sessions`；
- 归档保留 `release.json`（`version` / `sourceRevision` / `preparedAt` / `owner`）以便追溯，见 `prepare-candidate.py` 的既有约定。

## 9. 回滚

一旦判定失败，按 [docs/rollback.md](rollback.md)：停用新 bundle → 恢复 0.1.2 绑定与 `ui-task-board` 行 → 重载 → 用第 6 节现象表反向确认。
