# SSG Operate 2.0 Step 4 hardening

**STEP 4 IN PROGRESS.** Development branch `ssg-operate-v2-development`. The hardening work started from `0b5349c8f190161c608f29a999ee87e6ffe088be`. The exact hardening commit is available through `git log -1 --format=%H` on that branch. Production remained at `1118284794bb8820bd8e517a4f0d12bee4c7da1f`. Production rules, data, hosting, and `main` were untouched.

## Architecture and security

The Firebase Auth and Firestore architecture is retained. Protocol version 2 replaces dynamically keyed buckets with typed Firestore documents. The editor still uses the existing versioned in-memory fields, stable record IDs, local pending edits and quoted recovery values. Its storage codec converts the live protocol into the following Firestore shapes.

| Path | Authority and data |
| --- | --- |
| `livePrograms/{programId}/state/head` | Immutable schema and generation, atomic layout encoding, monotonic revision, server time, authenticated author, last operation, UID-bound receipts and single shared start |
| `livePrograms/{programId}/state/meta` | Enumerated program metadata, including a bounded typed host list |
| `livePrograms/{programId}/state/i_{id}`, `s_{id}` | Explicit item and section field maps with stable identities and field-version wrappers |
| `guides/{programId}` | Permanent checkpoint in the established Step 3 format |
| `liveClocks/{uid}` | UID-scoped server clock samples |

The backend enumerates field names separately for program metadata, items and sections. Typed validators enforce boolean flags, supported program types, hex colors, string lengths, and a maximum of 16 hosts with only a name and color per entry. Only known fields may change, and every changed wrapper must carry the current operation ID and either a typed value or a boolean tombstone. Item notes are limited to 32,000 characters, section notes and participant details to 16,000, titles to 500, and media/link text to 2,048. Record IDs must match the document path and use 1–128 alphanumeric, underscore or hyphen characters. Document identity and generation cannot change during an update. Existing fields outside the live allowlist remain in permanent records.

The head validates program scope, UI-independent officer authorization, immutable generation, operation UUID, exact revision increment, a server timestamp, and a receipt that changes only one UID-bound client key with a strictly increasing integer sequence. A receipt also needs a same-transaction record write witness or a layout change. The layout is one unambiguous bounded token sequence, with duplicate identities rejected and at most 400 record entries. Normal record changes must be present in the committed layout. Program type is locked to the permanent program type. Legacy live draft access is disabled in the candidate rules. Sequence live data remains officer-restricted. Signed-in viewers can read Program Flow live records for Onsite Tech View. Direct record deletion is restricted to admin orphan cleanup after deleting the permanent program.

These constraints close the original arbitrary nested bucket-field injection path. Two backend integrity limitations remain. Rules do not dereference every token in the layout to prove that all referenced typed documents exist. A checkpoint validates its server-time stamp, permitted top-level changes, author, generation and revision, but the backend cannot reconstruct and compare its entire nested permanent payload from the live query. Both gaps require resolution before declaring completion. Version 1 sessions need a controlled migration. The development candidate rejects their writes and the new client does not interpret them as version 2.

## Delivery and batching

The original measured 6,290 instrumented document deliveries include 408 initial documents and 5,882 incremental deliveries. The latter are 173 revisions × two changed documents × 17 listeners. A typing transaction reads and updates the head and the affected record. The head update carries receipt, revision, operation metadata and server timestamp. These fields are one document update, even when all of them change. The query preserves one atomic view of record, order and timing. A metadata-only SDK callback can have zero changed documents. Neither callback counts nor application JSON bytes are billing or wire-byte measurements.

The new typed documents keep unrelated records out of a typing write. A 180 ms quiet-input window grows to 420 ms during sustained input. A queued operation ages while an earlier one is in flight, so the burst scheduler accounts for that time and keeps the deadline tied to when the edit entered the queue. The app preserves the existing durable queue, server acknowledgment, offline replay, conflict recovery, and display anchor behavior. Operator heartbeats moved from 12 to 30 seconds, continuous scroll reports are limited to one per eight seconds, and presence expires after 90 seconds. Idle permanent checkpoint time moved from 30 to 90 seconds. Manual Save remains available.

## Emulator reproducibility

