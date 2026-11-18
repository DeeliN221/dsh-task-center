# 合并规格：dsh-task-center 吸收 task-board

目标：一个插件完成看板与主管的全部工作。一个仓库、一个 bundle 补丁、一个客户端资产。

## 交付形态

| 项 | 合并后 |
|---|---|
| npm 包 | `dsh-task-center`（唯一） |
| 宿主入口 | `lib/index.mjs`，内部挂载 `vendor/task-board/lib/index.js` 的 `apply`，由本插件 provide `taskBoard` 服务 |
| 客户端资产 | `client/index.js`，一个文件内含两个 `window.__ModuleLoader__.load()`：`dsh-task-center` 与 `@linxin666/dsh-client-ui-task-board` |
| patch | `cordis.patch.yml` 只有一行 `dsh-task-center`；不得再出现 `ui-task-board` |
| 工具 | 8 个 `task_board_*` 与 5 个 `supervisor_*` 全部保留，名称与参数不变 |
| 数据 | 继续读写 `/data/dsh/task-board`（经配置项定位），既有卡片、执行记录、调度不得丢 |

## 硬约束

1. 不修改、不迁移、不清洗 `/data/dsh` 下的生产数据；只读引用 `task-board/` 作夹具来源。
2. 不重启 `dsh-nas` 容器，不切换线上 profile，不删除现有 `@linxin666/dsh-client-ui-task-board` 安装（回滚依赖它）。
3. 包内不得写死个人绝对路径：`/data/dsh/*` 一律改为从 `DSH_HOME` 推导，站点差异放进 patch config。
4. 服务名 `taskBoard`、工具名 `task_board_*`、客户端模块 id、locale key 一律不改。
5. `node >= 22`，DSH `0.2.2-rc.1`；不新增运行时依赖（`marked` 已随 vendor 提供）。
6. 不做无关重构；每处改动都要能指回本规格的某一条。

## 本地补丁（vendor）

`vendor/task-board/lib/client.js` 原则上保持上游逐字，唯一例外是标签栏折叠：

| 位置 | 上游 | 本地 |
|---|---|---|
| 标签栏容器 | `jsxs("div", {"data-dsh-part":"tag-filter"})` | `jsxs("details", …)` |
| 标签栏标题 | `jsx("span", {className: tagFilterLabel})` | `jsx("summary", …)` |
| 看板列 | `COLUMNS` 五列（含 backlog） | `COLUMNS` 四列（backlog 保留在账本枚举里，只是不展示） |

配套样式由 `client/src/client.mjs` 的 `BOARD_CSS` 注入（`details[data-dsh-part="tag-filter"]`），不写在 vendor 里。合并上游新版本时，这两处改动需要重新施加；除此之外 vendor 必须逐字一致，`scripts/verify-bundle.mjs` 的 `vendor.board-entry` 检查覆盖入口导出。

## 工作流与写范围

| 流 | 目录 | 产出 |
|---|---|---|
| W1 host | `lib/**`、`modules/**`、宿主侧测试 | 单次 apply 同时挂看板宿主与主管，`taskBoard` 只出现一次 |
| W2 client | `client/**`、`scripts/build-client.mjs` | 单客户端资产、两个模块注册、构建脚本可重复 |
| W3 standards | `icon.svg`、`locale/**`、`README*`、`CHANGELOG.md`、`LICENSE`、`NOTICE` | 标准 bundle 清单文件，供主控合并 `package.json` |
| W4 fixtures | `test/fixtures/**`、`scripts/replay-board.mjs`、`docs/regression.md` | 生产快照夹具与只读回放核对脚本 |

`package.json` 由主控统一改，任何子流程不要动。

## 验收

```sh
node --test modules/**/*.test.mjs client/src/*.test.mjs client/test/*.test.mjs
node scripts/replay-board.mjs --fixture test/fixtures/task-board-sample.json   # 卡片数、状态分布与快照一致
grep -c "ui-task-board" cordis.patch.yml                                      # 必须 0
grep -rn "/data/dsh" lib/ modules/ | grep -v test                             # 仅允许经 DSH_HOME 推导
node scripts/build-client.mjs --check                                         # 生成的 client/index.js 与仓库一致
```

浏览器验收（主控执行）：一个客户端资产加载两个模块，看板与任务中心两个面板同时可用。

## 回滚

线上保留旧 bundle；新包以独立版本安装，失败则 `plugin_manager remove_bundle dsh-task-center` 后装回 `0.1.2` 归档包，数据目录不动。
