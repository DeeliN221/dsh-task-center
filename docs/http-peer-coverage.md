# TC 0.2.15 HTTP identity coverage

Exact first reviewed head bf76e25 missed the supervisor's independent legacy callbacks. The same PR adds those two paths before merge. No private authentication, core, listener, scheduler or business logic changes.

Core 733 WebServer index.ts:631–643 authenticates every exact/prefix route then calls handler(req,res,admission.peer). Required policy guarantees a live peer (784–793). The official Connection /api handler consumes that third argument. Modern plugin guards only inspect this server-supplied live owner Peer; missing peer, capability getter exceptions and unknown contracts never downgrade to legacy. Legacy core is supported only when modern contract is absent.

| HTTP endpoint | Handler and shared identity boundary | Validation |
|---|---|---|
| GET /plugins/dsh-cron/state | modules/cron/routes.mjs state → guard → authorizeRequest | actual WebServer/token-cookie HTTP + actual Peer controls |
| POST /plugins/dsh-cron/action | modules/cron/routes.mjs action → guard | actual validate-only HTTP, no job registration |
| GET /plugins/dsh-task-center/state | lib/index.mjs register wrapper → guard | third-argument forwarding inspected; same guard regression |
| POST /plugins/dsh-task-center/action | same wrapper → guard | business action unchanged; no production execution |
| GET/POST /plugins/dsh-task-center/notifications | same wrapper → guard | same identity boundary; notification behavior unchanged |
| GET /plugins/dsh-task-center/file | lib/index.mjs file handler → guard | third-argument forwarding inspected; preview behavior unchanged |
| GET /plugins/dsh-task-center/board-events | lib/board-routes.mjs eventsHandler → guard | owning route regressions; live SSE behavior unchanged |
| GET /plugins/dsh-task-center/board-delta | lib/board-routes.mjs deltaHandler → guard | owning route regressions |
| GET /plugins/dsh-supervisor/state | modules/supervisor/index.mjs → authorizeRequest | actual strict supervisor consumer, real-cookie HTTP + actual Peer controls |
| GET /plugins/dsh-task-center/panel | lib/index.mjs direct supervisor.panelHandler → panel-state.mjs → callback → authorizeRequest | actual panel alias descriptor, actual supervisor implementation, real-cookie HTTP + actual Peer controls; panel cache/query tests |

There is no standalone registration of /plugins/dsh-supervisor/panel. That string in panel unit tests is only a URL fixture; production alias is /plugins/dsh-task-center/panel.

The full read-only registration/auth search covered lib/ and modules/ source .js/.mjs excluding tests. Only modules/cron/auth.mjs retains a direct requestRejection call, exclusively for the old-core branch. Supervisor routes now use that same guard. Vendored board Remote endpoints are carried by the core /api transport and are not modified; no vendor/generated assets changed.

Actual-cookie E2E uses the actual frozen core WebServer, Connection and token provider, real bootstrap exchange, random loopback port, temporary empty state/SQLite, and actual supervisor/FTS implementations. Session, board data and tool services are deterministic empty fixtures; the authentication path is not stubbed. No credentials are printed. Source code is modules/cron/admitted-cookie.e2e.mjs and requires DSH_CORE_ROOT, TC_ROOT, FTS_ROOT.

Valid-cookie requests without Origin and with matching Origin return 200; invalid cookies return 401; cross-origin and untrusted Host requests return 403. Missing, non-owner and disposed actual Peer controls directly exercise each registered handler and return 403. Direct Peer controls are server-side tests, not an assertion that clients can provide their own peer.

The first release's Object.create/root-Context authentication test did not exercise strict consumer service access; it was insufficient as real Cookie E2E. 0.2.14 and FTS0.3.10 are retained as failed artifacts. The published 0.2.15 PR head bf76 still had independent supervisor old callbacks and was held during review; its newly found valid-cookie401 paths are separately reproduced before verifying the final patch.
