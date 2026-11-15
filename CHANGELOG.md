# Changelog

## 0.2.1 — 2026-11-15

- Added bounded efficiency observations for task execution and remote session panels, with unknown-safe handling for incomplete records.
- Added durable task observation and coordination projections to the unified supervisor surface.
- Regenerated the committed client asset from the current source so the shipped bundle and tests agree.

## 0.2.0 — 2026-11-14

Merged release: `dsh-task-center` absorbs `@linxin666/dsh-client-ui-task-board` (`0.4.15`) into a single standard DSH bundle.

### Added

- Absorbed Task Board (`vendor/task-board/`, from `@linxin666/dsh-client-ui-task-board@0.4.15`):
  - Host-authoritative v2 ledger (`$DSH_HOME/task-board/ledger-v2.json`), multi-column Kanban board, subtasks (configurable depth 1–3), card cron/one-shot schedules, AI draft parsing, attachments, handover/freeze snapshots, `/goal` + verification gate, and optional idle-sleep inhibitor.
  - All 8 `task_board_*` agent tools (`task_board_list`, `task_board_get`, `task_board_create`, `task_board_update`, `task_board_set_parent`, `task_board_run`, `task_board_manage`, `task_board_schedule`).
  - `taskBoard` Cordis service provided directly by the `dsh-task-center` host entry.
- Single unified browser bundle (`client/index.js`) registering both `dsh-task-center` (including `dsh-session-links-navigation` and continue-session dock) and `@linxin666/dsh-client-ui-task-board`.
- Standard DSH bundle manifest assets:
  - `icon.svg`: 24×24 monochrome `currentColor` Task Center icon.
  - `locale/zh.json` & `locale/en.json`: DSH bundle metadata (`meta`) and unified `taskCenter.*` UI localization keys.
  - `README.md`, `README.zh.md`, `LICENSE` (MIT © zzl), `NOTICE.md`, `CHANGELOG.md`, and `docs/standard-bundle.md`.

### Breaking / Incompatible Changes

- **Two plugins consolidated into one bundle**: `@linxin666/dsh-client-ui-task-board` (`ui-task-board`) is no longer a separate plugin in `cordis.patch.yml` or `dsh.profile.bundles`.
  - Profiles upgrading from `0.1.x` + `@linxin666/dsh-client-ui-task-board` **must remove** the standalone `ui-task-board` / `@linxin666/dsh-client-ui-task-board` entry. Leaving both enabled causes duplicate `taskBoard` service registration, duplicate HTTP routes, and duplicate client module loading at boot.
- **Standard bundle manifest fields**: `package.json` transitions from `private: true` to a standard installable DSH bundle (`dsh.manifestVersion: 1`, `icon`, `exports ./icon` and `./locale/*.json`, `engines.dsh`).

### Unchanged

- All 8 `task_board_*` tools and 5 `supervisor_*` tools keep their exact names and parameter schemas.
- Existing on-disk data directories (`/data/dsh/task-board`, `/data/dsh/supervisor`, `/data/dsh/cron`) and HTTP routes (`/plugins/dsh-task-center/*`, `/plugins/dsh-cron/*`, `/api/task-board/*`) remain compatible without data migration.

## 0.1.2 — 2026-11-13

- Ported persistent multi-task coordination (`supervisor_coordination`: dependencies, write-scope reservations, checkpoints, artifact review/acceptance) into the unified `dsh-task-center` baseline.

## 0.1.1 — 2026-11-12

- Unified Task Center performance release: pagination in the unified client, gated background polling, decoupled local session sampling, and `prepare-candidate.py` release packaging.

## 0.1.0 — 2026-11-12

- Initial unified `dsh-task-center` baseline combining `modules/supervisor`, `modules/cron`, `modules/notifications`, and unified `client/index.js` (including `dsh-session-links-navigation`).