Firebase browser SDK 11.10.0. Firebase CLI 14.27.0 for Auth. Firestore emulator 1.23.0. Oracle Java 25.0.5.1. Both emulators used the synthetic project `demo-ssg-step4`, Auth at `127.0.0.1:9199`, Firestore at `127.0.0.1:8187`, and the app at `127.0.0.1:8764`. The candidate rules and indexing config are `firestore.step4.rules` and `firestore.step4.indexes.json`. The standard CLI invocation uses `firebase.step4.json`.

The Cloud proxy denied the default Firebase CLI Firestore download. This run used the official Google Cloud CLI emulator container layer at `https://gcr.io/v2/google.com/cloudsdktool/google-cloud-cli/blobs/sha256:c80698d0db23ccd41561ac655849392c78dbfc4451bce27a0d70a3df9d45af98`. The layer was verified against that SHA-256 digest before extracting `google-cloud-sdk/platform/cloud-firestore-emulator/cloud_firestore_emulator` and its adjacent JAR. The Oracle Java archive was verified against its published SHA-256. Firestore's standard database mode ran with strict single-project checks.

```sh
npm install --prefix /tmp/ssg-sync-tools firebase-tools@14.27.0 @firebase/rules-unit-testing@4.0.1 firebase@11.10.0 playwright@1.65.1
/tmp/ssg-sync-tools/node_modules/.bin/firebase emulators:start --project demo-ssg-step4 --config firebase.step4.json --only auth,firestore
python3 -m http.server 8764 --bind 127.0.0.1
```

When using the verified Google Cloud launcher, start it with Java 25 and run the CLI for Auth only.

```sh
JAVA=/path/to/jdk-25/bin/java /path/to/cloud_firestore_emulator start --host 127.0.0.1 --port 8187 --project_id demo-ssg-step4 --single_project_mode true --single_project_mode_error true --rules firestore.step4.rules
/tmp/ssg-sync-tools/node_modules/.bin/firebase emulators:start --project demo-ssg-step4 --config firebase.step4.json --only auth
```

```sh
export NODE_PATH=/tmp/ssg-sync-tools/node_modules
python3 tests/check-source.py
node tests/adapter.cjs
node --test tests/live-unit.cjs
node tests/step4-rules.cjs
node tests/step4-browser.cjs
SSG_STEP4_EVENT_SECONDS=180 node tests/step4-browser.cjs
SSG_TEST_URL=http://127.0.0.1:8764/ node tests/step3.cjs
node tests/step4-capacity.cjs
```

The harness creates unique synthetic fixtures and permits only loopback backend requests. It uses three independent Chromium contexts and additional Firebase SDK listeners for convergence. Running the rule suite loads the candidate rules into the emulator. Run it before the browser suite.

## Modified files

- `live-schema.js`, `live-model.js`, `live-firestore.js`, and `live-client.js` implement protocol version 2 and batching.
- `firestore.step4.rules` implements typed candidate backend validation.
- `index.html` and `firebase-adapter.js` integrate the new protocol and tuned presence and checkpoint settings.
- `tests/step4-rules.cjs`, `tests/step4-browser.cjs`, and `tests/step4-capacity.cjs` provide repeatable validation and workload estimates.
- `STEP-4.md` and `STEP-4.metrics.json` capture measured results and remaining gaps.

## Test outcomes

| Result | Verification |
| --- | --- |
| PASS | Source checks, protected-file comparison, and existing adapter fixture |
| PASS | All six live synchronization unit tests for field merging, idempotency, structural edits, stale acknowledgments, scheduling, retries and Manila clock behavior |
| PASS | Candidate Firestore rules accepted seven requests and rejected 36 across synthetic authorized, unauthorized, revoked, public and administrative identities |
| PASS | Independent browser synchronization, concurrent field changes, stale same-field conflicts, offline reload, reconnect, late join, save races, program switching, structural ordering, shared TRT and reading anchors |
| PASS | All 12 Step 3 browser regressions using Firebase SDK 11.10.0 and isolated mocks |
| PASS | 180-second intermittent workload with 5 connected clients and around 25% active editing |
| NOT RUN | Production Firebase billing, physical devices, staging deployment and Step 5 acceptance |

The hardening stress run sent 660 editor inputs over 61.211 seconds. Three independent Chromium contexts and 17 additional SDK listeners converged on the final revision and TAKE value.

