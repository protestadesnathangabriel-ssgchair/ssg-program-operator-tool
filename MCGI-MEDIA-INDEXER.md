# MCGI Media Library restoration candidate

The owner-supplied Firestore inventory has zero production `mediaLibrary` documents and three staging fixtures. The separate source song and lyrics inventories contain 16,318 and 779 documents. Those records and their private dry-run plan were not read or changed. The owner found nine root subfolders and MP4 files in the original Drive, based on a previously authorized inspection. The recursive count remains unknown. Copying the Firestore libraries cannot restore a catalog that is absent from Firestore. This tool builds the missing catalog from Drive metadata. The deployed picker, search, TRT, lyrics, and synchronization code are unchanged.

For native browser authorization without a Desktop OAuth client or remote bootstrap, use the [Google Apps Script workflow](MCGI-APPS-SCRIPT.md). The direct Node.js scan below is optional when the operator already has working approved Drive metadata credentials.

## Exact Cloud Shell workflow

Start from the reviewed development commit in Chrome → Google Cloud Console → Cloud Shell. Use an approved Google account and a Desktop OAuth client ID file stored outside the checkout. The owner's selected free Google Cloud project must have Drive API enabled and permit the account through the consent configuration. Use the authorized account that can list the designated MCGI root. Avoid registering a public frontend credential. No downloaded secrets or metadata belong in Git.

```bash
cd ssg-program-operator-tool
git switch ssg-operate-v2-development
git pull --ff-only origin ssg-operate-v2-development
git log -1 --format=%H
nvm install 24
nvm use 24
umask 077
RUN=$(mktemp -d "$HOME/ssg-drive-media.XXXXXXXX")
TOOL=staging/drive-media/cli.mjs
DEST=ssg-operate-v2-staging

read -r -p 'Private path to approved Desktop OAuth client JSON: ' OAUTH_CLIENT
unset GOOGLE_APPLICATION_CREDENTIALS
gcloud auth application-default login --no-launch-browser \
  --client-id-file="$OAUTH_CLIENT" \
  --scopes=https://www.googleapis.com/auth/drive.metadata.readonly
```

Confirm the consent screen requests metadata-only Drive access and the intended account. The Drive scan uses ADC, while staging Firestore uses the separately active authorized `gcloud` operator via `gcloud auth print-access-token`. If the organization blocks the OAuth client or metadata scope, stop and use an approved read-only identity. The source root is fixed to `1-dy-CEXV13n2ELELv6EccoA9OzfmQykG`.

Only after separate authorization for a live metadata scan, use the following read-only command. It writes a private checkpoint under persistent Cloud Shell home storage. Run from the same repository directory after reconnecting and restore `RUN` and `TOOL` to the original values.

```bash
node "$TOOL" scan --index "$RUN/index.json" --max-requests 500 --max-records 10000
node "$TOOL" summary --index "$RUN/index.json"
```

Requests and unique discovered entries count cumulatively for this scan. If a ceiling stops it, review the counts and run again with the same index and a separately reviewed ceiling. A killed process may leave `index.json.lock`. Remove the lock only after confirming the previous process has exited. Completed folder pages are checkpointed atomically. An expired Drive page token restarts only that folder's pagination, with existing IDs deduplicated. The scan lists descendants, allows pagination within the fixed root, skips shortcuts without following targets, and counts inaccessible folders, unsupported or linkless items, and entries whose parent could not be confirmed. A successful summary can still have gaps. Incomplete API search results halt the run. No file contents, streams, lyrics, or permissions are fetched or modified.

The index includes media aliases and normalized search terms, Drive ID, hierarchy, category, original link, timestamps, size when present, and video duration when present. Durations in milliseconds convert to fractional seconds. Missing durations stay absent. Existing TRT uses trusted metadata, its validated cache, or accessible browser metadata, then keeps manual entry available for restricted Drive links. Both editors retain manual overrides and cascade accepted durations into subsequent times.

## Plan and approval

In Firebase/Google Cloud dashboards check today's staging read and write usage and the current stored-data and index allowance. Set each shell input to the latest actual usage. Storage is in bytes. Inspect a private plan and the source coverage summary. Make sure staging officers are permitted to see the proposed names, paths, and links, even where the Drive file itself still requires permission. Keep other media-library writers paused during apply to reduce alias collisions. The destination Firestore account needs read permissions for planning. Staging remains on Spark.

```bash
read -r -p 'Staging reads used today: ' USED_READS
read -r -p 'Staging storage and index bytes used: ' USED_STORAGE
node "$TOOL" plan --index "$RUN/index.json" --destination "$DEST" \
  --out "$RUN/plan.json" --max-reads 2000 --used-reads "$USED_READS" --used-storage "$USED_STORAGE"
```

The dry run reads only staging `mediaLibrary`. It detects an existing document at the Drive ID or an existing legacy document with that Drive ID in its metadata or link. It excludes all such collisions, leaves existing metadata intact, and prints an approval digest and storage estimate. A file missing from the index does not select any destination record for deletion. Existing song and lyrics artifacts use the original tooling and stay separate.

