# dsh-task-center

Use the WebServer-admitted owner Peer supplied to the route handler; do not re-enter scoped Connection authentication. Reproduce the real-token Cookie E2E using DSH_CORE_ROOT, TC_ROOT and FTS_ROOT with the committed admitted-cookie.e2e.ts. Version 0.2.14 missed the strict consumer dependency boundary; this patch verifies actual Cookie exchange and HTTP routes.

Core 0.2.3 compatibility: cron and task-center HTTP guards use Connection source-and-identity admission and accept only a live owner. Older core request-rejection guards remain supported; unknown or failed admission is refused. No scheduler or listener changes are required.

仓库：[DeeliN221/dsh-task-center](https://github.com/DeeliN221/dsh-task-center) · 安装：`dsh plugin --profile web add ./dsh-task-center-0.2.18.tgz`（Release 产物）。

<img src="icon.svg" width="56" height="56" alt="Task Center plugin icon" align="right" />

Host-oriented **Task Center** bundle (`0.2.26`) for DeepSeek Harness (DSH): the **Task Board** execution host (absorbed from `@linxin666/dsh-client-ui-task-board` `0.4.15`), **Task Supervisor**, **Script Cron Scheduler**, **Managed Notifications** and the **TaskNotes bridge** in one repository and one bundle patch. Since `0.2.26` DSH loads no browser UI (`dsh.client` removed); presentation lives in Obsidian TaskNotes. The `0.3.0` branch removes the client code entirely.

[中文说明](README.zh.md)

## Visual map

<p align="center"><img src="docs/architecture.svg" alt="dsh-task-center architecture" width="100%" /></p>

The source for this diagram is [`docs/architecture.puml`](docs/architecture.puml). The private release path is shown in [`docs/release-flow.svg`](docs/release-flow.svg), with PlantUML source in [`docs/release-flow.puml`](docs/release-flow.puml).

## Reliability candidate (not deployed)

This checkout is an isolated BetterDSH reliability candidate. Read [the candidate contract and rollback guide](docs/followup-reliability.md) before installation. Archived sessions remain gated; only an explicitly authorized original-session restoration is eligible. Automatic completion notifications never restore sessions. Runtime registration, native execution, notification acceptance and artifact acceptance remain separate states.

## Release line

### 0.2.4

The current release removes the bottom “新建会话继续” continuation action from the conversation input dock. The session deep-link navigation remains available.

<p align="center"><img src="docs/release-flow.svg" alt="private bundle release flow" width="100%" /></p>

### 0.2.0 (Merged Edition)

`dsh-task-center` `0.2.0` absorbs `@linxin666/dsh-client-ui-task-board` `0.4.15` (vendored under `vendor/task-board/`) so one plugin provides both the `taskBoard` service and all supervisor, cron, and notification capabilities:

- **One npm / DSH bundle**: `dsh-task-center`
- **One host entry**: `lib/index.mts` mounts the absorbed Task Board host (`taskBoard` service), Supervisor, Cron scheduler, and Managed Notification worker in a single `apply`.
- **No browser UI (0.2.26+)**: `package.json` no longer declares `dsh.client`, so DSH loads no task panel or kanban. `client/index.js` stays in the package until 0.3.0 removes it; the TaskNotes bridge and the `task_board_*`/`supervisor_*`/`tasknotes_*` tools are the working surface.
- **Optional TaskNotes bridge** (`tasknotes`, off by default): a Boolean `dsh` user field on a TaskNotes note acts as the hand-off checkbox; `tasknotes_scan`/`_import`/`_status` turn it into a board card and write execution state back to the note's `dshCard`/`dshState`/`dshSession`/`dshUpdated` keys. See [the design](docs/tasknotes-bridge.md).
- **One patch row**: `cordis.patch.yml` declares only `dsh-task-center` (`ui-task-board` is no longer mounted separately).

## TypeScript sources and build

All first-party sources are TypeScript. Host modules live in `lib/**/*.mts` and `modules/**/*.mts` and are built with `pnpm build:host` (`tsc -p tsconfig.build.json`), which emits the shipped `*.mjs` files next to them; the emitted files are committed so a git or tarball install needs no build step. Client sources live in `client/src/**/*.ts`; `node scripts/build-client.ts` compiles them, inlines them with the vendored board asset, appends `client/src/scheduled-mark.ts`, and writes the single deterministic `client/index.js` (`--check` compares it byte for byte). Tests and development scripts are `.ts` and run directly on Node 24+ (type stripping).

```sh
pnpm -s run typecheck   # lib/modules .mts + client .ts
pnpm -s run build       # host emit + client asset
pnpm -s test            # build:host, then the full node --test suite
pnpm -s run verify      # asset --check, board replay, bundle checks
```

## Network transport

Board state supports strong ETags and bodyless conditional 304 responses. The board SSE sends revision and changed IDs; proven deltas update the client mirror, while unknown bases fall back to a conditional full read. Supervisor status and panel reads return receipt summaries by default; explicit record/detail requests preserve complete data. The compact task-center layout and the reviewed board toolbar are retained in source, and the build regenerates vendor JavaScript, maps, declarations and the combined client. See [validation and source ownership](docs/network-transport-validation.md). This source port does not publish or deploy a release; the 0.2.13 candidate requires the complete core 0.2.3 peer set and a separate installation closure test.

## Features

- **Task Board (`vendor/task-board`)**
  - Host-authoritative multi-column Kanban (`backlog`, `todo`, `running`, `done`, `failed`) backed by a persistent v2 ledger.
  - Subtasks (configurable depth `1..3`), workspace / agent preset / permission / model pinning, permission confirmation gate, AI draft parsing, attachments, handover/freeze snapshots, `/goal` execution with verification gate, card cron / one-shot schedules, and optional idle-sleep inhibitor.
- **Task Supervisor (`modules/supervisor`)**
  - Automatic tracking and chat-queue completion reporting (`[任务自动回报]`) to the initiating supervisor session.
  - Original-session follow-up queue (`supervisor_follow_up`) for running or completed board tasks.
  - Cross-device DSH session management (`supervisor_remote`) and local session sampling.
  - Persistent multi-task coordination (`supervisor_coordination`): task dependencies, write-scope reservations, checkpoints, read-only reconciliation, and artifact acceptance.
  - Web UI panel (`/plugins/dsh-task-center/panel`): one row per card (title, status tint, session deep link) that expands in place to the full last reply, execution target, recent runs and follow-up; devices, scheduled scripts and notification records sit in collapsed sections below and poll only when opened, plus session deep-link navigation (`dsh-session-links-navigation`).
- **Script Cron Scheduler (`modules/cron`)**
  - Pure-Node 5-field cron and one-shot script scheduler (`argv` execution, no shell).
  - Per-job IANA time zones, overlap lockfiles, stdout/stderr log capture, and HTTP control endpoints (`/plugins/dsh-cron/state`, `/plugins/dsh-cron/action`).
- **Managed Notifications (`modules/notifications`)**
  - Unified notification worker (`dsh_card_notify.py`) reading board snapshots, `notify-routes.json`, and session logs, with delivery state tracking and retry support (`/plugins/dsh-task-center/notifications`).

## Install

`dsh-task-center` is packaged as a standard DSH bundle (`dsh.bundle.patch` + `dsh.manifestVersion: 1`). Install from the Web **Plugins** page or via CLI so it lands as a single entry in `dsh.profile.bundles`:

```bash
dsh plugin add git+https://github.com/DeeliN221/dsh-task-center.git
```

Or add the single bundle line in your profile `bundles` configuration / `cordis.patch.yml`:

```yaml
- insert:
    - id: dsh-task-center
      name: dsh-task-center
```

> **Upgrading from `0.1.x` + `@linxin666/dsh-client-ui-task-board`:**
> Remove any standalone `ui-task-board` / `@linxin666/dsh-client-ui-task-board` entry from `cordis.patch.yml` and `dsh.profile.bundles` before enabling `0.2.x`. Keeping both rows causes duplicate `taskBoard` service registration and client module collisions at startup.

## Configuration

Host configuration lives under `config` on the `dsh-task-center` row in `cordis.patch.yml` (defaults fall back to `$DSH_HOME`, with NAS production overrides shown below):

```yaml
- insert:
    - id: dsh-task-center
      name: dsh-task-center
      config:
        supervisor:
          settingsFile: /data/dsh/supervisor/settings.json
          statePath: /data/dsh/supervisor/notifications.json
          deviceName: NAS
          pollMs: 3000
          remoteWaitMs: 60000
          remoteIdleMs: 60000
        cron:
          dir: /data/dsh/cron
        notifications:
          enabled: true
          routesFile: /data/dsh/cron/notify-routes.json
          statePath: /data/dsh/cron/state/card-notify.json
          sessionRoot: /data/dsh/sessions
          pollMs: 3000
          timeoutMs: 180000
```

| Section | Key | Purpose |
|---|---|---|
| `supervisor` | `settingsFile` | Path to supervisor device & ntfy settings JSON |
| `supervisor` | `statePath` | Notification outbox state file (`followups.json` and `coordination.json` default to the same directory) |
| `supervisor` | `deviceName`, `pollMs`, `localListMs`, `localListTimeoutMs`, `remoteWaitMs`, `remoteIdleMs`, `probeTimeoutMs` | Local/remote sampling & polling cadence |
| `cron` | `dir`, `pollMs` | Cron workspace directory (`DSH_CRON_DIR` / `$DSH_HOME/cron`) and tick interval |
| `notifications` | `enabled`, `routesFile`, `statePath`, `sessionRoot`, `pollMs`, `timeoutMs`, `pythonBinary`, `dryRun` | Managed card-notification worker paths and cadence |

### Device liveness and layered timeouts

The device list separates *liveness* from *enumeration*:

- `ping` proves only SSH plus the remote DSH loopback cookie exchange; it never enumerates sessions.
- `online` is decided by `ping` alone. A failed or slow `session/list` keeps `online: true` and reports `sessionsAvailable: false` with a bounded `listError {code, message, at}`, retaining `lastSuccessfulListAt` and the previous session count as stale data (`sessionsStale: true`).
- An SSH or bootstrap credential failure reports `status: "auth-failed"` instead of a generic offline.
- Timeouts are layered: `remoteTimeoutMs` (5-45s, default 25s) caps interactive actions (`prompt`, `history`, `status`, `create`, `wait`); `remotePingTimeoutMs` (6-8s, default 7s) caps the probe; `remoteListTimeoutMs` (50-180s, default 60s) caps `session/list`, which the helper itself bounds at 45s. A list call is never cut below the helper contract.
- Per-device probe backoff: a reachable device reuses the system ControlMaster socket, while an unreachable one keeps no master and pays a fresh SSH handshake per probe. Consecutive failures therefore cool the device down for 30s → 60s → 120s → 300s → 600s (the last step repeats); while cooling down no SSH is opened, the last error is replayed and `probeCooldown` reports the retry instant. One success restores the normal poll cadence immediately. The ladder is configurable through `remoteProbeBackoffMs` (settings or supervisor config), and at most one probe per device is ever in flight.
- Dispatched prompt and follow-up text passes a pure scanner: loaded credential values and opaque bearer-like tokens are masked, and an unresolved `{{NAME}}` placeholder is refused. Only kinds and offsets are recorded, never values.

## Data Locations

All runtime state remains in place with no migration required (under `$DSH_HOME`, `/data/dsh` on NAS):

| Subsystem | Directory | Key Files |
|---|---|---|
| Task Board | `/data/dsh/task-board/` (`$DSH_HOME/task-board/`) | `ledger-v2.json`, `ledger-v2.lock` |
| Supervisor | `/data/dsh/supervisor/` (`$DSH_HOME/supervisor/`) | `settings.json`, `notifications.json`, `followups.json`, `coordination.json` |
| Cron & Managed Notifications | `/data/dsh/cron/` (`$DSH_HOME/cron/`) | `jobs.json`, `state.json`, `runs.jsonl`, `runs/<id>-<ts>.log`, `locks/<id>.lock`, `notify-routes.json`, `state/card-notify.json` |

## Agent Tools

All 13 agent tools preserve their exact names and parameter schemas:

### Task Board (`task_board_*`, 8 tools)

1. `task_board_list` — List and filter board cards and read board summary (revision, time zone, subtask depth limit, default permission).
2. `task_board_get` — Read full card details, prompt, labels, parent/subtasks, execution targets, schedule, permission gate state, and last 10 executions.
3. `task_board_create` — Create a root task or subtask (`parentId`) in `todo`.
4. `task_board_update` — Edit title, description, prompt, labels, and execution targets.
5. `task_board_set_parent` — Attach a card under a parent task or detach it to the root board.
6. `task_board_run` — Start or re-run a card session (subject to the human permission confirmation gate).
7. `task_board_manage` — Move columns, archive/restore/delete, settle stuck runs, reset verification exceptions, or `record-external-outcome`.
8. `task_board_schedule` — Configure recurring 5-field cron (`maxRuns`, IANA `timeZone`) or one-shot (`at`) schedules.

### Supervisor (`supervisor_*`, 5 tools)

1. `supervisor_status` — Query local board tasks, configured remote device session status, local session observations, coordination summary, and notification delivery status.
2. `supervisor_follow_up` — Queue or dispatch a follow-up request to a task's original execution session.
3. `supervisor_notification_retry` — Retry failed `chat` or `push` deliveries in the notification outbox.
4. `supervisor_coordination` — Register tasks, dependencies, priorities, and write scopes; query ready/device recommendations; bind executions; record checkpoints; reconcile and review/accept artifacts.
5. `supervisor_remote` — Operate configured remote DSH devices (`list`, `create`, `history`, `prompt`, `cancel`); registered when `settings.remoteMachines` is configured.

## Rollback

Keep the previous `0.2.3` or `0.1.2` archive and `@linxin666/dsh-client-ui-task-board` package available until `0.2.0` is verified:

1. Remove the current `0.2.4` bundle: `plugin_manager remove_bundle dsh-task-center` (or remove `dsh-task-center` from `dsh.profile.bundles`).
2. Restore the `0.1.2` `dsh-task-center` archive and the separate `@linxin666/dsh-client-ui-task-board` (`ui-task-board`) profile entry.
3. **Do not** delete or modify `/data/dsh/task-board`, `/data/dsh/supervisor`, or `/data/dsh/cron` — all on-disk ledgers remain compatible.

## License & Notices

- `dsh-task-center` packaging, supervisor, cron, notifications, and unified UI: [MIT](LICENSE) © zzl.
- Absorbed Task Board (`vendor/task-board/`, from `@linxin666/dsh-client-ui-task-board@0.4.15`): Apache-2.0. See [NOTICE.md](NOTICE.md) and [`vendor/task-board/LICENSE`](vendor/task-board/LICENSE).
