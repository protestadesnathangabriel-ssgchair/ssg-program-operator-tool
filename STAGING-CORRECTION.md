# SSG Operate 2.0 Step 5 staging correction

The starting staging revision is `a15655489dca557a09b8554179825f844a8c6cf0` on `ssg-operate-v2-development`. Production main is `1118284794bb8820bd8e517a4f0d12bee4c7da1f`. The staging project remains `ssg-operate-v2-staging`. The site and Worker remain `https://ssg-operate-v2-staging.web.app` and `https://ssg-operate-v2-staging.protestadesnathangabriel-ssggov.workers.dev`. All verification for this correction uses synthetic data and isolated local services. The owner’s prior device acceptance is separate evidence.

## Findings and changes

| Owner-reported failure | Source evidence and correction |
| --- | --- |
| Continuous typing | A socket close during commit schedules subscription retry, then the failed commit used to replace it with a send retry that returns immediately while disconnected. A regression test forces this order and verifies reconnect, stable operation ID, and exact convergence. The local queue now coalesces IndexedDB requests so each input does not enqueue another full snapshot. The bounded broadcast deadline and field conflicts remain. One in-flight mutation per editor bounds WebSocket sends while a batch waits for acknowledgment. The editor avoids a duplicate full DOM read and updates only the edited TAKE inside the visible Sequence preview and preserves open media/details panels while applying a live update. Incoming state waits for the active composition to finish before replacing editor DOM. The exact trigger of the owner’s cloud observation remains unconfirmed. |
| Save with simultaneous edits | The server held the same queue for live edits and the entire Firestore checkpoint HTTP request. The editor also waited for all queued changes, including ones made after Save, and applied out-of-order checkpoint metadata to its saved-list cache. Save now seals its current batch boundary, captures an immutable accepted state, and serializes Firestore writes separately from live mutations. The CAS and revision checks remain. UI handling ignores older checkpoint responses and distinguishes a saved checkpoint from newer live edits. |
| Searchable libraries | The prior staging fixture stored `link` and `mediaType`, while the media adapter read `url` and `mimeType`. Search candidates still come from the indexed `searchTerms` array. Live editor redraws also cleared in-progress picker searches. The editor now defers a redraw while the picker is active, and publishes the selected media rather than each search keystroke. The adapter handles old and new field aliases, normalizes accents consistently while checking legacy tokens, and matches canonical metadata fields. Neither absence of real staging rows nor a cloud permission issue was independently verified. |
| Automatic TRT | A missing URL from the search mapping prevented metadata fallback. The Sequence editor could fill TRT without cascading estimated times. Both editors now use trusted numeric or clock-format library metadata, validated session cache keyed by file and URL, then accessible browser media metadata. A metadata result can now survive editor DOM replacement and updates only the same program, cue, and selected file. Automatic timing updates downstream scheduled fields and protects explicit overrides. Restricted Drive URLs retain manual entry. |
| Lyrics and Video Lyrics | Search and retrieval depend on indexed lyrics with content in the authorized collection. The old lineup adapter returned the nested saved request while the UI expected the actual lineup at `result.payload`, and the Save response lacked the name shown by the UI. The Text Lyrics launcher and ready handler also called a missing handshake function, which threw in Chromium. The existing ready and local-storage handoff now run without the obsolete call. The adapter returns the UI contract, preserves document IDs and stored payload, and accepts title/name aliases. Synthetic fixtures include long multiline lyrics, song metadata, and bundled video. The correction does not copy or read the production library. |

## Local verification

**STEP 5 CORRECTION CANDIDATE READY.** All five areas passed local regression. The owner’s prior 23 staging passes are the baseline, and locally applicable regression coverage passed. Physical-device acceptance, live-cloud free-tier efficiency, and cloud hibernation remain NOT RUN for this revision.

| Local workload | Measured seconds | Inputs | Clients | Revisions | Peak queue | Editor retry schedules | Median / p95 / max (ms) | Checkpoint calls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Sustained | 61.485 | 660 | 20 | 116 | 2 | 0 | 158 / 812 / 925 | 0 |
| Five-minute sustained | 300.457 | 3000 | 20 | 530 | 2 | 1 | 165 / 872 / 1152 | 0 |
| Intermittent rehearsal | 360.528 | 901 | 20 | 276 | 2 | 1 | 242 / 472 / 770 | 0 |

