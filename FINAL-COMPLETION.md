# SSG Operate 2.0 consolidated redevelopment

Step 1 prepares the final application candidate. Staging release and physical acceptance remain pending. The owner established that an earlier staging retest served older HTML and that the diagnostic asset was missing. The earlier phone observations therefore do not establish how this candidate behaves on Android.

## Sequence editing and persistence

The active TAKE title and script use native browser editing. Input publishes only the changed TAKE fields through the existing live queue. The input handler does not execute an editing command, rewrite the textarea value, restore its selection, or walk and diff the entire Sequence. The editor leaves IME composition alone and publishes canonical text when composition commits. It batches preview updates by frame and maintains the IndexedDB durability barrier before sending. Other Sequence metadata defers whole-editor reconciliation to a frame during typing.

Canonical text uses the existing ALL CAPS formatter and preserves URL and email case. The textarea visually uppercases while editing where that produces the same canonical string. Mixed-case protected tokens and case transformations that change string length use the native visual text until blur. The preview, live state, saved script, native selection copy, copy script and DOCX use canonical text. Native selection copying converts only the selected range using offsets mapped through the full string, so a partial URL or email keeps its case.

Acknowledgments and peer changes leave the focused TAKE textarea and selection alone. Other TAKE text can update in place. Structural or timing redraws are reconciled after focus leaves the active TAKE. Same-account and different-account devices retain distinct session identities. Existing bounded batching, authoritative receipts, offline queue, conflict recovery and Save checkpoints are in place.

Guide media Clear, matching-link removal, manual overrides, transient-row coalescing, layout ordering and structural persistence are preserved. TRT resolves from valid trusted metadata, then a validated per-file and URL cache, then accessible browser metadata. With no usable duration, the operator can enter TRT manually. This includes restricted Drive songs that lack trusted metadata. Both editors retain schedule recalculation and manual overrides.

The temporary recorder, UI controls, browser trace hooks and trace tests were removed. This release uses ordinary synchronization status and recovery. It includes no new Firestore operations per keystroke and preserves the existing 20% quota reserve.

## Local measurements

Chromium mobile emulation with 72 populated TAKEs, 214 repeated-letter and ordinary inputs per run, and an independent officer editing another TAKE. The baseline is archived commit `80e11e037067a7a96650b9dc7f0bd6e7b4892a3d`. Handler time includes the preceding beforeinput event when present. Input-to-frame is an animation-frame estimate. Remote values in this table are single final-convergence samples per profile.

| Profile | Handler p95, baseline → candidate | Input-to-frame p95, baseline → candidate | Long tasks, baseline → candidate | Final remote convergence, baseline → candidate |
| --- | ---: | ---: | ---: | ---: |
| Normal | 1.0 → 1.3 ms | 15.6 → 15.0 ms | 0 → 0 | 846 → 868 ms |
| 4× CPU slowdown | 4.7 → 4.7 ms | 43.0 → 18.9 ms | 12 → 1 | 809 → 96 ms |

Both profiles kept the focused node and produced exact canonical text at the display. The candidate also asserted the exact raw native text during typing and exercised clipboard paste, repeated letters, Backspace, Enter, undo, caret movement and composition. Chromium emulation cannot establish physical Android acceptance.

## Regression results

| Area | Result |
| --- | --- |
| Authenticated browser with local Workerd, Auth and Firestore | PASS, 12 scenarios including same-account and different-account sessions, unsaved text, focused selection, offline reload, reconnect, conflicts, Save, both lyrics prompters, shared clock, Onsite Tech View and access control |
| Populated Guide and TRT | PASS, matching link removed while independent link and manual TRT survive; standalone and nested items and section survive reconnect and checkpoint reload; trusted metadata, browser durations and manual fallback exercised |
| Responsive UI, clipboard and native DOCX | PASS, 12 cases across phone, tablet and desktop layouts |
| Worker, Rules and adapter | PASS, 7 Workerd scenario groups, 5 Firestore Rules allows and 11 denies, Firebase adapter smoke |
| Unit, security, synthetic migration compatibility and Hosting verification guards | PASS, 36 cases including asset hash and Hosting site checks |
| Staging package | PASS, local clean-checkout build and manifest |
| Staging deployment and physical acceptance | NOT VERIFIED, reserved for the owner's remaining completion steps |

The 20-client isolated run processed 660 inputs. Remote convergence across 45 samples was **458 ms p95**, with a 473 ms maximum. The stress window recorded 133 accepted operations, 133 SQLite writes, 2,793 Worker messages, zero retries and zero Firestore checkpoint writes. The entire browser run recorded 245 Firestore, 44 Auth and 21 Worker HTTP requests. Those are local HTTP observations, not billed operation counts or live telemetry.

## Owner-operated Hosting release

This candidate requires **Firebase Hosting only**. The Worker code, its shared schema, rules and indexes compare equal to staging backend baseline `364753b455c4c5340a3ca84417b3dd9242eab79f`. Release from the existing clean development checkout using the approved full application SHA.

```bash
(
  set -e
  APPROVED_SHA='<full approved application SHA>'
  cd -- "$(cat "$HOME/.ssg-staging-workdir")"
  test "$(git branch --show-current)" = ssg-operate-v2-development
  test -z "$(git status --porcelain)"
  git fetch origin ssg-operate-v2-development
  git merge-base --is-ancestor "$APPROVED_SHA" FETCH_HEAD
  git merge --ff-only "$APPROVED_SHA"
  node staging/deploy-hosting.mjs "$APPROVED_SHA"
)
```

The script verifies the saved checkout, exact revision and clean tree, confirms backend files against the baseline, and validates `staging.local.json`. It restores Firebase CLI 14.27.0 under `$HOME/.ssg-staging-tools` if needed, builds once, and verifies that the exact Hosting site belongs to the explicit staging project before deploying Hosting. It checks every served immutable candidate asset against the built package's SHA-256 manifest and prints `DEPLOYMENT VERIFIED` only after all comparisons pass. The signed-in Cloud Shell account must have deployment permission in the staging project. A release that fails after upload is unverified until the served byte checks pass.

No cloud release, live database access, Drive indexing, or migration was performed during redevelopment. Production main remains protected.
