# SSG Operate V2 consolidated functional testing

The tested application and test commit is `a0a4ed8b8862d0bd0b8a52019c02ae65a0c2fb64`. It continues from `756b6ed6b8027c73ebf43ad01e1abff3f2896541`. The supplied deployed staging revision is `364753b455c4c5340a3ca84417b3dd9242eab79f`. Production main is `1118284794bb8820bd8e517a4f0d12bee4c7da1f`.

The initial comparison found no frontend, Worker, or Firestore Rules changes between the deployed staging revision and the development baseline. The intervening changes were tooling, docs and tests. The corrections in this report change `firebase-adapter.js` and `index.html`, with coverage in `tests/adapter.cjs` and `tests/step4-browser.cjs`. The reporting commit adds this file only. **A staging Hosting update is required to exercise the corrections on real devices.** Worker, Wrangler, rules and indexes are byte-identical to the supplied deployed staging revision. The local staging package check passed with 28 public assets and synthetic settings.

## Findings

- Legacy indexed terms may retain accents, and lyrics records may store their label in `name`. The search now includes the literal normalized Unicode token alongside the existing index variants in a single indexed query, and lyrics filtering checks `name`. Emulator fixtures exercised these legacy names, indexed terms, URL and MIME aliases, and clock or numeric durations. The test did not sample private records. Documents still need a compatible `searchTerms` index entry.
- A manually entered link previously updated the cue without invoking TRT metadata retrieval. Both editors now call the existing browser metadata path when a manual link is committed. The browser tests clear TRT first, select a directly accessible bundled video link, wait for computed TRT, and check that an explicit override persists. Drive links still offer manual TRT.
- A combined media/song search fetched the same role document three times. The adapter test now observes one role lookup and two indexed queries, with unchanged role enforcement and query caps.

## Results

| Function | Status | Evidence |
| --- | --- | --- |
| Song and Lyrics search, legacy schema, searchable accents, lyrics by ID | PASS locally | Synthetic records using the Firebase SDK against the Firestore emulator. |
| Manual links, browser metadata, library metadata, schedule cascade, manual override | PASS locally | Guide and Sequence browser workflows plus UI regression. |
| Lyrics Prompter, Video Lyrics, lineup reload and bundled video | PASS locally | Authenticated Chromium scenarios. |
| Independent editing, conflict recovery, Save ordering, offline replay, reconnect, late join and switching | PASS locally | Independent Chromium contexts and Workerd checkpoints against the emulator. |
| Continuous typing and convergence | PASS locally | See the measured run below. |
| Shared TRT, fullscreen controls and reading anchors | PASS locally | Chromium and local Worker. |
| Officer and viewer permissions, JWT verification, role revocation, deletion | PASS locally | Firestore rules, Workerd, authentication and staging guards. |
| Previously approved layouts, browser navigation, native DOCX and prompters | PASS locally | Twelve existing UI scenarios. |
| Actual migrated library entries, physical-device acceptance, cloud quota and CPU | NOT VERIFIED | Completed migration and integrity verification are owner-reported. This run did not repeat them or query live databases. |

The automated suites passed twelve desktop/responsive scenarios, ten authenticated browser scenarios, seven Workerd scenario groups, sixteen Firestore Rules decisions, twenty-seven unit/security/verification/staging cases, and the adapter and source checks. No unresolved local failure remained. Direct Music Ministry Drive indexing remains cancelled.

## Measured local workload and quota forecast

The 20-client sustained run processed 660 inputs in 61.289 seconds and converged exactly. The editor queue peaked at one batch, with zero retry schedules during typing. Median/p95/max editor-to-display latency was 161/545/647 ms. The warm Durable Object recorded 117 incoming frames, 117 accepted revisions, 117 SQLite row writes, 2,457 outgoing frames, zero SQLite reads and zero checkpoints during typing. No ordinary script batch wrote to Firestore.

Across the entire authenticated browser suite, Playwright observed 185 Firestore emulator HTTP requests, 30 Auth emulator requests and 15 browser Worker HTTP requests. Firestore HTTP counts include SDK stream requests and exclude Worker-to-Firebase calls and direct fixture administration. Wrangler separately logged 44 Worker gateway requests to the tested program endpoints, including 32 WebSocket upgrades, four explicit checkpoint calls, four seed calls, two start calls and two diagnostic polls. That tally excludes clock requests and may overlap the browser count. These are local observations, with no conversion of Firestore HTTP calls into billed document operations.

The existing free-tier model uses the new sustained run and the prior six-minute synthetic intermittent rehearsal. It includes the 20% reserve, prior presence and authorization assumptions, bounded saves, and reconnect overhead. The assumed daily planning ceilings after reserve are 80,000 Worker requests, 80,000 Durable Object request equivalents, 10,400 GB-s, 80,000 SQLite writes, 40,000 Firestore reads and 16,000 Firestore writes. Check the current account and quotas before an event.

| Editors / displays | Hours at 25% duty | Worker HTTP | DO request equivalents | DO GB-s | SQLite writes | Firestore reads / writes | Within modeled reserve |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 1 / 5 | 4 | 1,088 | 1,150 | 1,843 | 12,115 | 13,072 / 2,826 | Yes |
| 3 / 10 | 4 | 2,650 | 3,142 | 1,843 | 36,341 | 27,288 / 5,828 | Yes |
| 3 / 10 | 8 | 5,240 | 6,254 | 3,686 | 72,679 | 54,116 / 11,636 | No, Firestore reads |

The model covers a single program per quota day. Library searches and other concurrent account traffic consume additional headroom. Actual Firebase billing, Cloudflare CPU, quota and hibernation were not measured.

## Physical acceptance checklist

Use the authorized staging site after its Hosting update. Record date, device/browser, and outcome.

1. On a laptop and separate Android/tablet session, sign in with approved Google accounts. Search known migrated song and lyrics titles, including a legacy title, and open an approved media link. Confirm an unapproved account sees only its authorized views.
2. In both editors, commit a supported direct media URL and check automatic TRT. Confirm a manual override and a restricted link that requires manual entry. Open both Lyrics Prompters with an approved title and check real playback and fullscreen.
3. Type and Save while a second officer edits another field. Disconnect and reconnect a display. Compare final text, shared TRT and reading position in fullscreen.

No staging or production deployment, live Firestore query, migration, source inventory, or full integrity verification was performed in this task.
