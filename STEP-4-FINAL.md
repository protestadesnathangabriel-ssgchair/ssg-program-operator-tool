# SSG Operate 2.0 — Step 4 final architecture

**STEP 4 IN PROGRESS.** Local implementation and verification passed. Current Firebase limits could not be independently reconfirmed from the official hosted documentation, so the operating envelope remains provisional. The local runtime verified restart durability and did not provide a verifiable hibernation cycle.

The branch is `ssg-operate-v2-development`. The parent baseline is `82fee18a429caca490c7296c1a1d655dbff87895`. Run `git log -1 --format=%H -- STEP-4-FINAL.md` to identify the commit containing this report. The work uses synthetic records on loopback. The production branch, credentials, Firestore data, and Hosting address were untouched. No deployments or merges were performed.

## Live operation and authority

Firebase Hosting remains the frontend target. Firebase Authentication supplies Google identity. Firestore retains roles, saved programs, libraries, and established application functions. An authorized Worker routes each program ID to its own SQLite Durable Object. It authenticates each connection and HTTP action, rechecks account status and the Firestore role, and hands the Object an authenticated actor without forwarding browser-controlled internal headers. The browser sends the Firebase ID token in a WebSocket subprotocol and receives only the application protocol back. The Firebase JWT verifier validates RSA signatures and claims with Google's rotating JWKS and bounded key cache. All staff actions require an approved Firestore role. Signed-in viewers can stream Flow for their Onsite Tech workspace. The candidate rules prevent viewer and anonymous reads of saved Sequences and preserve public saved Flow reads. Untyped legacy Flow records remain available by direct ID and to the officer list. The viewer list includes explicitly typed Flow records so Firestore can authorize the query.

SQLite commits canonical fields, per-field versions, layout, generation, monotonic revision, operation receipts, retired record IDs, and shared start time in one transaction. Acknowledgment follows the storage barrier. The Object verifies the full layout permutation and each record reference, enforces typed mutations and expected field versions, and rejects stale resurrection. It stores one canonical row with an integer primary key and no separate secondary index. Record count is capped at 400, editor receipt identities at 1,000, a frame at 256 KiB, and canonical JSON at 768 KiB. These caps reject visibly through the sync client. Retiring record IDs and storing versioned tombstones costs space over the lifetime of long-running programs.

The existing IndexedDB queue keeps client and operation IDs across reloads. The bounded publish window continues feeding batches during typing. A socket receives a full snapshot at admission and field deltas per accepted operation. Revision gaps recover by reconnecting for a fresh snapshot, while conflict handling and per-program queues preserve unsent work. Program start is serialized in the Object and uses server time. The browser corrects elapsed TRT using the Worker clock and formats the display clock and date in Manila time.

Officers checkpoint the canonical revision through authenticated, bodyless Worker requests. The client first flushes the local queue. The server serializes this request with edits and uses a Firestore document update-time precondition plus a generation/revision guard. A 90-second idle debounce bounds autosaves, and retrying an already saved revision avoids a duplicate document write. First creation keeps the existing Firestore route, with officer authorization and protected metadata denied. Subsequent updates and deletes require Worker IAM. The legacy Firestore script transport and its transport-specific rules test are recoverable from Git.

WebSockets use the Hibernation API with expiry and identity attached to each socket. There is no application heartbeat. The maximum authorization lease is five minutes, capped by JWT expiry. The browser reconnects before expiry. Inbound use and outbound data delivery both enforce the lease. Idle expired sockets close when next used. An already permitted request may finish in flight. Existing browser offline copies remain under the account that saved them, and locally cached information remains accessible during an offline period for that account. Canonical deltas and receipts are persisted with the indexed current state. The Object does not maintain an append-only event history.

## Verification and measurements

The browser suite passed seven scenarios per run. It covered independent officer sessions, unsaved Sequence and Guide updates, different-field concurrency and same-field conflict recovery, durable queue recovery after an offline reload, display reconnect and late join, fullscreen reading anchors, simultaneous Start with skewed clocks and reload, Onsite viewer access, checkpoint races, and switching programs with pending edits. The sustained run used three independent Chromium contexts and 17 additional native WebSocket readers. The intermittent test used three Chromium contexts and two WebSocket readers. All clients converged in both runs. At sampled inputs, the queue peaked at two batches in the sustained run and one in the intermittent run.

