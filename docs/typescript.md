# TypeScript 源码约定

本仓库的一方源码全部是 TypeScript。运行时的 `*.mjs` 是构建产物，**不要手改**。

## 目录与产物

| 目录 | 说明 |
|---|---|
| `lib/**/*.mts` | 宿主入口与库模块（`index`、`board-routes`、`board-delta`、`board-validator`、`preview`、`vendor-board`） |
| `modules/**/*.mts` | 宿主功能模块：`supervisor/*`、`cron/*`、`notifications/worker` |
| `modules/**/*.test.ts` | 测试，Node 24 直接运行（类型擦除），导入 emit 出的 `.mjs` |
| `client/src/**/*.ts` | Web 客户端源码，由 `scripts/build-client.ts` 编译 + 内联成 `client/index.js` |
| `scripts/**/*.ts` | 开发脚本，Node 24 直接运行；脚本之间用 `.ts` 说明符，引用宿主模块用 `.mjs` |
| `vendor/task-board/**` | 上游 vendored 看板，按 `src/` 用 `scripts/build-vendor.ts` 重建，产物随仓库提交 |
| `client/index.js` | 由构建生成，`--check` 逐字节校验，不手工编辑 |

`tsc -p tsconfig.build.json` 在 `.mts` 旁 emit 同名 `.mjs`；emit 结果提交进仓库，因此 git 安装与
tarball 安装都不需要在目标机器上构建。

## 说明符规则

- 宿主源码之间：`from './board-validator.mjs'`（解析到 `.mts` 源码，emit 后指向 `.mjs` 产物）
- 测试 / 脚本引用宿主：`.mjs`；脚本之间：`.ts`
- client 源码之间：`.js`（`moduleResolution: bundler` 解析到 `.ts`，打包时内联）
- client 测试引用 client 源码：`.ts`
- vendor：`../vendor/task-board/lib/index.js`（类型经 `vendor/task-board/lib/index.d.ts` 转出）

## tsconfig 分层

| 文件 | 用途 |
|---|---|
| `tsconfig.json` | 宿主类型门禁（`lib` + `modules`），`noEmit` |
| `tsconfig.build.json` | 宿主 emit（去掉 `noEmit`） |
| `tsconfig.client.json` | client 源码类型门禁（DOM lib） |
| `tsconfig.client-build.json` | client 编译到 `.client-build/`（构建中间产物，git 忽略） |
| `tsconfig.dev.json` | 测试 + 脚本的类型检查（含 `allowImportingTsExtensions`），尚未纳入门禁 |

`strict`、`verbatimModuleSyntax`、`isolatedModules` 全开；`skipLibCheck` 打开是因为 vendored
声明内部按上游习惯用 `.ts` 说明符互相引用。

## 命令

```sh
pnpm -s run typecheck   # tsconfig.json + tsconfig.client.json + client 资产 --check
pnpm -s run build       # build:host（emit .mjs）+ build:client（重建 client/index.js）
pnpm -s test            # 先 build:host，再跑完整测试
pnpm -s run verify      # build-client --check、看板回放、verify-bundle
pnpm -s run pack        # 打 tarball 并按标准 bundle 清单校验
```

开发与门禁需要 Node 24+（`.ts` 直接运行靠类型擦除）；插件运行时本身仍只要求 Node 22+，
因为它执行的是提交在仓库里的 `.mjs`。

## 已知残留

- 测试与开发脚本是 `.ts`（可在 Node 24 直接跑），但尚未逐文件收紧类型，`tsconfig.dev.json`
  下仍有隐式 `any` 报错，属后续整理项；门禁只覆盖宿主与 client 源码。
- `modules/supervisor/test-support/register.mjs` 保持 `.mjs`：它是 `node --import` 的测试钩子。
- 9 项集成/回环测试在缺少真实 DSH Host 闭包的环境里为既有的红，与本仓库类型化无关，
  清单见 `CHANGELOG.md` 0.2.23 与提交说明。
