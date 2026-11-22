# Dependency repair verification (2026-11-21)

Final package: `0.2.11-betterdsh.3`; SHA256 `4e1d71cb0296f2f418ad5afefac426a702c758a607eb80e02e90364e82ab250b`.

Payload commit: `26311c84238116ef4e71e1f0385020fa520df721`; tree `d7ac9722ded5662f462c5e2ee1ed0946f8dbb67b`.

The successful real DSH Host run is [host-05](host-05/evidence/host-result.json), with [parent process log](evidence/host-launch-05.log) and [cleanup](host-05/evidence/cleanup.json). Full machine dependency graph is [here](evidence/host05-closure.json). Fresh profile declares only the candidate tgz; peers were installed from its declared edges.

Earlier failures are preserved: .2 Host provider lifecycle failure; .3 fixture corrections for retained queued requests, empty local notification routes, and execution-receipt deduplication instead of text equality. .3 product bytes did not change during fixture corrections. The final verification scripts live in the repository; packaged .3 scripts are the earlier source snapshot and are not the final test harness.

[Canonical report](/data/workspace/state/betterdsh-20261120/task-runtime/dependency-repair/REPORT.md) and [machine acceptance](/data/workspace/state/betterdsh-20261120/task-runtime/dependency-repair/acceptance.json) retain handoff and rollback instructions. Production/browser/external delivery are not run. This commit only adds verification evidence and corrects fixture assertions; it does not rebuild or replace the tested tgz.
