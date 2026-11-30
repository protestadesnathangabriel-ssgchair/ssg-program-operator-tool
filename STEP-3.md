# SSG Operate 2.0 Step 3 development report

The work is isolated on `ssg-operate-v2-development`. The local checkout and GitHub `main` matched the audited source at `1118284794bb8820bd8e517a4f0d12bee4c7da1f` before implementation. The development commit can be resolved with `git log -1 --format=%H` on the branch.

## Changes

- Grouped the workspace, live production, and resource navigation. Added the mobile drawer, compact dashboard actions, recently opened programs, and a searchable library workspace. Unapproved accounts see Dashboard and Onsite Tech View. The shared link flow and administrator review remain separate.
- Kept the Program Guide split editor and table preview. Added mixed top-level sections and items, nested items, relative insertion, drag-and-drop, keyboard-accessible move controls, editable numbering, automatic numbering, and an empty-section workflow. Deleting a populated section asks for confirmation.
- Kept the continuous TAKE editor. Case conversion applies to actual script text and preserves case-sensitive links and emails, plus caret and selection offsets. TAKE spacing, host styling, ONCAM markup, and native Word styling remain in use.
- Both editors resolve TRT from library metadata, a session-local cache, or browser media metadata where the resource permits it. Manual TRT survives media replacement. The guide updates scheduled times in program order and tracks explicit start and end edits.
- Replaced the controller page and split controller panel with fullscreen program displays. A compact cue menu retains cue timing and monitoring. The footer shows Manila time and date and uses a supplied `programStartedAt` epoch-millisecond value for program TRT. With no value, TRT displays a dash. The authoritative timestamp producer belongs to Step 4.
- Restored the Onsite Tech View monitor entry from its own workspace. Its four-column table follows the same order, color, and link data as the guide preview and DOCX.
- Kept the existing Firebase Auth and Firestore integration and restricted operator subscriptions to already signed-in users. All development validation used isolated data. No production data, settings, security rules, deployment, or main-branch commits were changed.

## Record compatibility

`sections` and `standaloneItems` continue to store the records. The optional ordered array `entryOrder` contains `section:<id>` and `item:<id>` references. An older record without `entryOrder` renders using its original section-first order. Stale references are ignored and unreferenced entries are appended in legacy order. Section-local item order stays in each section's `items` array.

Numbering and manual timing apply to individual records and survive moving a record between parents. Blank numbers are stored as empty strings. A legacy section title with an embedded Roman numeral is split into separate number and title fields when opened in the editor. Saved records and existing draft payloads carry the same ordered fields. Clients running the older source continue to read the legacy arrays and display section-first order.

## Test results

