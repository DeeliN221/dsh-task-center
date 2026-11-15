# 回滚：`dsh-task-center` 0.2.x → 0.1.2

回滚目标：让 profile 重新指向 0.1.2 的 bundle 与 `@linxin666/dsh-client-ui-task-board` 面板，**数据目录一个字节都不动**。
上线流程见 [docs/deploy.md](deploy.md)。

## 1. 触发条件

以下任一命中即回滚，不要现场改包或反复重试（判定表见 [docs/deploy.md](deploy.md) 第 7 节）：

- `verify-bundle.mjs` / `package-bundle.mjs` 未通过就误装；
- 宿主启动报 `taskBoard` 重复 provide、`inject` 未满足、`apply` 抛错；
- GUI 面板缺失、出现两套看板、客户端模块加载失败；
- 8 个 `task_board_*` 或 5 个 `supervisor_*` 工具缺失；
- `/plugins/dsh-task-center/state` 报错；
- 看板卡片数、执行记录与上线前基线不一致。

## 2. 回滚原则

1. **只改绑定，不改数据**：`/data/dsh/task-board`、`/data/dsh/supervisor`、`/data/dsh/cron`、`/data/dsh/sessions` 全程只读；
2. **旧包始终在位**：`/data/dsh/plugins/dsh-task-center`（0.1.2）与 `/data/dsh/plugins/dsh-task-center-gui-0.1.2-213968be8456`（归档，含 `release.json`）都不删除；
3. **不卸载 `@linxin666/dsh-client-ui-task-board`**：回滚后的看板依赖它提供 `taskBoard`；
4. 回滚只前进不回退文件版本：0.1.2 与 0.2.x 共用 task-board `0.4.15` 与 `ledger-v2.json` `schemaVersion: 7`，无需 schema 降级。

## 3. 回滚步骤

### 3.1 记录现场（先做，避免二次破坏）

```sh
TS=$(date +%Y%m%d-%H%M%S)
sha256sum /data/dsh/plugins/dist/dsh-task-center-0.2.0.tgz        # 留作复盘
cp -a /data/dsh/profiles/web/package.json      /data/dsh/profiles/web/package.json.rb-$TS
cp -a /data/dsh/profiles/web/cordis.patch.yml  /data/dsh/profiles/web/cordis.patch.yml.rb-$TS
cp -a /data/dsh/plugins/dsh-task-center        /data/dsh/plugins/dsh-task-center.rb-$TS
```

若 0.2.x 装在新目录（`/data/dsh/plugins/dsh-task-center-0.2.0-<sha8>`），保留该目录与 tgz，不删。

### 3.2 解除新 bundle 绑定

```text
plugin_manager remove_bundle  target=dsh-task-center
```

执行后立刻核对 `/data/dsh/profiles/web/package.json`：

- `dependencies` 中不再有 `dsh-task-center`；
- `dsh.profile.bundles` 中不再有 `dsh-task-center`；
- 若 `remove_bundle` 连带删除了 `/data/dsh/plugins/dsh-task-center` 目录，用 3.1 的 `.rb-$TS` 快照或 0.1.2 归档目录恢复：

```sh
cp -a /data/dsh/plugins/dsh-task-center.rb-$TS/. /data/dsh/plugins/dsh-task-center/
```

### 3.3 恢复 0.1.2 绑定

编辑 `/data/dsh/profiles/web/package.json`（或由插件管理写入等价内容）：

```json
"dependencies": {
  "@linxin666/dsh-client-ui-task-board": "0.4.15",
  "dsh-task-center": "link:/data/dsh/plugins/dsh-task-center"
}
```

```json
"dsh": { "profile": { "bundles": [
  "@deepseek-ai/dsh-base",
  "@deepseek-ai/dsh-web-app",
  "@linxin666/dsh-client-ui-task-board",
  "dsh-task-center"
] } }
```

要点：

- `dsh-task-center` 指回 `link:/data/dsh/plugins/dsh-task-center`（0.1.2 内容，`package.json.version` 应为 `0.1.2`）；
- 必须把 `@linxin666/dsh-client-ui-task-board` 加回 `dsh.profile.bundles`，否则看板服务无人提供；
- `/data/dsh/profiles/web/cordis.patch.yml` 的 `- id: dsh-task-center` 配置段（`supervisor`/`cron`/`notifications`）保持原样，0.1.2 读取同一批键。

核对版本：

```sh
node -p "require('/data/dsh/plugins/dsh-task-center/package.json').version"   # 0.1.2
```

### 3.4 生效

宿主进程重载后 profile 树重组，`0.1.2` 的 `apply` 生效；浏览器刷新后拉取 0.1.2 的 `client/index.js`。
重载窗口由主控执行，本文档不含重启命令。

## 4. 回滚验证现象

| # | 现象 | 判定方式 |
|---|---|---|
| 1 | bundle 列表恢复为 `@linxin666/dsh-client-ui-task-board` + `dsh-task-center` `0.1.2` | `plugin_manager list_bundles` |
| 2 | 侧栏「看板」和「任务中心」两个面板恢复 | GUI 目视 |
| 3 | 8 个 `task_board_*` 与 5 个 `supervisor_*` 工具齐全，无重复 | 新会话工具列表 |
| 4 | 卡片与执行记录与回滚前基线一致 | `node scripts/replay-board.mjs --board /data/dsh/task-board --expected /tmp/task-board-baseline.json` 退出码 0 |
| 5 | `ledger-v2.json` 的卡片数、`revision` 未下降，数据目录无新增文件 | 只读查看 `/data/dsh/task-board` |
| 6 | 宿主日志无 `taskBoard` 冲突、无未满足 `inject` | 宿主日志 |

## 5. 回滚后仍然不可用

1. 只停用 `dsh-task-center`，保留 `@linxin666/dsh-client-ui-task-board` 一个 bundle：看板可用、任务中心面板缺失，属可接受降级；
2. 两个 bundle 都停用时：工具与面板不可用，但 `/data/dsh` 数据完好，禁止手工改动账本；
3. 把 `verify-bundle.mjs` 的 FAIL 清单、宿主日志片段与包 `sha256` 交回主控，修好后按 [docs/deploy.md](deploy.md) 重新走一遍，新目录名带新的 `<sha8>` 后缀，避免覆盖现场。

## 6. 数据目录（全程不动）

| 路径 | 内容 | 回滚时动作 |
|---|---|---|
| `/data/dsh/task-board/ledger-v2.json` | 看板账本（`schemaVersion: 7`，卡片刻度） | 只读核对 |
| `/data/dsh/task-board/scheduler-v2.json` | 调度游标 | 只读核对 |
| `/data/dsh/supervisor/` | 主管设置与通知状态 | 不读写 |
| `/data/dsh/cron/` | 脚本调度任务与路由 | 不读写 |
| `/data/dsh/sessions/` | 会话记录（通知回读） | 不读写 |

## 7. 事后记录

1. 在 `CHANGELOG.md` 或看板卡记录：回滚时间、触发现象、包 `sha256`、`release.json` 的 `sourceRevision`；
2. 保留 0.2.x 的 tgz、`.rb-$TS` 快照与基线 JSON，供复盘与二次上线比对；
3. 不删除任何 `/data/dsh` 数据与归档目录。
