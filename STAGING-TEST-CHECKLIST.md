# Staging operator acceptance checklist

Use only the confirmed staging Hosting URL and the synthetic fixtures. Record date, staging revision, browser, device, role, observed result, and PASS, FAIL, BLOCKED, or NOT RUN. Use a Windows laptop and Android phone with different approved Google accounts. Use the tablet first as a second approved display and then in a separate Chrome profile or private session as an unapproved viewer. Designate a third approved editor and additional read-only sessions for the expanded rehearsal.

| Action | Expected result |
| --- | --- |
| Sign in with the admin, officer, and unapproved Google accounts | The officer sees the editor and libraries. The admin can review requests. The viewer sees the Dashboard and read-only Onsite Tech View. A direct Sequence link also denies access. |
| Submit a request as a fresh viewer and approve from a separate administrator session | Approval grants only officer access. Refresh shows eligible screens. The viewer cannot approve their own request. |
| Open Synthetic Sequence in the laptop editor and its Program Prompter on Android | Uppercase unsaved edits appear remotely. Type for a minute, paste multiline text, and verify paragraph spacing and eventual convergence. |
| Open Synthetic Flow on the laptop and Onsite Tech View in the unapproved session | Unsaved Guide updates appear read-only. Neither the viewer nor a signed-out session can edit or start shared TRT. |
| Edit distinct fields on different devices, then edit the same field simultaneously | Independent fields converge. The conflicting editor sees recovery controls and can restore or discard pending text deliberately. |
| Move a section and a standalone item, insert a cue, and delete a cue | Mixed layout converges across devices. Automatic numbers follow the order. Manual numbers survive moves and schedule/TRT recalculation. A stale tab cannot restore a deleted record. |
| Disconnect one editor at the device network setting and edit, then reload before reconnecting | The client preserves pending edits. If the browser cannot reopen the offline page, record that separately as FAIL and verify pending recovery on reconnect. |
| Reconnect the editor and display, then open a fresh display | Pending edits replay once. All sessions catch up to the same content. The late display receives the current snapshot. |
| Save while a second officer types or immediately switch programs while a change is queued | Firestore records match an accepted revision. The local unsaved text is preserved and the next program receives no unrelated edits. |
| Press Start Program concurrently, then refresh, reconnect, and late-join with device clocks offset | The same start persists. Check Manila 12-hour clock, calendar date, and HH:MM:SS elapsed TRT. No separate controller is required. |
| Scroll into a long script, edit an earlier cue, then enter fullscreen and rotate the phone/tablet | The current reading anchor stays in view. Footer, responsive controls, and viewport layout remain usable. |
| Walk Dashboard, Guide split editor, Sequence continuous editor, mobile drawer, Onsite Tech, Host View, Program Prompter, Lyrics Prompter, and Video Lyrics | Screens match approved functionality. Play a bundled synthetic rehearsal background and confirm layouts at mobile and desktop widths. |
| Search `synthetic` in MCGI Media Library and Song Database, apply a result, and check lyric search | The synthetic items appear with the expected library fields. Selecting media fills automatic TRT. An explicit duration override survives. |
| Export both program types to Word | An actual DOCX opens with the expected cue text, order, and numbering. |
| Delete the disposable `stage-delete` fixture through the approved operator UI | The permanent document disappears and connected displays lose access. A stale connection cannot resume the deleted program. |

Normal functional verification uses the UI. Security and runtime instrumentation are separate in [STAGING-SECURITY.md](STAGING-SECURITY.md). Do not use real scripts, student data, or production library exports.