The scripts used 72 TAKEs, a roughly 70 KiB canonical JSON snapshot, three independent authenticated Chromium contexts and 17 WebSocket readers. Targeted DOM input events recorded latency to remote rendering; the final value was compared exactly. The intermittent run used roughly 25% input duty. The long runs include reader lease renewal. Some browser suites overlapped on the local host. These timings do not measure cloud latency or CPU. Retry counts measure scheduled editor retries, including lease renewal when it occurred. The earlier five-minute observer attempt failed because its test sockets waited for the previous connection to finish closing. The verified harness starts replacement sockets and checks convergence against the latest canonical revision.

| Verification | Result |
| --- | --- |
| Existing Step 3 matrix | PASS 12 scenarios |
| Combined authenticated Chromium correction run | PASS 10 scenarios, including IME, reversed Save responses across reconnect, media and song selection, automatic timing in both editors, lyrics by ID, lineup reload, and both text and video prompters |
| Local Workerd against Firestore | PASS 7 scenario groups, including an actual delayed Firestore commit while another live mutation was accepted and the final permanent revision advanced |
| Firestore Rules | PASS 5 approved and 11 rejected requests |
| Unit and JWT verifier, adapter, source and staging checks | PASS 16 unit/verifier tests, 3 staging tests, adapter smoke and static source checks |
| Staging Hosting allowlist and Wrangler dry run | PASS 28 frontend assets and existing SQLite migration |
| Correction retest on the owner's isolated cloud | NOT RUN. No cloud writes or deploys were authorized for this turn |

At 25% duty over four hours, 1 editor and 5 displays projects 13,072 Firestore reads, 2,826 Firestore writes and 12,379 SQLite writes. 3 editors and 10 displays projects 27,288 Firestore reads, 5,828 Firestore writes and 37,131 SQLite writes. The projection preserves the historical workload-rate floor, uses the larger local snapshot, and retains the 20% reserve. The Firestore writes in that projection include presence and checkpoints. Ordinary script edits produce no Firestore writes. [Detailed metrics](STAGING-CORRECTION.metrics.json)

There are no ordinary Firestore script writes. The Worker still uses one SQLite row write per accepted live revision. Checkpoints and the existing presence/authentication costs remain, and the batch windows are unchanged. Use the prior model’s 20% account reserve until actual staging quotas, CPU and usage are measured. The relevant approximate daily allowances and stop conditions remain documented in [STAGING-CAPACITY.md](STAGING-CAPACITY.md).

### Reproduce locally

Use the emulator ports, Wrangler dev configuration, static server, Chromium and Node dependencies in [STEP-4-FINAL.md](STEP-4-FINAL.md). Use unique output directories for each run.

```bash
node --test tests/live-unit.cjs tests/step4-final-auth.mjs tests/staging.cjs
node tests/step4-final-rules.cjs
node tests/step4-final-server.cjs
node tests/adapter.cjs
python3 tests/check-source.py
SSG_TEST_URL=http://127.0.0.1:8764/ node tests/step3.cjs
SSG_STEP4_LIBRARY=1 SSG_STEP4_QUICK=1 SSG_STEP4_OUTPUT=/tmp/ssg-correction-ui node tests/step4-browser.cjs
SSG_STEP4_OUTPUT=/tmp/ssg-correction-60 node tests/step4-browser.cjs
SSG_STEP4_CONTINUOUS=1 SSG_STEP4_EVENT_SECONDS=300 SSG_STEP4_OUTPUT=/tmp/ssg-correction-300 node tests/step4-browser.cjs
SSG_STEP4_EVENT_SECONDS=360 SSG_STEP4_OUTPUT=/tmp/ssg-correction-360 node tests/step4-browser.cjs
```

## Update the existing staging deployment

In Chrome, open Google Cloud Shell. Use your existing checkout, existing `staging.local.json`, and the previously authorized staging credentials. If the file is missing, fill it from `staging/config.example.json` with the existing project, Hosting site, Worker/account/subdomain, and the four public Web App values. Preserve the existing names, namespace and secrets. Work on a clean staging development checkout.