After reviewing the exact plan and receiving separate owner approval to write staging metadata, use the approved stage-only identity. The stored index and plan must match the approved digest. Use fresh usage figures before each command or resume.

```bash
read -r -p 'Owner-approved media plan digest: ' APPROVED
read -r -p 'Staging reads used today: ' USED_READS
read -r -p 'Staging writes used today: ' USED_WRITES
read -r -p 'Staging storage and index bytes used: ' USED_STORAGE
node "$TOOL" apply --index "$RUN/index.json" --destination "$DEST" \
  --plan "$RUN/plan.json" --journal "$RUN/journal.json" --approve "$APPROVED" \
  --max-reads 2000 --max-writes 1000 --used-reads "$USED_READS" \
  --used-writes "$USED_WRITES" --used-storage "$USED_STORAGE"
```

Creation is atomic and uses `exists:false` for each record. A collision found after planning is skipped or rejected. Resume a partial application with the same plan, index, and journal. If an interrupted create has no receipt and the destination ID exists, it is marked unattributed and kept outside rollback. Stop and review journal status before retrying. Any future approved updates to existing metadata need a separate update-time-precondition operation. This CLI provides no update path.

```bash
read -r -p 'Staging reads used today: ' USED_READS
node "$TOOL" verify --destination "$DEST" --plan "$RUN/plan.json" \
  --journal "$RUN/journal.json" --out "$RUN/verification.json" \
  --max-reads 2000 --used-reads "$USED_READS"
```

Verification compares stored fingerprints and timestamps, including collision checks. Use a fresh verification output path for repeats. On staging, sign in as an officer and search for an approved media title in both editors. Confirm the URL retains Drive's permissions and the expected TRT applies or can be entered manually. Check an unapproved viewer still cannot access the library.

Rollback requires separately reviewed approval and authorized staging delete access. It only deletes journal-confirmed creations whose fingerprints and update timestamps still match, using an update-time precondition. Unknown, changed, or existing records are retained.

```bash
read -r -p 'Owner-approved rollback digest: ' ROLLBACK
read -r -p 'Staging reads used today: ' USED_READS
read -r -p 'Staging delete operations used today: ' USED_DELETES
node "$TOOL" rollback --destination "$DEST" --plan "$RUN/plan.json" \
  --journal "$RUN/journal.json" --approve-rollback "$ROLLBACK" \
  --max-reads 2000 --max-writes 1000 --used-reads "$USED_READS" --used-writes "$USED_DELETES"
```

## Refresh and capacity

Start another bounded resumable scan into a new file. Compare only completed scans. The private changes manifest reports additions, metadata edits, renamed files, changed parent IDs or folder paths, and unobserved IDs. Unobserved covers lost access, removals, and other gaps. It never means confirmed deletion and triggers no automatic writes.

```bash
node "$TOOL" scan --index "$RUN/refresh.json" --max-requests 500 --max-records 10000
node "$TOOL" changes --previous "$RUN/index.json" --index "$RUN/refresh.json" --out "$RUN/changes.json"
```

Budget roughly one Drive root lookup plus one list request per folder page of at most 500 entries. Empty folders and retries also count. Drive can return smaller pages. Requests are paced at 300 ms before backoff. A `Retry-After` interval above 60 seconds stops the command so the operator can resume after the interval. Actual Drive limits and the tree size must be confirmed by the approved operator.

For up to 1,000 new approved media documents, allow up to 1,000 destination reads during apply and 1,000 writes, plus staging inventory reads and one verification read per item or collision. Rollback can add up to 1,000 reads and 1,000 deletes. Reserve at least 20% against the assumed Spark allowances of 50,000 reads, 20,000 writes or deletes daily and 1 GiB storage. The commands deduct operator-provided usage and estimate storage using serialized fields plus conservative per-document and per-search-term index overhead. Storage is an estimate. Confirm it in the dashboards on a small tranche. No paid export/import, Blaze, or Cloudflare change is required.

## Local verification

Run `NODE_PATH=/path/to/test/node_modules node --test tests/drive-media.cjs` with the isolated Firestore emulator on `127.0.0.1:8187`. The Drive responses in these tests are synthetic. The generated records are tested through the deployed adapter revision against the emulator. Production, staging, and live Drive were not queried or modified.

### Verification results

- PASS three Drive and importer integration groups covering deep traversal, pagination, 1,200 synthetic files, deduplication, shortcuts and cycles, denied folders, checkpoints and resume, rate limits, missing and fractional duration, moves and renames, unavailable records, typed listing, alias collisions, quota stop, interrupted import, authorized indexed search, viewer denial, and safeguarded rollback.
- PASS twelve Step 3 browser scenarios, the Step 4 and staging unit suites, seven Workerd groups, five allowed and eleven denied Firestore rules cases, and four existing migration groups.
- PASS ten authenticated Chromium scenarios, including media, TRT in both editors, manual override, both lyrics prompters, IME, Save races, and a 20-client sustained workload. Local median/p95/max input-to-display latency was 172/463/478 ms. These were emulated environments.
- NOT RUN live OAuth, recursive Drive inventory, and staging plan/import/rollback. The approved operator still needs to verify root and descendant access, returned Drive duration coverage, the private plan, and actual staging quota headroom.
