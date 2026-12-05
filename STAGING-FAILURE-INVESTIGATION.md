# SSG Operate V2 staging reliability investigation

The owner’s physical retest of Hosting revision `1db7730f1af72b7d3202419eb520cadde40acb14` **failed** for Android Sequence typing, Song Library TRT, clearing an existing Guide selection, and persisting new Guide items and sections. Live synchronization acceptance is reopened. The candidate still needs owner-operated staging testing.

## Verified evidence

| Observation | Evidence and disposition |
| --- | --- |
| Clearing an existing media selection | Chromium running the archived Hosting source reproduced the visible search field becoming empty while the active selected media URL remained populated after blur. The Guide picker stored the selection separately and offered no clear action. The new **Clear** button removes the selected media and its matching Link, preserves an independently entered Link and manual TRT, and recalculates estimated times. Staging traces are needed to explain the reported reappearance. |
| Adding items and sections | A browser test on a populated Guide, after an initial checkpoint, cleared selected media, added a standalone item, added a section and added a nested item. It delayed the local send while an independent remote edit arrived and forced a disconnect/reconnect. The candidate passed assertions for local visibility, remote editor and display propagation, and Save and reload. A separate test proved a commit whose result was lost could be recognized by its authoritative receipt after reopening. The exact rejection or revision sequence on the affected staging Guide remains unknown. |
| Coalesced structural edits | The deployed Worker validator reproduced HTTP-equivalent 400 **Write to an unrelated record** when a row was added and removed inside the same unsent batch. The coalescer retained deletion entries for the transient row and invalidated every companion field in the batch, including media clearing. The coalescer now omits those never-committed fields. This is evidence for a rejection mechanism, with no staging trace tying it to the owner’s three additions. |
| Song Library TRT | The historical importer omitted duration. The migration preserved legacy typed fields. Earlier local validated-duration and no-duration fixtures are different from the songs selected by the owner. The candidate adds trace marks around duration selection and application. Actual fields, media access and the point of failure on the owner's selections remain unverified. |
| Android keyboard | The owner reports symptoms after the previous Hosting fix. This candidate leaves the typing and capitalization behavior intact and adds timing and focus evidence for the actual device. Chromium emulation cannot resolve the device-specific cause. |

## Protocol audit

The repository’s Worker implementation for staging revision `364753b455c4c5340a3ca84417b3dd9242eab79f` is byte-identical to the candidate under `worker/`. The Hosting trace uses its existing `ssg-live-v1` protocol and schema 3 snapshots. Only local browser notification metadata was added to the transport. The active deployed Worker artifact was outside this isolated investigation.

- The editor diffs against its preceding local view and sends expected versions from the optimistic projection. Layout is a separately versioned field. New rows are sent with their fields in the same batch. Edits queue before send, and the sealed batch keeps its operation ID across retries. IndexedDB stores expected versions and the cached projection inputs.
- The Worker validates membership and typed fields, atomically persists accepted operations and broadcasts the revision and receipt before sending the commit result. Media fields accept strings including an empty string. Field deletion uses an explicit tombstone. Null is invalid for those strings. On the client, a success result alone cannot remove a pending operation. Snapshot or delta receipts remove acknowledged queue entries. Older same-generation snapshots are ignored, and a delta gap reconnects for a snapshot.
- A field or layout conflict moves the affected queued work to recovery and reprojects the accepted server state. This can make edits disappear from the primary view while the Conflict status and recovery copy remain available. Generation changes also move pending work to recovery. Fatal validation errors stop sending and retain the queue under Sync failed. A local visual flash alone does not identify which path occurred. The owner’s staging rejection, recovery status, mutation IDs and revisions have not been collected.
- Save waits for pending receipts, rejects unresolved conflicts, then checkpoints Worker state. The editor’s checkpoint completion updates saved metadata without replacing newer program edits. Sequence focus handling and IME logic have the same behavior as the deployed Hosting candidate. A remote structural change can still require a redraw. The trace records whether that redraw detached the focused node.

## Owner-operated staging trace

Use an explicitly authorized, populated **synthetic** Guide and a synthetic Sequence on the staging Hosting site. The current deployed page requires this candidate's **Hosting-only** release before the editor recording controls are available. Use the approved configuration and the Hosting-only command below. The Cloudflare Worker, Firestore rules and indexes have no required changes. Keep a separate observer signed in to staging and retain the existing program and Durable Object. Any edit or Save in this procedure writes to staging through the normal application and requires separate owner authorization.

From a clean development-branch checkout of the candidate, an authorized operator can build and preflight against the previously approved staging config. The current `deploy-firebase` mode also publishes rules and indexes, so use the generated Hosting config with an explicit staging project and `--only hosting`.

```bash
set -e
STAGING_CONFIG=/absolute/path/to/approved-staging-settings.json
CANDIDATE_SHA=$(git rev-parse HEAD)
node staging/prepare.mjs preflight "$STAGING_CONFIG" "$CANDIDATE_SHA"
PACKAGE_LINE=$(node staging/prepare.mjs build "$STAGING_CONFIG" "$CANDIDATE_SHA")
read -r LABEL KIND HOSTING_DIR VERIFIED_SHA STAGING_PROJECT HOSTING_SITE WORKER_NAME HOSTING_ORIGIN WORKER_ORIGIN <<< "$PACKAGE_LINE"
test "$LABEL $KIND" = 'Staging package'
test "$VERIFIED_SHA" = "$CANDIDATE_SHA"
test -f "$HOSTING_DIR/public/staging-diagnostics.js"
(
  cd "$HOSTING_DIR"
  firebase deploy --only hosting --project "$STAGING_PROJECT" --config firebase.json
)
```

