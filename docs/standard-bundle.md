# Standard DSH Bundle Checklist (`package.json` Merge Guide)

> 0.3.0 起本插件不再有任务面板：`scripts/build-client.ts`、`tsconfig.client*.json`、厂商看板客户端与面板文案均已移除。0.3.1 起 `client/index.js` 恢复，但只做会话深链导航（`dsh.client.platform: web`、`exports ./client`、`files: client`），不注册 slot/面板。本文其余 client 清单（`client/src/**`、面板 locale key 等）仍只作历史记录。

This document lists the `package.json` metadata fields the coordinator should merge when consolidating `dsh-task-center` (`0.2.0`) as a standard installable DSH bundle.

Reference bundles inspected on this host:
- `/data/dsh/plugins/dsh-plantuml/package.json` (`exports ./icon`, `exports ./locale/*.json`, `icon`, `dsh.manifestVersion: 1`)
- `/data/dsh/plugins/dsh-a2ui/package.json` (`files`, `engines`, `license`, `repository`)

## Fields to Merge into `package.json`

| Field | Suggested Value | Notes |
|---|---|---|
| `name` | `"dsh-task-center"` | Unique package / bundle id |
| `version` | `"0.2.0"` | Merged release absorbing `@linxin666/dsh-client-ui-task-board` `0.4.15` |
| `private` | `false` | Must not be `true` so DSH plugin manager can install from git/bundle |
| `license` | `"MIT"` | Matches `LICENSE` (with `Apache-2.0` third-party attribution in `NOTICE.md`) |
| `author` | `"zzl"` | Matches `LICENSE` copyright holder |
| `repository` | `{ "type": "git", "url": "ssh://git@gitea/zzl/dsh-task-center.git" }` | Gitea SSH repository URL |
| `homepage` | `"https://gitea/zzl/dsh-task-center#readme"` | Derived conservatively from `ssh://git@gitea/zzl/dsh-task-center.git` |
| `bugs` | `{ "url": "https://gitea/zzl/dsh-task-center/issues" }` | Derived conservatively from repository URL |
| `icon` | `"./icon.svg"` | 24×24 `currentColor` icon at package root |
| `exports` | Includes `"./icon": "./icon.svg"` and `"./locale/*.json": "./locale/*.json"` | Keep `"."`, `"./client"`, `"./package.json"` alongside `./icon` and `./locale/*.json` |
| `files` | Include standard bundle assets and `vendor` | Ensures `icon.svg`, `locale/`, `docs/`, `README*`, `CHANGELOG.md`, `NOTICE.md`, `LICENSE` ship in tarballs |
| `engines.dsh` | `">=0.2.2-rc.1 <0.3.0-0"` | Matches `MERGE-SPEC.md` (`DSH 0.2.2-rc.1`) and `dsh-a2ui` |
| `engines.node` | `">=22"` | Matches `MERGE-SPEC.md` (`node >= 22`) and current `package.json` |
| `dsh.manifestVersion` | `1` | Standard DSH bundle manifest version (same as `dsh-plantuml`) |

## Suggested `package.json` Snippet

> Note: Keep existing `type`, `description` (update if desired to mention Task Board + Supervisor + Cron + Notifications), `main`, `scripts`, `dependencies` (including `marked` / `@deepseek-ai/schemastery` if required by host build), `peerDependencies`, `dsh.bundle`, and `dsh.client` from the coordinator's W1/W2 integration.

```json
{
  "name": "dsh-task-center",
  "version": "0.2.0",
  "private": false,
  "license": "MIT",
  "author": "zzl",
  "repository": {
    "type": "git",
    "url": "ssh://git@gitea/zzl/dsh-task-center.git"
  },
  "homepage": "https://gitea/zzl/dsh-task-center#readme",
  "bugs": {
    "url": "https://gitea/zzl/dsh-task-center/issues"
  },
  "icon": "./icon.svg",
  "exports": {
    ".": "./lib/index.mts",
    "./client": "./client/index.js",
    "./package.json": "./package.json",
    "./icon": "./icon.svg",
    "./locale/*.json": "./locale/*.json"
  },
  "files": [
    "lib",
    "modules",
    "client",
    "vendor",
    "locale",
    "docs",
    "icon.svg",
    "cordis.patch.yml",
    "README.md",
    "README.zh.md",
    "CHANGELOG.md",
    "NOTICE.md",
    "LICENSE"
  ],
  "engines": {
    "dsh": ">=0.2.2-rc.1 <0.3.0-0",
    "node": ">=22"
  },
  "dsh": {
    "bundle": {
      "patch": "./cordis.patch.yml"
    },
    "client": {
      "platform": "web",
      "inject": [
        "@deepseek-ai/dsh-client-ui-layout",
        "@deepseek-ai/dsh-client-ui-renderer",
        "@deepseek-ai/dsh-client-ui-sidebar",
        "@deepseek-ai/dsh-client-ui-slots"
      ]
    },
    "manifestVersion": 1
  }
}
```

## Notes on Conservative Choices

1. **`locale/{zh,en}.json` structure**: Top-level `"meta": { "title", "description" }` is preserved for DSH's bundle metadata reader (consistent with `dsh-plantuml`, `dsh-a2ui`, `dsh-ops-center`, `dsh-context`, and `vendor/task-board`), while all UI copy keys from `client/src/translations.ts` and panel-level board keys are placed under flat `"taskCenter.*"` keys so they never collide with `"taskBoard.*"`.
2. **`files` array**: Includes `"vendor"` (same pattern as `dsh-plantuml`) so `vendor/task-board/lib`, `vendor/task-board/locale`, `vendor/task-board/LICENSE`, and `vendor/task-board/package.json` are guaranteed to be packaged. If minimizing tarball size later, `"vendor"` may be narrowed to `["vendor/task-board/lib", "vendor/task-board/locale", "vendor/task-board/LICENSE", "vendor/task-board/package.json"]` once W1/W2 confirms no runtime reads from `vendor/task-board/src`.
3. **`homepage` & `bugs`**: Derived from `ssh://git@gitea/zzl/dsh-task-center.git` using Gitea's standard web URL layout (`https://gitea/zzl/dsh-task-center#readme` and `.../issues`); adjust protocol/host if the local Gitea web interface uses a different hostname.