| Local run | Inputs | Seconds | Revisions | Clients | Peak queue | SQLite writes | WS in | WS out | Checkpoint calls | Latency samples | Median / p95 / max (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Sustained | 660 | 61.343 | 128 | 20 | 2 | 128 | 128 | 2,688 | 0 | 45 | 271 / 524 / 526 |
| Intermittent | 451 | 180.222 | 141 | 5 | 1 | 141 | 141 | 846 | 1 | 24 | 214 / 237 / 246 |

The sustained run measured editor recovery at 118 ms and display recovery at 51 ms after connectivity was restored. Warm-path SQLite reads were 0 in sustained typing and 0 in the intermittent run. The latter included 1 checkpoint call from the surrounding editor scenario. Neither run writes Firestore for ordinary batches. The sustained run sent 792,260 bytes in canonical JSON deltas across all sockets. The saved canonical state occupied 7,456 bytes of JSON. The SQLite allocation is accounted for separately in the projection.

| 20-client run | Revisions | Observed deliveries | Median / p95 / max (ms) |
| --- | ---: | ---: | ---: |
| Original Firestore | 173 | 6,290 Firestore documents | 202 / 383 / 435 |
| Hardened Firestore | 133 | 4,930 Firestore documents | 512 / 552 / 553 |
| Hybrid | 128 | 2,560 outgoing WebSocket deltas | 271 / 524 / 526 |

The hardened Firestore run estimated 266 ordinary script writes. Hybrid ordinary script writes are zero. The deliveries have different billing units. The latency measurement tracks local editor input to rendering a matching or later coalesced value on a remote Chromium display. Geography, real cloud RTT, request CPU, and billing are outside the measurement.

The Firestore emulator allowed five expected requests and rejected eleven unauthorized requests. Actual local Workerd passed six scenario groups covering admission, unauthorized actions, protected Sequence, cross-program and generation replay, known fields and types, phantom and duplicate references, oversized frames, receipt forgery, idempotence, stale edits, tombstones, exact checkpoints, stale markers, server time, SQLite restart, and lease expiry after role revocation. The test lease was three seconds and the production configuration caps leases at five minutes. Eight RSA/claim tests used the production verifier with synthetic keys, including expired, forged, wrong issuer and audience, and unsigned tokens. Firebase Auth emulator credentials were used for browser and local admission. A runtime restart restored data, receipts and the shared timer from the same SQLite volume, with WebSocket re-admission. The Workerd setup supplied no instrumentation to verify eviction while the same WebSocket remained connected.

All twelve Step 3 Chromium scenarios passed, including the sign-in screen, eight viewport layouts, viewer/admin navigation, libraries, TRT, Word exports, legacy records, and fullscreen. The Step 3 feature checks use the established app fixture adapter and the sign-in smoke loads the real SDK. Fourteen unit/verifier cases, the Firebase adapter smoke and source checks passed.

## Scope of the operating envelope

At 25% duty, one editor and five displays for four hours uses 13,072 of 40,000 reserved-budget Firestore reads, 2,826 of 16,000 writes, and 12,368 of 80,000 SQLite row writes. The preferred three-editor, ten-display target also fits at four hours and 25%, with 12,712 Firestore reads remaining after the reserve. Extended or larger configurations hit the Firestore read ceiling first at low duty, largely from presence and authorization. High-duty configurations can also exceed the SQLite write budget. The full 32 rows, including estimated JSON transfer and storage, are in the metrics file.

| Editors / displays | Hours | Worker HTTP | DO req. eq. | WS in | DO GB-s | SQLite reads | SQLite writes | Firestore reads | Firestore writes | Fits or limiting resource at 25% |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 1 / 1 | 4 | 600 | 919 | 12,366 | 1,843 | 12,666 | 12,368 | 3,536 | 706 | Yes |
| 1 / 1 | 8 | 1,188 | 1,831 | 24,731 | 3,686 | 25,325 | 24,733 | 7,000 | 1,410 | Yes |
| 1 / 5 | 4 | 1,088 | 1,163 | 12,366 | 1,843 | 12,910 | 12,368 | 13,072 | 2,826 | Yes |
| 1 / 5 | 8 | 2,148 | 2,311 | 24,731 | 3,686 | 25,805 | 24,733 | 25,928 | 5,642 | Yes |
| 3 / 10 | 4 | 2,650 | 3,180 | 37,096 | 1,843 | 38,421 | 37,098 | 27,288 | 5,828 | Yes |
| 3 / 10 | 8 | 5,240 | 6,330 | 74,192 | 3,686 | 76,812 | 74,194 | 54,116 | 11,636 | Firestore reads |
| 5 / 20 | 4 | 4,822 | 5,503 | 61,827 | 1,843 | 64,238 | 61,829 | 53,424 | 11,480 | Firestore reads |
| 5 / 20 | 8 | 9,532 | 10,949 | 123,653 | 3,686 | 128,419 | 123,655 | 105,964 | 22,920 | SQLite writes, Firestore reads, Firestore writes |

| Editors / displays | Hours | 10% | 25% | 50% | 100% |
| --- | ---: | --- | --- | --- | --- |
| 1 / 1 | 4 | Fits | Fits | Fits | Fits |
| 1 / 1 | 8 | Fits | Fits | Fits | Over |
| 1 / 5 | 4 | Fits | Fits | Fits | Fits |
| 1 / 5 | 8 | Fits | Fits | Fits | Over |
| 3 / 10 | 4 | Fits | Fits | Fits | Over |
| 3 / 10 | 8 | Over | Over | Over | Over |
| 5 / 20 | 4 | Over | Over | Over | Over |
| 5 / 20 | 8 | Over | Over | Over | Over |

The model reserves 20% of each quota for concurrent account and application traffic. It prices one program per quota day with one admission per 280 seconds per client, two additional reconnects per client-hour, a retry/variance margin of 10%, and up to 44 saves per editor-hour, including 40 autosave opportunities. It budgets 120 presence heartbeats and 12 scroll/cue presence writes per display-hour, four total Firestore reads per presence update, four reads per admission including rule dependencies, five reads per checkpoint, and 20 baseline reads per client. All displays are budgeted as presence writers. A heavily scrolling prompter can publish more than 12 extra updates per hour. Additional follower subscriptions, dashboard/library usage, repeated outage retries, and multiple programs consume the same quota. Track those against the reserve and measured account traffic. The read projections are planning allowances because Firestore billing telemetry and rule-dependent reads are unavailable in the emulator.

Cloudflare accounts one Durable Object request per admission or HTTP action and one request equivalent per 20 incoming application WebSocket messages. Outgoing WebSocket frames add transfer, and the pricing table excludes them from request charges. The model budgets the full 128 MB and full elapsed event duration for one active Object and takes no hibernation discount. It conservatively budgets at most one constructor SELECT per modeled incoming message or endpoint call, as against the warm-path measurement. It uses 2 MiB storage per program including SQLite overhead and counts one row per batch with no secondary index writes. The browser JSON measurements exclude WebSocket framing and TLS. The Firestore transfer approximation is for this fixture and event traffic. Large programs, many events a month, and other applications need an aggregate storage and bandwidth check.

Cloudflare's official documentation repository confirmed the Free limits of 100,000 Worker requests/day, 100,000 Durable Object request equivalents/day, 13,000 GB-s/day, 5 million SQLite rows read/day, 100,000 rows written/day, and 5 GB of stored SQLite data. Worker and Durable Object daily limits reset at 00:00 UTC. The Worker Free request CPU allowance is 10 ms and has no local billing measurement here. The hosted Firebase and Google Cloud Firestore quota pages returned HTTP 403 from this environment. The model uses the published Spark allowances of 50,000 reads/day, 20,000 writes/day, 1 GiB storage and 10 GiB outbound/month for the eligible database, pending independent reconfirmation. [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Cloudflare Durable Object pricing source](https://raw.githubusercontent.com/cloudflare/cloudflare-docs/production/src/content/partials/durable-objects/durable-objects-pricing.mdx) · [Firebase quotas](https://firebase.google.com/docs/firestore/quotas)

## Repeat the checks

Run from the repository root. Prerequisites are Node 24, Python 3, curl, system Chromium, and Java for the Firestore emulator. Install test dependencies in a temporary directory so the frontend stays dependency-free.

```bash
npm install --prefix /tmp/ssg-step4-tools wrangler@4.54.0 firebase-tools@14.27.0 \
  firebase@11.10.0 @firebase/rules-unit-testing@4 playwright esbuild ws
export NODE_PATH=/tmp/ssg-step4-tools/node_modules
```

Keep each server running in its own terminal. Wrangler provides the Miniflare development runtime. All Firebase tests use the demo project.

```bash
python3 -m http.server 8764 --bind 127.0.0.1
/tmp/ssg-step4-tools/node_modules/.bin/firebase emulators:start --project demo-ssg-step4 \
  --config firebase.step4.json --only auth,firestore
/tmp/ssg-step4-tools/node_modules/.bin/wrangler dev --local --env local \
  --ip 127.0.0.1 --port 8787 --persist-to /tmp/ssg-step4-do
```

The default CLI Firestore emulator download was blocked in this Cloud environment. The local verification used Firestore 1.23.0 from the digest-verified official Google Cloud CLI emulator layer `sha256:c80698d0db23ccd41561ac655849392c78dbfc4451bce27a0d70a3df9d45af98` with Java 25.0.5.1. For the split fallback, start the official emulator binary with `start --host 127.0.0.1 --port 8187 --project_id demo-ssg-step4 --single_project_mode true --single_project_mode_error true --rules firestore.step4.rules` and change the Firebase CLI command to `--only auth`.

```bash
node tests/step4-final-rules.cjs
node tests/step4-final-server.cjs
node --test tests/live-unit.cjs tests/step4-final-auth.mjs
node tests/adapter.cjs
python3 tests/check-source.py
git diff --check
SSG_TEST_URL=http://127.0.0.1:8764/ node tests/step3.cjs
SSG_STEP4_OUTPUT=/tmp/ssg-step4-sustained node tests/step4-browser.cjs
SSG_STEP4_EVENT_SECONDS=180 SSG_STEP4_OUTPUT=/tmp/ssg-step4-event node tests/step4-browser.cjs
node tests/step4-final-capacity.cjs
```

## Later deployment and rollback preparation

Use a separate Firebase test project and Cloudflare environment for the first deployment. Supply its Firebase browser configuration and enable Google sign-in for the test Hosting domain. Configure Worker `FIREBASE_PROJECT`, `FIREBASE_WEB_API_KEY`, `FRONTEND_ORIGIN` and `ENVIRONMENT=production`. Set `SSG_LIVE_URL` in `live-config.js` to the selected HTTPS Worker URL. Configure that Cloudflare route before deploying because `workers_dev` defaults to false. `wrangler.toml` declares the `PROGRAMS` binding and the `new_sqlite_classes` migration. The Firebase Hosting target remains the existing address.

The checkpoint and delete endpoints need `FIREBASE_SERVICE_EMAIL` and `FIREBASE_SERVICE_PRIVATE_KEY` as Cloudflare secrets. Use a dedicated identity, avoid copying credentials into source, frontend or logs, and scope the custom IAM role to `datastore.entities.get`, `datastore.entities.update` and `datastore.entities.delete` on the intended database. IAM here bypasses Firestore Rules, so maintain the database boundary and exercise those permissions with the isolated identity before any production rollout. Admission uses signed Firebase user tokens and does not use this service account. Real Google account revocation and service-account OAuth were not exercised in this local run.

Before cutting over, pause authoring and drain old queues and checkpoints. Inventory legacy documents, preserve stable IDs, normalize any incompatible typed structures in a controlled migration, and reconcile unsaved drafts with the chosen permanent baseline. An unmarked, valid saved record seeds its Object on first officer open. An existing checkpoint marker with no matching Object requires controlled migration. Resuming a previous-generation queue requires user review or replay against the new baseline. Capture a backup of saved guides and canonical state including timer timestamps. Switch the candidate rules and frontend to a single live writer during a maintenance window. For rollback, stop hybrid writers, reconcile and checkpoint latest canonical state, preserve the backups, then restore the prior frontend and compatible rules together and reopen authoring. Avoid operating simultaneous live generations against one program. Inventory native Firestore field types before a migration. The checkpoint codec supports the app’s ordinary JSON field values and converts Firestore timestamps to ISO strings. Unsupported native types such as document references and geo points fail closed. Explicitly migrate the shared timer if an in-progress event requires it. No migration or rollback operation was run in Step 4.

## Files

- `worker/auth.mjs`, `worker/firestore.mjs`, `worker/model.mjs`, `worker/index.mjs` and `wrangler.toml` implement server authority and configuration.
- `live-worker.js`, `live-config.js`, `firebase-adapter.js` and `index.html` connect the existing browser queue and UI to the Worker. The current app no longer loads `live-firestore.js`.
- `firestore.step4.rules` protects saved Sequences and reserves checkpoint writes for server IAM. The previous Firestore-only rules test was retired with the transport.
- `tests/step4-browser.cjs` and `tests/step4-final-{auth,capacity,rules,server}.*` contain the updated integration and planning checks.
- `STEP-4-FINAL.metrics.json` records observed workloads and all 32 projections. `.gitignore` excludes Wrangler's local files.