| Equivalent 20-client emulator stress | Before | Hardened |
| --- | ---: | ---: |
| Acknowledged revisions | 173 | 133 |
| Observed document deliveries across 17 instrumented listeners | 6,290 | 4,930 |
| Ordinary sync document writes, estimated from committed revisions | 346 | 266 |
| Median observation latency | 202 ms | 512 ms |
| P95 observation latency | 383 ms | 552 ms |
| Maximum observation latency | 435 ms | 553 ms |
| Peak local queue | 2 batches | 2 batches |
| Editor reconnect to remote catch-up | 308 ms | 214 ms |
| Display reconnect to visible catch-up | 86 ms | 88 ms |

Observed deliveries fell 21.6%, with the same 408 initial documents and 4,522 incremental document deliveries after the change. Acknowledged revisions and the corresponding ordinary document writes fell 23.1%. The latency tradeoff is visible, with p95 169 ms higher. In the stress segment alone, two transactional document reads per accepted revision plus 480 initial watcher documents and 5,320 incremental watcher documents give about 6,066 base document reads across all 20 clients. That excludes retries, checkpoint and presence traffic, and rule-dependent reads. The estimate is distinct from the 4,930 actual deliveries observed by the 17 instrumented listeners. Git contains the test harness and machine-readable evidence. Browser screenshots remain in `/workspace/shared/ssg-step4-hard-final`.

The 180.252-second intermittent emulator run applied 451 inputs at roughly 25% active duty. All five clients converged after 136 revisions. The two instrumented SDK subscribers received 592 documents in 274 callbacks, of which 48 documents belonged to initial snapshots. There were zero metadata-only callbacks in this run. Application JSON totaled 379,524 bytes across the two observers. The 24 latency observations had a 273 ms median, 323 ms p95 and 376 ms maximum. These JSON bytes exclude protocol overhead and are separate from billable transfer.

## Spark capacity and operating policy