| Status | Test type | Evidence |
| --- | --- | --- |
| PASS | Static checks | All application and test JavaScript and the inline scripts parsed. Explicit local index assets exist. Production hosting config, Firestore rules and tracked media stayed byte-for-byte identical to the audited commit. |
| PASS | Adapter test with synthetic SDK | Actual Firebase adapter saved and published ordered records with blank numbers, stable IDs, colors and timing overrides. Existing template returned items. Library metadata parsed from clock text and seconds. Viewer mutations and anonymous sessions were rejected. |
| PASS | Browser startup with real SDK artifacts | Retrieved Firebase App, Auth, and Firestore SDK 10.14.1 from the configured CDN using verified TLS and loaded them into Chromium. The deployed adapter initialized and the sign-in screen appeared. The test intercepted backend traffic. |
| PASS | Integrated Chromium with mock backend | Officer, admin approval, viewer-only navigation, direct editor guards, and no guest sign-in option. |
| PASS | Integrated Chromium with mock backend | Mixed guide structure, empty section, drag and move controls, relative insert, automatic/manual/blank numbering, schedule recalculation, explicit timing overrides, deletion confirmation, save and reopen, legacy records and templates, and ordered preview and Onsite rendering. |
| PASS | Integrated Chromium with mock backend | TAKE uppercase, pasted text, clipboard, caret selection, protected mixed-case links and email, ONCAM formatting, and populated and empty TAKE rendering. |
| PASS | Integrated Chromium with mock backend and local audio | Existing library flows, trusted media and song TRT, browser metadata from a synthetic WAV, manual fallback and override, media replacement, and guide schedule updates. |
| PASS | Integrated Chromium with mock backend | Guide sharing page, text lyrics preview, lyrics search in Video Lyrics, and the Video Lyrics display popup. |
| PASS | Integrated Chromium with mock backend | Read-only Onsite view, four columns, ordering, zoom, sticky headers, fullscreen, and operator selector empty state. |
| PASS | Integrated Chromium with mock backend | Same-browser editor-to-prompter updates and draft payload, stable ordering, scroll preservation, Cue Start, and guide, sequence and host fullscreen with Manila clock, date, and TRT with and without the shared timestamp. |
| PASS | Download and ZIP/XML validation | Generated native Guide and Sequence DOCX files. Checked Guide order, custom color, editable filename, landscape, Arial, native table, and clickable file link. Checked Sequence default Letter portrait, two columns, black background, Tahoma 12, TAKE and ONCAM colors, spacing markup, uppercase and case-sensitive URL. The downloads used current editor values. |
| PASS | Responsive Chromium | Dashboard, both editors, Onsite, Guide/Sequence prompters and Host View checked for document overflow at 320×568, 360×800, 390×844, 768×1024, 1024×768, 1366×768, 1920×1080 and 2560×1440. Screenshots inspected for layout and readability. |
| BLOCKED | External media provider metadata | Restricted Drive files without trusted duration data still require manual TRT. No authorized provider metadata service is configured in the Spark build. |
| NOT RUN | Real Auth and Firestore integration | Interactive Google consent, live account approval, deployed security rules enforcement, and production databases stayed outside the isolated test run. |
| NOT RUN | Cross-device and cross-account synchronization | Local draft and display interfaces were checked. Multi-device, reconnect, sustained typing and conflict behavior require Steps 4 and 5. |
| NOT RUN | Additional rendering and device coverage | Microsoft Word pagination and print rendering, all DOCX option combinations, physical devices, and browsers other than Chromium. |

## Repeat the checks

In the repository root, start the local server in a terminal.

```sh
python3 -m http.server 8083 --bind 127.0.0.1
```

Run the checks in another terminal. The harness requires Node, Python, Chromium, curl and unzip. It routes application backend calls to local fixtures and writes screenshots and documents outside the source tree.

```sh
npm install --cache /tmp/ssg-test-npm --prefix /tmp/ssg-test-tools playwright@1.65.1
python3 tests/check-source.py
node tests/adapter.cjs
NODE_PATH=/tmp/ssg-test-tools/node_modules node tests/step3.cjs
```

The default artifact directory is `/tmp/ssg-step3-artifacts`. Use `SSG_TEST_OUTPUT` to override it and `CHROMIUM_PATH` to select an installed Chromium binary.

## Modified files

| File | Purpose |
| --- | --- |
| `index.html` | Main workspace, editors, ordering and schedule integration, pickers, displays, and access gates |
| `workspace.css` | Shared visual identity and responsive layout |
| `guide-order.js` | Common ordered guide projection and numbering |
| `firebase-adapter.js` | Backward-compatible fields, signed-in monitor subscriptions and library durations |
| `onsite-tech-view.js` | Ordered read-only table, item colors and operator monitoring entry |
| `program-flow-export.js` | Ordered native Guide DOCX with editable item colors |
| `program-sequence-export.js` | Shared sequence case conversion and case-safe DOCX text |
| `tests/check-source.py`, `tests/adapter.cjs`, `tests/mock-adapter.js`, `tests/step3.cjs` | Repeatable integrity, adapter and browser verification |
| `STEP-3.md` | Development and test report |