```bash
cd ssg-program-operator-tool
git switch ssg-operate-v2-development
git pull --ff-only origin ssg-operate-v2-development
git log -1 --format=%H
read -r -p 'Reviewed correction commit: ' REV
nvm use 24
npm install --prefix /tmp/ssg-stage-tools firebase-tools@14.27.0 wrangler@4.54.0
export SSG_STAGING_BIN_DIR=/tmp/ssg-stage-tools/node_modules/.bin
"$SSG_STAGING_BIN_DIR/firebase" login --no-localhost
read -rs -p 'Cloudflare staging deployment token: ' CLOUDFLARE_API_TOKEN
export CLOUDFLARE_API_TOKEN
printf '\n'
node staging/prepare.mjs preflight staging.local.json "$REV"
```

Only after the authenticated preflight succeeds, run the approved staging update. The same Worker name and unchanged `v1` migration preserve the SQLite namespace. The staging frontend and candidate Firebase rules are built from the pinned revision.

```bash
node staging/prepare.mjs deploy-worker staging.local.json "$REV"
node staging/probe.mjs staging.local.json
node staging/prepare.mjs deploy-firebase staging.local.json "$REV"
unset CLOUDFLARE_API_TOKEN
gcloud auth list --filter=status:ACTIVE
node staging/fixtures.mjs staging.local.json ssg-operate-v2-staging --libraries-only
```

Fixture provisioning creates versioned IDs `stage-media-v2`, `stage-legacy-video-v2`, `stage-song-v2` and `stage-lyrics-v2` only if they do not exist. With `--libraries-only`, the tool never creates or edits a guide, including the disposable guide from an earlier run. Existing library documents and previously imported records are retained. It uses a separate authorized staging operator identity and does not need wider Worker IAM. If a versioned fixture ID already contains custom data, leave that record in place and review it before choosing a new synthetic ID. Re-running does not reset edited fixtures.

## Actual-device retest

1. On the laptop editor and Android prompter, type continuously for a minute. Confirm live updates during typing, then compare the entire final TAKE. Repeat with the tablet as editor, with paste and an IME where available.
2. As two officers, edit separate fields while saving from both devices. Repeat with reconnect and program switching. Inspect the staging Firestore guide’s checkpoint revision and both edited fields. Confirm an unapproved viewer stays read-only and cannot open Sequence.
3. Search for `café video`, `legacy film`, `harmony song`, and `harmony lyrics`. Open the legacy media link and select indexed media in both editors. Confirm duration, subsequent times, and a manual override. Verify unknown restricted Drive durations still ask for manual TRT.
4. Load the long lyrics by ID from search, edit and save a lineup, reload it, and open the Text Lyrics Prompter. Select the same synthetic song in Video Lyrics, choose Sky, verify playback and fullscreen on both device sizes.
5. Spot-check shared Start/TRT, scroll anchors, late join, offline reload, deletion on a fresh disposable synthetic guide, and native Word export. Record PASS, FAIL, BLOCKED, or NOT RUN. Keep extended cloud rehearsals outside this correction.

## Library migration procedure for a later authorized Step 6

The standalone tooling and Cloud Shell instructions are in [LIBRARY-MIGRATION.md](LIBRARY-MIGRATION.md).

This procedure is preparation only. Use a separately approved administrator and two explicit project IDs. Inventory `mediaLibrary`, `songLibrary`, and `lyricsLibrary` with paginated read-only queries. Preserve each document ID and its original Firestore typed fields, including `searchTerms`, `searchText`, links, MIME types, durations, lyrics, version, dates, and source metadata. Compare counts and sample source link permissions in a private manifest. Exclude user, role, lineup, and program collections. Confirm rights to each media link and keep original access permissions.

Run a dry comparison against the destination without writing. Create new documents only through an existence precondition and review all ID collisions. Apply reviewed field repairs only with a document update-time precondition and a backup of the destination record. Keep compatibility aliases and existing indexed terms. Validate destination category counts, access, search, duration, and lyrics by exact ID before switching any client. Use small rate-limited batches within the free quotas and retain the manifest so an authorized operator can roll back only changes from that migration. No exports, imports, or production credentials were used for this correction.
