# SSG Operate V2 staging reliability investigation

Historical report. The owner cancelled diagnostic recording. The final candidate removes the recorder and uses the guarded Hosting release documented in [FINAL-COMPLETION.md](FINAL-COMPLETION.md).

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

No staging or production database was accessed for this investigation. The original staging state and physical failures remain open pending final staging deployment and physical acceptance.
