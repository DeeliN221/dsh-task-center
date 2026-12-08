# 合并规格：dsh-task-center 吸收 task-board

目标：一个插件完成看板与主管的全部工作。一个仓库、一个 bundle 补丁。0.3.0 起为 host-only：不再提供看板/任务面板类浏览器 UI；
0.3.1 起唯一的浏览器能力是「会话深链导航」（`client/index.js`，无面板、无侧栏菜单）。

## 交付形态

| 项 | 合并后 |
|---|---|
| npm 包 | `dsh-task-center`（唯一） |
| 宿主入口 | `lib/index.mts`（`pnpm build:host` emit 出运行时 `lib/index.mjs`），内部挂载 `vendor/task-board/lib/index.js` 的 `apply`，由本插件 provide `taskBoard` 服务 |
| 浏览器 UI | 无面板（0.3.0 起）：看板/任务面板、厂商看板客户端、侧栏入口与会话行定时标记均已移除，展示交给 Obsidian TaskNotes。0.3.1 起 `client/index.js` 只做一件事——读 `?session=<id>` / `dsh-session-target` cookie 并打开该会话，不渲染任何界面 |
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

`vendor/task-board/src` 是嵌入看板宿主半的维护入口；生成物只允许经 `node scripts/build-vendor.ts` 重建。客户端（`src/client/**`、`lib/client.js`、`types/client`）已在 0.3.0 删除，历史布局说明仅作记录。

| 位置 | 上游 | 本地 |
|---|---|---|
| 标签栏容器 | `jsxs("div", {"data-dsh-part":"tag-filter"})` | `jsxs("details", …)` |
| 标签栏标题 | `jsx("span", {className: tagFilterLabel})` | `jsx("summary", …)` |
| 看板列 | `COLUMNS` 五列（含 backlog） | `COLUMNS` 四列（backlog 保留在账本枚举里，只是不展示） |

网络补丁落在 `src/host-routes.ts`（强 ETag、条件 GET、无体 304）、`src/core/controller.ts` 和 `src/core/remote-transport.ts`（严格增量合并、单飞、可见性与验证器）。Host 的 `lib/board-validator.mjs` 由状态路由和插件增量路由共享；无法证明 revision 间隙时显式 fallback 到条件整读。

`scripts/build-vendor.ts` 从 `vendor/task-board/src` 生成唯一的宿主 bundle `vendor/task-board/lib/index.js`，并为三个变更过的 transport 源文件生成声明（不产出 source map / 声明 map；宿主共享模块 `lib/board-validator.mjs`、`modules/cron/auth.mjs` 以 external 引用）。构建工具使用 rolldown 1.2.19 与 TypeScript 6.0.3，可经 `DSH_BUILD_MODULE_ROOT` 指向独立工具目录；不再需要 lightningcss / marked。`--check` 重建到内存并逐字比较。`verify-bundle` 继续核对嵌入入口导出与「只有深链导航」的客户端形态：`client/index.js` 必须存在并注册 `dsh-task-center` 与 `dsh-session-links-navigation` 两个模块 id，且不得出现看板/面板厂商客户端、`dsh-scheduled-mark`、`session-links-status` 与已删除的宿主面板路由。

## 工作流与写范围

| 流 | 目录 | 产出 |
|---|---|---|
| W1 host | `lib/**/*.mts`、`modules/**/*.mts`（emit 出提交的 `*.mjs`）、宿主侧测试 | 单次 apply 同时挂看板宿主与主管，`taskBoard` 只出现一次 |
| W2 无 UI | `client/index.js`（0.3.1 起只有会话深链导航；0.3.0 删除的 `client/src/**`、`scripts/build-client.ts`、厂商看板客户端不再恢复） | 无面板、无侧栏 tab、无 client 构建链；深链模块只打开会话并清 URL |
| W3 standards | `icon.svg`、`locale/**`、`README*`、`CHANGELOG.md`、`LICENSE`、`NOTICE` | 标准 bundle 清单文件，供主控合并 `package.json` |
| W4 fixtures | `test/fixtures/**`、`scripts/replay-board.ts`、`docs/regression.md` | 生产快照夹具与只读回放核对脚本 |

`package.json` 由主控统一改，任何子流程不要动。

## 验收

```sh
pnpm -s run typecheck                                                        # 宿主 .mts 类型门禁
pnpm -s run build:host                                                       # emit 运行时 .mjs
node --test modules/**/*.test.ts modules/*.test.ts
node scripts/replay-board.ts --fixture test/fixtures/task-board-sample.json   # 卡片数、状态分布与快照一致
grep -c "ui-task-board" cordis.patch.yml                                      # 必须 0
grep -rn "/data/dsh" lib/ modules/ | grep -v test                             # 仅允许经 DSH_HOME 推导
node scripts/build-vendor.ts --check                                         # 嵌入看板宿主 bundle 与仓库一致
```

浏览器验收（主控执行）：一个客户端资产加载四个模块，看板与任务中心两个面板同时可用，会话行首的定时标记可见。

## 回滚

线上保留旧 bundle；新包以独立版本安装，失败则 `plugin_manager remove_bundle dsh-task-center` 后装回 `0.1.2` 归档包，数据目录不动。