The model uses the published Firestore free allowance of 50,000 document reads and 20,000 writes per day, 1 GiB stored and 10 GiB per month outbound transfer. The Cloud proxy returned HTTP 403 for the official quota and pricing pages during hardening, so their current values could not be independently refreshed in this run. Recheck limits for the eligible project database before event allocation. [Quota reference](https://firebase.google.com/docs/firestore/quotas) · [Billing reference](https://firebase.google.com/docs/firestore/pricing)

The estimates reserve 10,000 reads and 4,000 writes for unrelated application usage, leaving 40,000 and 16,000 as event planning ceilings. They assume two document writes and two transaction reads per ordinary revision, two changed documents per subscriber, six additional rule-read estimates for the writer and two per subscriber, 120 presence writes per display-hour, four checkpoints per editor-hour, and two reconnects per connected client-hour. They include 50 documents per join or recovery, an estimated 250 KiB snapshot, and 3 KiB per observer for a typical changed pair. Rule evaluation charges depend on actual dependent documents, request grouping, reconnects and Firebase caching behavior. Treat the rule-read estimate as a planning scenario. Sustained scroll, structural transactions, retry storms, background application traffic and checkpoints during active rehearsal can increase usage. The calculator chooses the greater of the sustained stress rate and the intermittent event rate divided by the event's editing duty cycle.

One hundred programs at an assumed 250 KiB live snapshot plus a 250 KiB permanent copy occupy about 49 MiB before indexes and metadata. The 1 GiB allowance is shared with other Firestore data. The 10 GiB transfer allowance is monthly, so a single event fitting its document quota still consumes shared monthly capacity. Rules and budgets have separate units from browser callback counts. Quota exhaustion appears as a sync failure with downloadable pending edits. There is no automatic downgrade that drops edits or tells the operator an offline program is synchronized.

| Editors / displays | Hours | Active duty | Base reads | Rule reads | Total reads | Writes | Approx. MiB | Fits event budget |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 1 / 1 | 4 | 10% | 28,714 | 44,014 | 72,728 | 9,172 | 34.2 | No |
| 1 / 1 | 4 | 25% | 67,738 | 109,054 | 176,792 | 22,180 | 72.3 | No |
| 1 / 1 | 4 | 50% | 132,784 | 217,464 | 350,248 | 43,862 | 135.8 | No |
| 1 / 1 | 4 | 100% | 262,870 | 434,274 | 697,144 | 87,224 | 262.8 | No |
| 1 / 1 | 8 | 10% | 57,322 | 88,014 | 145,336 | 18,340 | 67.9 | No |
| 1 / 1 | 8 | 25% | 135,376 | 218,104 | 353,480 | 44,358 | 144.1 | No |
| 1 / 1 | 8 | 50% | 265,462 | 434,914 | 700,376 | 87,720 | 271.1 | No |
| 1 / 1 | 8 | 100% | 525,640 | 868,544 | 1,394,184 | 174,446 | 525.2 | No |
| 1 / 5 | 4 | 10% | 69,050 | 80,702 | 149,752 | 11,096 | 95.7 | No |
| 1 / 5 | 4 | 25% | 160,106 | 197,774 | 357,880 | 24,104 | 210.0 | No |
| 1 / 5 | 4 | 50% | 311,880 | 392,912 | 704,792 | 45,786 | 400.6 | No |
| 1 / 5 | 4 | 100% | 615,414 | 783,170 | 1,398,584 | 89,148 | 781.7 | No |
| 1 / 5 | 8 | 10% | 137,786 | 161,374 | 299,160 | 22,184 | 189.9 | No |
| 1 / 5 | 8 | 25% | 319,912 | 395,536 | 715,448 | 48,202 | 418.5 | No |
| 1 / 5 | 8 | 50% | 623,446 | 785,794 | 1,409,240 | 91,564 | 799.6 | No |
| 1 / 5 | 8 | 100% | 1,230,528 | 1,566,328 | 2,796,856 | 178,290 | 1561.9 | No |
| 3 / 10 | 4 | 10% | 382,198 | 421,706 | 803,904 | 30,879 | 540.4 | No |
| 3 / 10 | 4 | 25% | 928,590 | 1,046,154 | 1,974,744 | 69,907 | 1283.6 | No |
| 3 / 10 | 4 | 50% | 1,839,206 | 2,086,858 | 3,926,064 | 134,951 | 2522.3 | No |
| 3 / 10 | 4 | 100% | 3,660,438 | 4,168,266 | 7,828,704 | 265,039 | 4999.5 | No |
| 3 / 10 | 8 | 10% | 763,746 | 843,386 | 1,607,132 | 61,745 | 1077.7 | No |
| 3 / 10 | 8 | 25% | 1,856,502 | 2,092,250 | 3,948,752 | 139,799 | 2564.1 | No |
| 3 / 10 | 8 | 50% | 3,677,734 | 4,173,658 | 7,851,392 | 269,887 | 5041.3 | No |
| 3 / 10 | 8 | 100% | 7,320,198 | 8,336,474 | 15,656,672 | 530,063 | 9995.9 | No |
| 5 / 20 | 4 | 10% | 1,162,074 | 1,224,882 | 2,386,956 | 53,069 | 1671.9 | No |
| 5 / 20 | 4 | 25% | 2,853,218 | 3,046,114 | 5,899,332 | 118,113 | 4053.9 | No |
| 5 / 20 | 4 | 50% | 5,671,774 | 6,081,482 | 11,753,256 | 226,519 | 8023.8 | No |
| 5 / 20 | 4 | 100% | 11,308,938 | 12,152,274 | 23,461,212 | 443,333 | 15963.8 | No |
| 5 / 20 | 8 | 10% | 2,322,846 | 2,449,658 | 4,772,504 | 106,111 | 3337.6 | No |
| 5 / 20 | 8 | 25% | 5,705,134 | 6,092,122 | 11,797,256 | 236,199 | 8101.5 | No |
| 5 / 20 | 8 | 50% | 11,342,298 | 12,162,914 | 23,505,212 | 453,013 | 16041.5 | No |
| 5 / 20 | 8 | 100% | 22,616,626 | 24,304,498 | 46,921,124 | 886,641 | 31921.4 | No |

Maximum modeled duty cycles after the project reserve
1/1, 4h: 5.2%
1/1, 8h: 2.4%
1/5, 4h: 2.0%
1/5, 8h: 0.6%
3/10, 4h: 0.2%
3/10, 8h: 0.0%
5/20, 4h: 0.0%
5/20, 8h: 0.0%

A displayed 0.0% means no positive duty at the table's 0.1% resolution. Passive presence and reconnections can consume the reserve even without editing. For a Spark event, budget the subscriber count, run a representative rehearsal, and measure project usage before reserving a session. Use the small-event modeled limits as ceilings and leave additional safety margin when actual rule reads, retry rates, or project traffic exceed the assumptions. The requested larger workloads do not have a verified safe Spark envelope. The app does not hide a degraded mode. Operators retain recoverable edits if the project runs out of quota.
