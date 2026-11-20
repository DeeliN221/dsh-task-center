# BetterDSH follow-up reliability candidate

Date: 2026-11-20 (Asia/Shanghai). Candidate: `0.2.11-betterdsh.1`. Baseline: `65d52b4d28c7e35d73f447f38ddb3e5369c68d69`, installed `0.2.10`. This is an isolated source/package candidate; it has not been installed in the daily instance, published or pushed. Browser acceptance and real chat/push sending are **not-run**.

## Problem and resulting behavior

A synchronous board `rework` registration was previously reported as delivery, even when native `archived-session-gate` ended the turn before its first model step. The follow-up queue also lacked archive/lineage preflight and did not reconcile launch outcomes. Replaying `prompt` to verify notification acceptance could activate a session; verification now reads native inbox/history only.

The plugin retains official archive enforcement, board permission confirmation and the synchronous board ledger. It does not edit workspace storage, fork a replacement conversation, change model/quota routing or release coordination write fences. No vendored board or native core patch is required.

## Admission and restoration contract

A request stores its stable initiating-session/call ID, original execution/session, direct and inherited permission/target bindings, session permission events, and goal/acceptance settings. It rechecks these before dispatch. Running work queues until idle. A foreign execution, changed binding, missing session or incomplete evidence prevents admission. A durable board marker is reconciled before any replay.

Restoration is possible only in the explicit enqueue operation with both `restoreSessionId` and `explicitUserContinuation:true`. The ID must name the original session, that session must be the sole archived blocker, and its roster must have no subagent descendants. Ancestors are never auto-restored. The tool checks the current native user message source; automatic board/follow-up/scheduled/report RPC identities and unknown sources fail closed. The authenticated direct action route supplies an internal user-action marker. The boolean argument alone is insufficient. This is a trusted-host provenance contract, not a security boundary against arbitrary installed plugins forging ordinary user RPC identities. User intent is still interpreted by the assistant; source validation does not infer natural-language authorization. Unsupported IM/proxy source formats should use manual workspace restoration until their provenance contract is explicitly supported.

Restoration uses only `workspace/unarchiveSession({sessionId})`. The write-ahead intent is saved first. Timeout is reconciled without another restoration call. A restart tick can observe restoration but cannot initiate it. A duplicate ID returns the previous receipt; to change restoration authorization or request text, make a new explicit request ID. A restoration that succeeds but is followed by a later admission refusal remains restored; no compensating rearchive is attempted.

There is no atomic compare-and-swap API spanning the workspace, session roster and board stores. Preflight plus a final synchronous fence narrows races; native gate/permission checks remain authoritative after registration. A native rejection after registration is therefore reported as `not_delivered`, not hidden. Cold or incomplete ancestor scope fails closed for dispatch. Original sessions must be attached for the final permission fence; the plugin does not resume a cold session merely to validate permission.

## State meaning

| State | Meaning |
|---|---|
| `waiting` | Request recorded; original is busy or admission observation is unavailable. Unknown observation returns `admission_unknown`, not a successful delivery. |
| `archived` | Original or subagent ancestor is archived; no new board execution was registered. |
| `restore_uncertain` | Restoration intent persisted; result unresolved; no automatic retry. |
| `dispatching` | Write-ahead intent; only a synchronous ledger registration contract allows recovery. |
| `admitted` | Board execution registered; native model step not yet observed. |
| `dispatched` | Matching native inbox/user message and turn establish a model step. |
| `not_delivered` | Preflight refusal or matching native blocked/cancelled/edited message before a model step. |
| `uncertain` | Evidence insufficient; do not replay an ambiguous send/registration. |
| `completed` / `execution_failed` | Board terminal outcome, with native start evidence for execution failure; artifacts still not assessed. |
| `cancelled` | Board cancellation record; it does not prove background process quiescence. |

Inbox splices are replayed by queue index and message marker; cancelled/edited queued messages cannot borrow later unrelated turns. Positive start evidence is retained across observation loss. Cold receipts use official `sessionQuery.readSession`, which reads/replay-validates persisted history without activation. An inbox insertion proves **acceptance into the queue**, not execution; a later cancellation does not undo that acceptance receipt. `turnEnded` is distinct from `terminationConfirmed`; the adapter never asserts process termination without a trusted process fence.

Chat and push have independent channel states. Archived chat recipients remain archived until explicit retry after manual review/restoration. Unknown chat sends reconcile read-only, never blindly resend. Push remains at-least-once: an HTTP timeout after server acceptance can duplicate a push, because the external push service has no transactional idempotency contract. The existing managed worker and external delivery providers are unchanged. All reports state that execution/notification success is separate from artifact acceptance.

## Persistence, migration and rollback

