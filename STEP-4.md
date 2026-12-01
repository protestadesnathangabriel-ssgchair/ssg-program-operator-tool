# SSG Operate 2.0 Step 4

Development branch `ssg-operate-v2-development`. Step 3 was resumed from `ff1102e1706b1305b4ffd60a074404fd50747adb`. The audited production baseline is `1118284794bb8820bd8e517a4f0d12bee4c7da1f`.

## Architecture

Firebase Auth remains the identity provider. Live state and permanent records use distinct Firestore namespaces. Firestore can enforce the existing Firestore user-role document in the same ruleset. Realtime Database has no way to look up those roles from a rule. A separate trusted claims or role-provisioning service would require an additional deployment and operating model. This implementation uses Firestore alone for live updates and requires no paid service. RTDB Spark permits 100 simultaneous connections, 1 GB stored and 10 GB downloaded per month. The 20-client test is below that connection limit. Securing RTDB against the existing Firestore role model was the deciding constraint. [Firebase pricing](https://firebase.google.com/pricing)

The Step 3 publisher used trailing 120 ms and 500 ms timers and shared busy flags. Continuous input could defer both deadlines indefinitely. The prompter subscribed to saved and draft state separately, then ignored saved updates once a draft existed. Those were verified source defects. The historical tablet incident itself was not replayed.

The editor keeps its local model responsive immediately. Its first edit starts a fixed 180 ms batch window. Other edits in that window coalesce by field. A completed Firestore transaction does not clear the edit queue. A server-confirmed query snapshot must include the batch receipt. Retries reuse the same ID and sequence number. A 3 second missing acknowledgment retries the same batch, and transient failures use jittered backoff. Confirmed online state comes from a server snapshot, with offline and pending states reported separately.

## Version 1 schema and ordering

| Location | Contents |
| --- | --- |
| `guides/{programId}` | Permanent Step 3 shape and explicit or idle checkpoint, including the acknowledged live generation and revision |
| `livePrograms/{programId}/state/head` | Schema version, immutable generation and program ID, atomic layout, monotonic revision, last operation ID, author UID, server timestamp, client sequence receipts and shared program start |
| `livePrograms/{programId}/state/meta` | Grouped versioned program metadata |
| `livePrograms/{programId}/state/b0…b63` | Record buckets assigned by stable section/item IDs. Versioned field values or tombstones keyed by encoded field path. |
| `liveClocks/{uid}` | Account-scoped server-time sample |
| IndexedDB `ssg-live-pending-v1` | User, program and tab-scoped batches, cached acknowledged base and conflicting values |

The header and affected shards commit in one transaction. A single collection query observes the complete atomic view. Clients joining or recovering read the current state, so there is no replay gap or dependency on old events. Ordinary typing updates a field in its existing bucket and the header. Unrelated buckets are neither read by that transaction nor written. Firestore still delivers the changed bucket document and header to each watcher. Structure and the associated schedule changes share one transaction.

A batch records each field's expected prior version. Changes to independent fields commute. For a stale same-field write, the acknowledged version stays canonical and the conflicting batch and dependent pending edits remain downloadable. An officer can compare the exported values, discard the conflict in the editor, and reapply selected text. This is field-level concurrency. Host assignments are still one metadata field because the Step 3 host list has no stable host IDs. Structural edits conflict when based on an older layout. Tombstones and current layout membership prevent stale field edits from reviving deleted IDs.

A checkpoint saves the acknowledged materialized guide and has a server-time marker at the exact generation and revision. The candidate rule rejects writes through older clients once a program has live state. A new blank program remains local until its first Save creates an authorized program ID. The existing legacy draft collection is ignored by the new views. The engine stores current field values, bounded receipt maps and tombstones instead of retaining the whole edit history. An administrator’s existing Delete action cleans up orphaned live buckets after the permanent record is removed. A new generation uses a new program identity or a controlled migration. There is no automatic destructive expiry of an unsaved active session.

## Offline, security and displays

Pending edits survive browser reload in IndexedDB. Account and program IDs partition replay. A browser tab with Web Locks claims its client ID to prevent a duplicated tab from sharing an acknowledgment sequence. The sign-out and account-change paths stop editor subscriptions. The application does not provide an encrypted storage boundary against someone with developer tools in the same OS browser profile. An officer who loses authorization receives a sync failure and can export pending work. Server rules remain authoritative after reconnect.

The candidate rules require an existing program, approved writer, matching author, allowed document envelope, immutable live generation and monotonic revision. Bucket changes must be atomic with the matching header. Shared timing accepts one start and requires a server timestamp. Public readers cannot subscribe to live state. Signed-in viewers retain read-only live Program Flow access for Onsite Tech View. Protected Sequence drafts require an officer. Role records remain admin-controlled. Rules bound bucket names, maps, receipts and envelope keys. A fully enumerated server-side validator for every dynamic field path and nested value is still outstanding.

Prompter and Host View retain keyed script nodes and shift scroll only as needed to preserve a surviving reading anchor. Onsite retains keyed rows. Program TRT starts only from the authorized Start Program action. Displays estimate the server-to-device clock offset from a round-trip sample, extrapolate from a monotonic clock and resample on reconnect. Cue timing remains separate. Presence remains advisory and rate limited.

## Preliminary capacity estimates

Firestore Spark publishes 20,000 writes and 50,000 reads per day, 1 GiB stored and 10 GiB per month outbound transfer for the eligible free database. The table assumes 0.2 acknowledged typing batches per second per editor, two document writes and two transactional reads per batch, two changed documents delivered per connected editor/display, 12 periodic saves per editor-hour, and one steady heartbeat per display every 12 seconds. This is a planning floor. Role-rule reads, checkpoints, retries, reconnections, structural writes and active scroll updates add costs. The observed stress rate is listed separately from this duty-cycle estimate.

| Editors + displays | Writes/hr | Reads/hr | 4 h writes / reads | 8 h writes / reads |
| --- | ---: | ---: | ---: | ---: |
| 1 + 1 | 1,752 | 4,320 | 7,008 / 17,280 | 14,016 / 34,560 |
| 1 + 5 | 2,952 | 10,080 | 11,808 / 40,320 | 23,616 / 80,640 |
| 3 + 10 | 7,356 | 60,480 | 29,424 / 241,920 | 58,848 / 483,840 |
| 5 + 20 | 13,260 | 187,200 | 53,040 / 748,800 | 106,080 / 1,497,600 |

At an assumed combined header and changed bucket size of 4 KiB, live listener downloads alone are approximately 5.6, 16.9, 109.7 and 351.6 MiB per hour respectively. Initial joins or query recovery consume a snapshot of up to 66 documents per client. If each combined current snapshot is 150 KiB, a 20-client reconnect burst is about 3 MiB before protocol overhead. One hundred programs with that footprint use about 15 MiB of live document payload before index and permanent copy overhead. IndexedDB holds a current base and coalesced batches per active program and tab. Large offline conflicts use additional storage proportional to the changed fields. Heavy configurations can exceed Spark quotas. The tests measure emulator behavior and do not establish quota capacity or latency for a production event. [Firestore quotas](https://firebase.google.com/docs/firestore/quotas)

## Reproduce

Run commands from the repository root. The test program and browser harness accept only loopback endpoints and use synthetic accounts in `demo-ssg-step4`. Tests create unique fixtures without clearing any database.

```sh
npm install --prefix /tmp/ssg-sync-tools firebase-tools@14.27.0 @firebase/rules-unit-testing@4.0.1 firebase@11.10.0 playwright@1.65.1
/tmp/ssg-sync-tools/node_modules/.bin/firebase emulators:start --project demo-ssg-step4 --config firebase.step4.json --only auth,firestore
python3 -m http.server 8764 --bind 127.0.0.1
```

```sh
export NODE_PATH=/tmp/ssg-sync-tools/node_modules
python3 tests/check-source.py
node tests/adapter.cjs
node --test tests/live-unit.cjs
node tests/step4-rules.cjs
node tests/step4-browser.cjs
SSG_TEST_URL=http://127.0.0.1:8764/ node tests/step3.cjs
```

The cloud proxy denied the Firebase CLI download from `storage.googleapis.com`. The run used the Google Cloud CLI emulator image blob `sha256:c80698d0db23ccd41561ac655849392c78dbfc4451bce27a0d70a3df9d45af98` from Google Container Registry, verified the blob SHA-256, and extracted Google's Firestore launcher and JAR. The launcher required Java 25. The Java archive was verified against Oracle's published SHA-256. Firestore ran on loopback with the candidate rules and strict demo project mode. Firebase CLI supplied the Auth emulator separately. No production credentials or production writes were used.

## Files

- `live-model.js`, `live-client.js`, `live-firestore.js`, `live-dom.js`, `live-clock.js`
- `index.html`, `firebase-adapter.js`, `onsite-tech-view.js`, `workspace.css`
- `firebase.step4.json`, `firestore.step4.rules`, `firestore.step4.indexes.json`
- `tests/live-unit.cjs`, `tests/step4-browser.cjs`, `tests/step4-rules.cjs`
- `tests/step3.cjs` and `tests/mock-adapter.js` updated for Firebase 11.10.0 and the new transport contract. Existing Step 3 assertions remain in use.

## Verification and remaining work

| Status | Check | Evidence |
| --- | --- | --- |
| PASS | Source and Step 3 adapter | JavaScript and HTML script syntax, explicit local assets, protected files, and the previous template, metadata, authorization and record compatibility adapter checks |
| PASS | Unit tests | Independent field changes, stale versions, generation mismatch, duplicate receipts, atomic moves and deletion, fixed publish deadline, idempotent retry, acknowledgment isolation, Manila midnight and clock correction |
| PASS | Firebase Emulator rules | Authorized initialization and checkpoint, public and viewer denial for protected Sequence drafts, unapproved writes and timer denial, forged author rejection, generation and revision gates, server-time start, revocation, self-approval rejection, operator ownership, and admin-only orphan removal |
| PASS | Independent Chromium contexts against Auth and Firestore emulators | Distinct officer accounts, unsaved Sequence and Guide edits, separate-field and separate-TAKE changes, recoverable same-field conflict, durable offline reload, display reconnect, late join, save response race, pending program switch, Guide ordering and Onsite viewer updates |
| PASS | Fullscreen and shared timing | Stable keyed reading anchor and fullscreen, simultaneous authorized Start, matching displays, reload and a synthetic device clock three minutes fast |
| PASS | Step 3 browser regression | All 12 scenarios passed, including the real Firebase SDK startup with synthetic backend interception, exports, responsive sizes, libraries, role UI, timing footer and lyrics |
| PASS | Emulator stress | 660 editor inputs at an intended 92 ms cadence over 61.186 seconds. Three independent Chromium contexts and 17 additional Firebase SDK listeners converged. |
| NOT RUN | Production, staging and physical devices | Google consent, real Firebase latency and quota usage, physical devices, and extended event rehearsals belong to Step 5 |

The stress fixture produced 173 acknowledged revisions and a maximum local queue of two batches. All 20 clients reached the same final revision and TAKE value. The 17 instrumented SDK listeners recorded 6,290 document deliveries including initial snapshots. The browser observed the sampled editor input or a newer coalesced value in 202 ms median, 383 ms p95 and 435 ms maximum across 45 samples. The offline editor's recovered edit reached the remote display in 308 ms after reconnect in this run. The disconnected display caught up in 86 ms after reconnect. These are measurements on the loopback emulator.

The browser evidence includes an editor with a held pending batch, its independent prompter, offline recovery, a conflict and its recovery control, the reconnected editor, Onsite Guide updates and two shared TRT views. Screenshots are under `/workspace/shared/ssg-step4`. The machine-readable run is in `STEP-4.metrics.json`.

**STEP 4 IN PROGRESS.** The emulator candidate passes the exercised authorization and synchronization cases. Backend validation still needs to enforce the allowable nested record field paths and values within each bucket. Spark capacity at larger event sizes also requires a workload policy or further efficiency work. No staging deployment, production configuration change, merge, or Step 5 work was performed.
