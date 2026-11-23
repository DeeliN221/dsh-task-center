# Network transport port: Mac validation and handoff

Base: `gh/master` at `891dd29506497a5240b15caeed1353c299b2433d` (PR #5, reviewed head `feff7debe2b5958d9ba24fe86f653b414ebbf3dc`). Closeout branch: `fix/taskcenter-closeout-20261123`.

All builds and tests were run on the Mac with Node v26.6.0. The NAS source was read only to verify provenance and preserve layout; all source writes, builds and tests took place in the new isolated Mac worktree. No running profile installation, restart, deployment, release, version bump or CI change was performed.

## Behavior

- Idle board reads previously retransmitted a full snapshot; matching conditional reads now return a bodyless 304 and `cache-control: no-cache`.
- Board changes previously caused whole-document rereads; the plugin SSE now announces revision, ETag and changed/removed IDs. The client reads the proven delta and merges rows in server order. An unknown, expired, skipped-intermediate or incompatible ledger base explicitly falls back to a conditional full read.
- Receipt polls previously cloned composed messages and complete follow-up instructions; status/panel reads now use summaries, preserve counts, delivery status and pagination, and load full details by ID. `?records=1` retains the complete status shape.

## Build reproduction

The existing build-client command now rebuilds the embedded vendor first, then concatenates the plugin asset. Build-only tools are pinned in the source build script, without adding runtime dependencies or editing either package manifest. Install them in a separate tool directory, then set `DSH_BUILD_MODULE_ROOT` to that directory's `node_modules`:

```sh
pnpm --dir "$TOOLS" add rolldown@1.2.19 lightningcss@1.33.0 marked@18.1.1 typescript@6.0.3
DSH_BUILD_MODULE_ROOT="$TOOLS/node_modules" node scripts/build-client.mjs
DSH_BUILD_MODULE_ROOT="$TOOLS/node_modules" node scripts/build-client.mjs --check
node scripts/verify-bundle.mjs
node scripts/replay-board.mjs --fixture test/fixtures/task-board-sample.json
```

The build checks vendor JS and source maps, declarations and declaration maps for the four modified transport sources (12 vendor artifacts), as well as the concatenated client. CSS module exports are sorted; a stable virtual module identifies marked so isolated tool paths do not leak into artifacts. Source maps were checked for absolute Mac/tool paths.

## Earlier full-suite baseline comparison

Both runs used the same installed Mac host packages through `node_modules` and the test runner's existing `DSH_TEST_MODULE_ROOT` override. The pristine master was exported with `git archive` to an independent temporary directory; no other branch/worktree was modified.

```sh
DSH_TEST_MODULE_ROOT="$MAC_HOST/node_modules" \
  node --import ./modules/supervisor/test-support/register.mjs --test \
  modules/**/*.test.mjs client/src/*.test.mjs client/test/*.test.mjs
```

| Run | Tests | Pass | Fail | Skipped/cancelled |
|---|---:|---:|---:|---:|
| Pristine master | 176 | 171 | 5 | 0 |
| Port branch | 244 | 239 | 5 | 0 |

The failure sets are exactly equal: no new failures, with 68 additional passing tests. The older report of seven failures does not describe this Mac/real-master run. All five observed failures are existing fixtures without `ctx.inject`, while the actual master entry requires it:

- `modules/supervisor/coordination-wiring.test.mjs`: task-center exposes one coordination tool, keeps its state shape and scopes changes to the owner.
- Same file: bind refuses native children and unverifiable executions.
- Same file: a broken coordination store never prevents the rest of the plugin from loading.
- Same file: coordination can be disabled without touching the existing state contract.
- `modules/supervisor/unified-index.test.mjs`: actual index apply preserves legacy state and registers bounded authenticated cached panel.

The newly added route integration fixture models the real child injection and exercises both summary and full routes. Existing unrelated failing fixtures were retained.

Earlier worker gates (before final declaration/layout closeout): build-client and its byte-for-byte check pass; verify-bundle passes 22/22 checks; replay-board matches all 14 metrics (36 tasks, 62 executions). Generated transport smoke tests run against both the vendor asset and combined plugin asset, including hidden-tab catchup, no open-triggered read, validated ETag adoption, rejected-delta fallback and single-flight reconnects.

## Three byte observations after a future authorized rollout/restart

These are deterministic local test-fixture UTF-8 application payload bytes, before compression. Browser transfer sizes additionally include headers/framing and vary with HTTP version and compression; production task/receipt content determines actual payload sizes. The work here does not perform that rollout.

| Observe | Mac fixture result | Expected after rollout | Implementation |
|---|---|---|---|
| Idle conditional state GET | 304, body 0 bytes | Repeat with returned `If-None-Match`: only response headers, `no-cache`, same strong ETag; do not download a JSON body | `vendor/task-board/src/host-routes.ts`, `lib/board-validator.mjs` |
| One task title change | SSE frame 92 bytes; delta body 303 bytes; one changed task, one untouched task omitted | SSE contains IDs, no task payload; `board-delta?since=<prior revision>` contains changed rows/removals and current order/mirror. An unprovable base explicitly returns `fallback: true` | `lib/board-delta.mjs`, `lib/board-routes.mjs`, `vendor/task-board/src/client/host-api.ts`, `vendor/task-board/src/core/{controller,remote-transport}.ts` |
| Receipts status summary | 61,145 bytes default vs 1,069,875 bytes with `?records=1` (~17.50x smaller), using 200 receipts and 50 follow-ups | Default state omits composed messages and clips instruction previews while preserving counts/delivery; panel list keeps paging, `?section=notifications&id=...` and follow-up detail return complete content | `lib/index.mjs`, `modules/supervisor/{index,notifications,followups,panel-state}.mjs` |

Diagnostics are emitted by `modules/board/state.test.mjs`, `modules/board/routes.test.mjs` and `modules/supervisor/receipts-summary.test.mjs` so these measurements can be reproduced.

## Toolbar preservation and vendor source audit

Both protected files compare byte-for-byte equal to `gh/master`:

| Protected source | SHA-256 |
|---|---|
| `vendor/task-board/src/client/board/TaskBoard.tsx` | `5161232fd48d9ecbf6251c1dd3e3d66ea6f5a8cbbf93dd45a1879f5c26c84e98` |
| `vendor/task-board/src/client/board.module.css` | `9da8710e939d29b83ff5b9cf524dbc48e9fe10726f001805af5302d97c5e0f48` |

The only vendor source changes are:

- Modified `src/host-routes.ts`: shared state validator and bodyless 304.
- Modified `src/client/host-api.ts`: conditional reads, plugin SSE/delta endpoints and deferred delta validator adoption.
- Modified `src/core/controller.ts`: coalesced reads, validated delta merge, visibility handling and same-revision mirror updates.
- Added `src/core/remote-transport.ts`: wire types, sentinel and strict merge.

The regenerated toolbar retains compact toolbar layout, project/search controls, tag disclosure and Escape behavior. A pre-existing generated-literal sidebar assertion was replaced with evaluation of the generated ID declarations and actual native-tab registration; it continues to require `task-board:sidebar-right`, the matching guide ID and matching pane key.

## Closeout provenance and pending release closure

The original Mac checkpoint remains frozen; the closeout worktree snapshots every tracked/untracked WIP source file without copying node_modules or credentials. The original NAS transport commits are 156791c / 092c080 / 638e0a9. A source comparison found that the earlier Mac port had omitted the task-center layout from NAS base 4a3ae76: client/src/client.mjs is now the exact baseline blob 359cafe8af3f1a0ed4c6c7164a7887344d3cd936, with no layout.patch replay. The two missing English group labels (page actions and task-list actions) are supplied in client/src/translations.mjs. The two PR5 toolbar source files above remain byte-identical to canonical master.

Version and peer declarations remain unchanged in this source PR. The release engineer must set the intended 0.2.13 candidate against exact core 0.2.3 peers and verify a fresh installation and real Host/client closure. Tests against the source checkout or an older installed Host do not prove that release closure. No npm publication is performed here.

## Current isolated closeout checks

Node 26.6.0, one shared heavy-check lock, test concurrency one. Source build emits 12 vendor artifacts; byte-for-byte check passes; combined client is 989,577 bytes and registers three modules. The network/receipt suites passed 68 checks. Restoring the full layout revealed two missing English group labels; after adding them, all 16 client checks pass. Bundle verification passes 22/22 and replay matches all 14 fixture metrics. Four generated transport parity cases are repeated against the final asset before push. An initial isolated test without a React link did not start the client suite; the temporary link points only to the core test dependency installation and is excluded from Git.

No claim is made that the complete suite, a real browser, or the future 0.2.3/0.2.13 packed-install closure passed in this source closeout. The earlier baseline failure set remains separately attributed above.
