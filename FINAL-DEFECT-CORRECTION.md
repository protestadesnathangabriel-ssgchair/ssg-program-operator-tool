# SSG Operate V2 consolidated final defect correction

**Physical acceptance remains NOT VERIFIED.** The owner reported that the migrated libraries, both lyrics prompters, cross-device live synchronization and access restrictions passed in staging. This candidate addresses trusted Song Library durations and the mobile Program Sequence input path. The physical phone keyboard and the metadata of the owner's selected staging songs were outside the isolated test environment.

## Song Library TRT

The historical XLSX importer at `707888d^:import.html` mapped song ID, title, link, source sheet and search fields into `songLibrary`. It mapped duration for **program items**, and omitted duration from song documents. The non-destructive migration copies original typed fields without enriching them. This is a confirmed source-schema limitation. It does not establish the metadata distribution of the 16,318 migrated songs or the field values of the owner's selections.

The adapter recognizes existing `durationSeconds`, `trtSeconds`, `duration`, and `trt` fields with positive numeric seconds, decimal-second strings, or valid clock strings. Boolean values, invalid clocks, empty values, and strings with unknown units do not become durations. Both pickers retain the normalized duration through result selection. Selection tries trusted metadata, then validated per-file-and-URL cache, then accessible browser media metadata. Unknown media types use a video element to allow extensionless supported sources. Restricted Google Drive/Docs links use manual TRT when trusted duration is absent. No Drive indexing or file access was added.

Automatic values update the canonical TRT and the following estimated cue times. When a legacy timing override flag is absent on the server, the client sends the displayed manual/automatic flag together with the changed time so a subsequent reload cannot mistake a generated time for a manual override. The resolver retains its per-cue selection token and checks explicit manual TRT before applying an asynchronous result.

If the owner wants evidence from actual staging, first authorize specific representative IDs. Run only in the approved Cloud Shell session. The diagnostic is staging-only, makes at most ten read attempts, and prints ordinal sample numbers, field-format classifications and a broad link type. It prints no document IDs, titles, URLs, lyrics, values or tokens.

```bash
read -r -a APPROVED_SONG_IDS -p 'Enter 1–10 owner-approved staging song IDs: '
node staging/song-duration-diagnostic.mjs --approved-staging-samples "${APPROVED_SONG_IDS[@]}"
```

No staging samples were queried. A song without valid metadata and with an inaccessible media link still requires a manual duration or separately approved trusted metadata.

## Mobile input

The baseline listener rebuilt and normalized the full 72-TAKE model for each keystroke, then cloned and diffed it and scheduled IndexedDB serialization. Remote acknowledgments and peer changes could rebuild the editor and replace the focused textarea. The profile detected an active-node replacement in both baseline CPU profiles. These are verified contributors in Chromium. Automatic capitalization was also on the synchronous path, but the measurements do not isolate it as the sole cause of lag on the physical phone.

The new path normalizes only the active TAKE title or notes, submits typed field changes with their expected versions, and schedules preview and bounded local persistence separately. Pending field edits are flushed to IndexedDB before sending. Composition text is kept intact until composition ends. Cancellable insertions and paste use the native editing command when the transformation can be applied without modifying surrounding text. Remote text updates patch the focused sequence in place and defer surrounding layout changes while its existing TAKE is being edited. Existing live batching, conflicts, checkpoint and offline recovery remain in use.

The profiling harness used Chromium mobile emulation, 72 populated TAKEs, 214 injected characters per profile, and a separate officer sending concurrent edits. The input-to-frame measure is a requestAnimationFrame proxy, not an instrumented Android paint. Long-task counts are for the same input workload, and elapsed run time can differ. The candidate's input timing includes the preceding beforeinput event when present.

| Chromium profile | Handler p95 before → after | Input-to-frame p95 before → after | Long tasks before → after | Focused node preserved after |
| --- | ---: | ---: | ---: | --- |
| Normal | 23.3 → 1.7 ms | 112.3 → 15.3 ms | 43 → 0 | Yes |
| 4× CPU slowdown | 81.4 → 6.0 ms | 593.8 → 55.3 ms | 216 → 17 | Yes |

Both candidate runs reached the exact expected canonical text with zero observed missing or duplicated characters. Chromium also exercised composition, paste with a case-sensitive URL, Enter, cursor movement, Backspace and undo. The existing UI suite covers TAKE formatting and native DOCX. Android keyboard acceptance remains unverified.

## Consolidated results

Tested application commit `58291f7e9e9b5bbe7c991058909fdb8f3d675af4`. Changed application files are `index.html`, `firebase-adapter.js`, and `live-client.js`. Test changes are in `tests/adapter.cjs` and `tests/step4-browser.cjs`. The optional diagnostic is `staging/song-duration-diagnostic.mjs`.

| Check | Result |
| --- | --- |
| Authenticated browser regression | PASS, 10 groups including schema-compatible search, both lyrics prompters, Guide and Sequence TRT, offline recovery, shared TRT, cross-device synchronization and conflicts |
| 20-client Workerd and browser stress | PASS, 660 inputs over 61.4 seconds, 45 remote samples, 498 ms p95 and 577 ms maximum |
| Chromium mobile typing profiles | PASS, both local render targets and exact canonical text |
| Step 3 UI, adapter, Workerd, Firestore Rules, unit, security, migration compatibility and staging tests | PASS, 12 UI cases, adapter smoke, 7 Workerd groups, 5 rules allows and 11 denies, 31 unit and compatibility tests |
| Local staging package and source checks | PASS |
| Corrected physical Android typing and Song Library TRT on the owner's selected songs | NOT VERIFIED |

Local stress produced 122 accepted Worker revisions and SQLite writes, 2,562 Worker sends, zero checkpoint writes, and zero retries. The full browser run recorded 220 Firestore, 31 Auth and 16 Worker HTTP requests. These counts cover local fixtures and include browser setup and library tests. They are neither production traffic nor billable document counts. The correction adds no per-keystroke Firestore writes and preserves the existing 20% quota reserve.

Firebase Hosting alone is sufficient to stage the candidate. The deployed staging revision's Worker, rules and indexes are unchanged by the candidate. Package construction used synthetic configuration and performed no deployment.

## Physical retest

- **Song TRT** Select an approved Song Library result with confirmed positive seconds or a clock-formatted duration in each editor. Verify duration, subsequent estimated times, and persistence after Save and reload. Change selections quickly and confirm that a manual override wins. Check one approved restricted Drive link without duration and enter TRT manually.
- **Phone keyboard** On the affected Android phone and keyboard, open a long Sequence. Rapidly enter repeated letters, use IME/autocorrect, move the cursor, paste a URL, use Backspace and undo, and compare text on a separate signed-in prompter while another officer edits. Record whether the keyboard and focus remain stable.
