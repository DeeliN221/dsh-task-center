# 合并规格：dsh-task-center 吸收 task-board

目标：一个插件完成看板与主管的全部工作。一个仓库、一个 bundle 补丁、一个客户端资产。

## 交付形态

| 项 | 合并后 |
|---|---|
| npm 包 | `dsh-task-center`（唯一） |
| 宿主入口 | `lib/index.mts`（`pnpm build:host` emit 出运行时 `lib/index.mjs`），内部挂载 `vendor/task-board/lib/index.js` 的 `apply`，由本插件 provide `taskBoard` 服务 |
| 客户端资产 | `client/index.js`，一个文件内含四个 `window.__ModuleLoader__.load()`：`dsh-session-links-navigation`、`dsh-task-center`、`@linxin666/dsh-client-ui-task-board`、`dsh-scheduled-mark` |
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

`vendor/task-board/src` 是嵌入看板的维护入口；生成物只允许经 `node scripts/build-client.ts` 重建。PR #5 的 toolbar 源码（`src/client/board/TaskBoard.tsx`、`src/client/board.module.css`）是本地布局基线，移植网络优化时保持逐字不变。任务中心自身的完整 layout 维护在 `client/src/client.ts`，本次从只读基线 `4a3ae76` 精确保留（blob `359cafe8af3f1a0ed4c6c7164a7887344d3cd936`）；不重放 `layout.patch`，不手改 `client/index.js`。既有布局语义：

| 位置 | 上游 | 本地 |
|---|---|---|
| 标签栏容器 | `jsxs("div", {"data-dsh-part":"tag-filter"})` | `jsxs("details", …)` |
| 标签栏标题 | `jsx("span", {className: tagFilterLabel})` | `jsx("summary", …)` |
| 看板列 | `COLUMNS` 五列（含 backlog） | `COLUMNS` 四列（backlog 保留在账本枚举里，只是不展示） |

网络补丁落在 `src/host-routes.ts`（强 ETag、条件 GET、无体 304）、`src/client/host-api.ts`（条件读取、插件 SSE/增量路径）、`src/core/controller.ts` 和 `src/core/remote-transport.ts`（严格增量合并、单飞、可见性与验证器）。Host 的 `lib/board-validator.mjs` 由状态路由和插件增量路由共享；无法证明 revision 间隙时显式 fallback 到条件整读。

`build-client` 先调用 `scripts/build-vendor.ts`，从 TS/TSX 与 CSS Modules 生成 `vendor/task-board/lib/{index,client}.js`，并为修改的四个 transport 源文件生成声明（不产出 source map / 声明 map，共 10 个 vendor 产物；宿主共享模块 `lib/board-validator.mjs`、`modules/cron/auth.mjs` 以 external 引用），再把 `client/src/*.ts` 经 `tsc -p tsconfig.client-build.json` 编译后内联、追加 `client/src/scheduled-mark.ts`，拼成插件 `client/index.js`；`--check` 重建到内存并逐字比较全部资产。构建工具使用 rolldown 1.2.19、lightningcss 1.33.0、marked 18.1.1、TypeScript 6.0.3，可经 `DSH_BUILD_MODULE_ROOT` 指向独立工具目录的 node_modules；不新增运行时依赖、不修改包版本。CSS 映射顺序固定、marked 使用稳定虚拟模块路径，构建产物不依赖工具目录位置。`verify-bundle` 继续核对嵌入入口导出。

## 工作流与写范围

| 流 | 目录 | 产出 |
|---|---|---|
| W1 host | `lib/**/*.mts`、`modules/**/*.mts`（emit 出提交的 `*.mjs`）、宿主侧测试 | 单次 apply 同时挂看板宿主与主管，`taskBoard` 只出现一次 |
| W2 client | `client/**`、`scripts/build-client.ts` | 单客户端资产、四个模块注册、构建脚本可重复 |
| W3 standards | `icon.svg`、`locale/**`、`README*`、`CHANGELOG.md`、`LICENSE`、`NOTICE` | 标准 bundle 清单文件，供主控合并 `package.json` |
| W4 fixtures | `test/fixtures/**`、`scripts/replay-board.ts`、`docs/regression.md` | 生产快照夹具与只读回放核对脚本 |

`package.json` 由主控统一改，任何子流程不要动。

## 验收

```sh
pnpm -s run typecheck                                                        # 宿主 .mts 与 client .ts 类型门禁
pnpm -s run build:host                                                       # emit 运行时 .mjs
node --test modules/**/*.test.ts client/src/*.test.ts client/test/*.test.ts
node scripts/replay-board.ts --fixture test/fixtures/task-board-sample.json   # 卡片数、状态分布与快照一致
grep -c "ui-task-board" cordis.patch.yml                                      # 必须 0
grep -rn "/data/dsh" lib/ modules/ | grep -v test                             # 仅允许经 DSH_HOME 推导
node scripts/build-client.ts --check                                         # 生成的 client/index.js 与仓库一致
```

浏览器验收（主控执行）：一个客户端资产加载四个模块，看板与任务中心两个面板同时可用，会话行首的定时标记可见。

## 回滚

线上保留旧 bundle；新包以独立版本安装，失败则 `plugin_manager remove_bundle dsh-task-center` 后装回 `0.1.2` 归档包，数据目录不动。