- Sign in as an approved staging officer, open Program Guide or Program Sequence, and press **Start Diagnostic Recording** inside the editor. The timer starts on that press. **Stop and Download** ends the session and saves the trace. After the 90-second or 600-event limit, use **Download Diagnostic Recording**. Download before reloading, signing out, or starting a new trace. The trace stays in memory, sends no telemetry and adds no database or Worker requests.
- On the populated Guide, clear the existing synthetic selection using **Clear**, then add one standalone item, one section and one item inside it. Use short synthetic labels. Keep the observer open and note which edit returns or disappears, whether it reached the observer, and whether status reads Live, Conflict, Sync failed or Reconnecting. For one separately approved repeat, briefly disconnect and reconnect Wi-Fi or make one independent edit from the observer’s officer account. Click Save once after settling. Download the trace, then reload and compare both views. If Conflict or Sync failed appears, preserve the tab and its queue. Share only the diagnostic trace. A recovery copy can contain program data.
- On the affected Android phone, open the long synthetic Sequence and start a new recording from the editor. Type for 15 to 20 seconds on one TAKE, including repeated letters and a short composition or autocorrect operation. Have the second officer make one independent edit. Stop and download with focus still on the same TAKE if possible. The trace records input and composition event classes, elapsed times, animation-frame delay, supported long tasks, and focus detachment on sync redraws. Android’s event sequence and device lag are still required evidence.
- In an authorized synthetic Guide or Sequence, select one representative song and, if available, one with an independently confirmed supported duration. Download a fresh trace after the result settles. Compare the trusted-duration flag, manual override, cache and browser outcomes, `trtApplied`, pending operations and subsequent `syncTrtChange`. A trusted field absent at resolver entry indicates loss before resolution if the approved document probe confirms that exact result has a supported duration. An applied value later changing with the same selection warrants checking mutation, revision and conflict events. `trtInaccessible` includes known restricted links or missing/unsupported URLs. `trtMetadataUnavailable` means the browser returned no usable duration and does not prove why.

The browser trace contains operation UUIDs, up to 12 expected version UUIDs per batch plus the layout version, structural counts, pending counts, revisions and fixed result classifications. It excludes program and row IDs, field values, typed characters, document titles, media URLs, raw error messages and credentials. Only the operator downloads it.

The existing CLI remains opt-in for at most ten owner-approved staging song document IDs, with a ceiling of ten Firestore read attempts and zero writes. It reports presence and the format of each supported duration field, plus link category. It omits document IDs, field values and URLs. Run this only in an authorized staging Cloud Shell with the owner-approved samples.

```bash
read -r -a APPROVED_SONG_IDS -p 'Enter 1–10 owner-approved staging song IDs: '
node staging/song-duration-diagnostic.mjs --approved-staging-samples "${APPROVED_SONG_IDS[@]}"
```

A missing field differs from an unsupported or empty field. Valid numeric seconds or a clock field do not establish that the correct search result was used or that the resolver published it. Drive indexing remains cancelled.

## Recording control follow-up

The recorder in `fe1ef4a4223704fd6f82e89a30d77ddda2df398d` required `ssgTrace=1` at script load and began its limit before the officer signed in. It mounted its button at the viewport edge outside the editor. The controls now appear in the signed-in editor, and neither sign-in nor time on the dashboard uses the recording budget. The previous query does not start recording. The controls survive an editor redraw, and sign-out clears the trace. The Cloud network denied requests to the staging Hosting domains, so the deployed frontend revision and physical phone visibility could not be verified from this workspace.

An operator with access to staging can check the frontend without signing in or querying Firestore. A Hosting fallback can return HTML for a missing JavaScript asset, so check the content type and compare file hashes with an approved package's `public/` files, which are also listed in its `manifest.json`.

```bash
STAGING_ORIGIN=https://ssg-operate-v2-staging.web.app
STAGING_CHECK=$(mktemp -d)
for FRONTEND_FILE in index.html staging-diagnostics.js; do
  curl --fail --silent --show-error --location \
    --header 'Cache-Control: no-cache' \
    --output "$STAGING_CHECK/$FRONTEND_FILE" --write-out "%{http_code} %{content_type}\n" \
    "$STAGING_ORIGIN/$FRONTEND_FILE"
  sha256sum "$STAGING_CHECK/$FRONTEND_FILE"
done
```

## Isolated verification

- **PASS** — Archived Hosting build reproduced the retained selection when only the Guide search field was cleared. Deployed Worker model reproduced the coalesced transient-row rejection before the queue fix.
- **PASS** — 22 live client, staging guard and authentication cases, plus seven real Workerd scenario groups. The competing-layout test preserves the rejected addition in explicit recovery and blocks checkpointing.
- **PASS** — Authenticated Chromium and emulator regression with a populated Guide, trace download and privacy checks, cross-client convergence, shared TRT and display, both lyrics workflows, and legacy library fixtures. Quick latency sampling is local.
- **NOT VERIFIED** — Active cloud Worker revision, exact staging mutation disposition, metadata on the selected real songs, and actual Android behavior. One earlier local run timed out waiting for the fallback TRT hint on the synthetic restricted-song fixture. Subsequent runs passed that check. The live cause remains unresolved.

## Isolated test commands

Use the loopback services and test dependencies in [STEP-4-FINAL.md](STEP-4-FINAL.md).

```bash
node --test tests/live-unit.cjs tests/staging.cjs
node tests/step4-final-server.cjs
SSG_CRITICAL_ONLY=1 node tests/step4-browser.cjs
SSG_STEP4_LIBRARY=1 SSG_STEP4_QUICK=1 node tests/step4-browser.cjs
python3 tests/check-source.py
```

No staging or production database was accessed for this investigation. The original staging state and physical failures remain open pending the bounded owner trace.