The existing atomic JSON save and single-host-owner contract remain. State version stays `1` with added fields/states. Old intents with no original binding cannot silently acquire current permissions: without a matching registered board marker they become `not_delivered` and require a newly authorized request. Existing markers are read-only reconciled. Corrupt state fails visibly rather than resetting receipts.

Before any later approved installation, capture an immutable snapshot of the installed package pin and the supervisor follow-up/notification JSON files, together with the board execution ledger revision. Pause admissions/worker and wait for owned operations to quiesce; no live state copy is a transaction. Install the local tarball through the normal DSH bundle/profile procedure only under a separate deployment authorization. Observe tool schemas, route auth, restored-session behavior and actual notifications in a controlled target. This document does not authorize installation.

Rollback differs by artifact:

- Host files (`lib/index.mjs`, supervisor queue/admission/index/notification/panel files): restore the previous pinned package as a whole; do not mix individual queue/adapter versions.
- State files: the previous parser does not understand all new statuses. If no new requests/deliveries occurred, restore the pre-upgrade state snapshot with the old package. If they did occur, do **not** overwrite the current state with an older snapshot: it would lose dedup receipts. Keep the candidate stopped, preserve both states, and reconcile board markers and accepted notifications before producing a reviewed compatibility conversion. No lossy automatic downgrade script is supplied.
- Docs/tests/package metadata: Git revert of the candidate commit is sufficient in an isolated source checkout. No production data is affected by that source revert.
- Workspace archives: restoration is an explicit user operation, not a package migration. Package rollback must never automatically rearchive or unarchive user sessions.

## Reproduction

No dependencies were installed. Tests use the installed Node SDK and React only as read-only resolution roots. All temp files and npm cache are under the authorized work directory. On this NAS:

```sh
export TMPDIR=/data/workspace/state/betterdsh-20261120/task-runtime/tmp
export npm_config_cache=/data/workspace/state/betterdsh-20261120/task-runtime/npm-cache
export DSH_TEST_MODULE_ROOT=/app/runtime/node_modules/.pnpm/node_modules
export DSH_REACT_TEST_PACKAGE=/app/profile-template/node_modules/.pnpm/react-dom@18.3.1_react@18.3.1/node_modules/react-dom/package.json
npm test
npm run verify
node scripts/package-bundle.mjs --out ../artifacts --json
```

The SDK suite loads actual installed `ApiSessionList`, `WorkspaceCommands`, and `underArchivedSession` implementations against isolated in-memory services and a temporary workspace JSON. Transport, persistence services and external sending remain controlled fixtures; these tests are not a deployed Host/browser test. Existing composition tests mount the real package entry and vendored board against an isolated ledger. Baseline archived-session regression failed as expected; the same invariant passes in the candidate. Raw logs, acceptance.json, package hash and exact Git commit are in the containing delivery directory.

Maintenance cost: one additional host adapter depending on native session/list lineage, workspace command, inbox event and permission-event contracts; no new runtime npm dependency, background service or frontend bundle. Re-run native SDK tests when upgrading DSH. Session roster calls are single-flight; cold-history reads are single-flight per session and bounded at the caller. A backend ignoring abort remains an unresolved read until it settles; no overlapping read storm is created. Complete event/roster reads scale with existing history size. No claim of a new performance benchmark is made.

## Flow

The companion PlantUML source is `followup-reliability.puml`. The same content below is checked through the NAS PlantUML validation service.

```plantuml
@startuml
skinparam monochrome true
title BetterDSH follow-up admission and reconciliation candidate
start
:Persist stable request ID and original execution binding;
if (Same request already recorded?) then (yes)
  :Return existing receipt without restoration or replay;
  stop
endif
:Fresh native session roster, archive lineage and permission checks;
if (Original or ancestor archived?) then (yes)
  if (Explicit current user authorization and exact original only?) then (yes)
    :Persist restore intent and recheck scope;
    :Official workspace unarchiveSession;
    :Read-only reconcile after timeout; never retry restoration;
  else (no)
    :Archived; await manual scope review;
    stop
  endif
endif
if (Missing, changed binding or unknown?) then (yes)
  :No admission; return reason and corrective action;
  stop
endif
if (Original execution still running?) then (yes)
  :Keep durable intent until idle; recheck before dispatch;
endif
:Persist dispatch intent and final synchronous binding fence;
:Board rework synchronously registers durable execution marker;
:Registration awaiting native delivery evidence;
:Read native inbox identity, matching turn and model step;
if (Blocked before step?) then (yes)
  :Not delivered;
else (no)
  :Observed execution or unknown; preserve positive evidence;
endif
:Reconcile terminal board outcome;
fork
  :Chat receipt check without prompting;
  :Archived recipient stays archived;
  :Unknown send stays uncertain without replay;
fork again
  :Independent push receipt and retry;
end fork
:Artifact acceptance remains not assessed;
:Cancelled record or ended turn does not prove background termination;
stop
@enduml
```
