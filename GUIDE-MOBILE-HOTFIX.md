# SSG Operate 2.0 Program Guide mobile hotfix

The owner physically accepted Program Sequence typing, automatic capitalization, synchronization, Guide persistence, TRT and both libraries on Hosting revision `5541a4573aad143d52093965ef593c77230711db`. The remaining reported issue was mobile keyboard lag in Program Guide. This candidate changes only the Guide editor's input and reconciliation path. The owner’s physical Guide retest remains pending.

## Implementation

Guide input publishes the edited program, section or item field and its applicable manual flag through the existing localized mutation queue. Native text fields keep their value, selection, casing and edit history during typing and composition. Section HEX input retains validation at its editing boundary. Guide picker queries and selected media are separate so typing a search cannot rename the saved selection.

Preview and schedule work run outside ordinary keystroke handling. Timing changes update successor fields through the same queue. Automatic media timing and completed timing edits still recalculate at their existing boundaries. A collapsed phone preview is rendered when opened. Accepted peer text can update other fields in place. A focused field retains its native value until focus leaves, and the authoritative value is used for Save if a peer changed that field. Layout and media redraws can wait for an editing boundary. The existing expected versions, conflict copies, bounded batches, IndexedDB durability and Save checkpoints remain in use.

No Program Sequence input code, Worker logic, Firestore rules, indexes or staging deployment safeguards changed. The patch adds no per-keystroke Firestore operations and preserves the 20% reserve.

## Verification

The same 72-item synthetic Guide ran on the archived Hosting baseline and the candidate. It contained 12 standalone items and six sections with 10 nested items each. Both Chromium mobile runs injected 214 characters, including repeated letters, with independent editor updates. Input-to-frame is a browser animation-frame estimate.

| Profile | Handler p95 | Input-to-frame p95 | Long tasks | Focused node kept |
| --- | ---: | ---: | ---: | --- |
| Normal | 23.1 → 1.3 ms | 127.8 → 17.3 ms | 44 → 1 | No → Yes |
| 4× CPU slowdown | 102.1 → 4.9 ms | 737.8 → 33.2 ms | 259 → 2 | No → Yes |

Final text matched exactly in both profiles. Guide remote convergence measured **309 ms p95** over 12 isolated editor-to-display samples. The candidate exercised program and section metadata, dates, timing and manual flags, cue numbering, links, color, library queries, notes and participants. It also exercised native undo, repeated letters, selection and cursor movement, Backspace, Enter, clipboard paste, composition, Save and reload.

| Regression | Result |
| --- | --- |
| Authenticated browser and both editors | PASS, 12 scenarios covering edits, composition, same-account and separate accounts, conflicting edits, offline durability, reconnect, Save and reload, Guide media/structure, Onsite Tech View, TRT and both lyrics prompters |
| UI and native DOCX | PASS, 12 scenarios |
| Workerd, Rules and adapter | PASS, 7 Workerd groups, 5 allowed and 11 denied Rules cases, adapter smoke |
| Unit, authentication, staging and deployment guards | PASS, 24 tests |
| Hosting package | PASS, exact revision and all 28 local asset SHA-256 hashes |
| Staging deployment and physical Android | NOT VERIFIED for this candidate |

The isolated 20-client stress run processed 660 inputs and measured 366 ms remote convergence p95 over 45 samples. It recorded 133 accepted Worker mutations and zero Firestore checkpoints during the stress window. These figures are local measurements.

The owner can use the existing guarded Hosting-only deployment procedure after authorizing release of the exact candidate SHA. No live deployment or database action ran. After deployment, physical acceptance is limited to Program Guide mobile typing and a brief confirmation that Program Sequence typing remains responsive.
