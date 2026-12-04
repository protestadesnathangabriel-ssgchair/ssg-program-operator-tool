# MCGI media indexing with Google Apps Script

This browser-first alternative uses standalone Google Apps Script and the Advanced Drive v3 service. It avoids the reported Desktop OAuth and remote-bootstrap blockers. The Node.js scanner remains available to approved operators who already have working metadata-only authorization. Both paths use the existing staging-only plan, approval, verification and rollback tools.

The configured source is Drive folder `1-dy-CEXV13n2ELELv6EccoA9OzfmQykG`. The scanner reads only metadata there. It never deploys a web app, opens production Firestore, transfers actual MCGI files, or writes to staging Firestore. The original song and lyrics plan remains separate.

## 1. Set up in Chrome

1. Go to [script.google.com](https://script.google.com/), sign in with the authorized Drive account, and create a new standalone project. Keep the project private and use a single authorized operator because script properties and continuation state belong to the project.
2. In **Services**, click **+**, select **Drive API**, and add version **v3** with identifier `Drive`. When the Apps Script project uses an operator-managed Google Cloud project, also enable Drive API in that project. Use the free service and keep any existing organization OAuth restrictions in place.
3. Replace the contents of `Code.gs` with the complete repository file `staging/drive-apps-script/Code.gs`. In **Project Settings**, enable **Show “appsscript.json” manifest file in editor**. Replace the manifest with `staging/drive-apps-script/appsscript.json`. Save both files. No deploy step is needed.
4. After the owner authorizes the source metadata read, select **startScan** and click **Run**. Complete Google's native consent flow with the authorized account. This function creates only a private output folder and its initial checkpoint. Select **resumeScan** and click **Run** to confirm access to the fixed source root and start the first bounded slice. A failure to read or list the root stops the scan. Accessible nested folders are checked individually. No Windows terminal, desktop OAuth JSON, local Google Cloud CLI, or remote bootstrap is needed.

| OAuth scope suffix | Purpose |
| --- | --- |
| `drive.metadata.readonly` | Read Drive metadata visible to the authorized account, scoped by the code to the fixed root and discovered descendants. |
| `drive.file` | Store and read the scanner's own app-created private checkpoint and export files. The code checks the output folder and checkpoint markers before fetching checkpoint content. |
| `script.external_request` | Read the tagged app-created checkpoint JSON through Drive v3. The only URL Fetch target is the Google Drive checkpoint endpoint, with redirects disabled. |
| `script.scriptapp` | Manage only this project's `continueScan` time trigger. |

Google authorization may describe broader metadata visibility than the source folder because Drive scopes are OAuth scopes rather than folder permissions. The folder allowlist and traversal checks constrain the source calls. If Workspace policy or Google consent blocks access, stop and obtain administrator approval through your normal process.

## 2. Run, pause, resume and export

- Select **progress** and run it to view counts in the execution log. It does not log library titles, links, or OAuth tokens. A yielded status means the next slice can continue from the saved cursor. Run **resumeScan** as often as needed.
- To opt in to one-shot continuation, run **enableContinuation**, then **resumeScan**. The scanner schedules another slice about a minute later only while active. It removes its continuation triggers on completion, pause, cancellation, or terminal error. Drive/Apps Script trigger scheduling and quotas still apply.
- **pauseScan** asks an active slice to stop after its in-flight request and checkpoint progress. **resumeScan** continues the same scan. **cancelScan** permanently stops that scan and preserves its private artifacts. **startScan** can create a new private scan after completion or cancellation. It leaves prior scans intact.
- On a storage interruption, the next run uses the last committed checkpoint. A slice checkpoints after up to eight completed pages and at a normal yield. A crash can replay the uncommitted tail, with stable ID deduplication. Shards created before an interrupted checkpoint commit may remain in the private folder and the manifest ignores them.
- Run **exportIndex** only after `complete:true`. Check the inaccessible-folder and unverifiable-entry counts before relying on coverage. Completion means traversal of the reachable queue finished. It does not imply that Google returned every source item or that all files were readable. Shortcuts are skipped. No records are marked deleted when access is lost.
- The export log prints the app-created folder ID and exact manifest filename. In Drive, open `https://drive.google.com/drive/folders/FOLDER_ID` with the same account. Confirm the folder stays private. Download **that output folder only** as a ZIP. It contains metadata JSON, not the original media. Transfer the ZIP once through Chrome into Google Cloud Shell's private working directory.

## 3. Convert and create the existing staging dry run

Open Google Cloud Shell in Chrome from the staging project. Keep the approved Firestore operator identity separate from Apps Script authorization. There is no Drive OAuth setup in Cloud Shell for this route. Set the archive path to the uploaded file. Google Drive can wrap the manifest and shards in a folder in the ZIP.

```bash
cd ssg-program-operator-tool
git switch ssg-operate-v2-development
git pull --ff-only origin ssg-operate-v2-development
git log -1 --format=%H
nvm use 24
umask 077
RUN=$(mktemp -d "$HOME/ssg-apps-media.XXXXXXXX")
mkdir "$RUN/export"
read -r -p 'Path to the private metadata ZIP uploaded to Cloud Shell: ' ARCHIVE
unzip "$ARCHIVE" -d "$RUN/export"
find "$RUN/export" -type f -name 'manifest-*.json'
read -r -p 'Exact path to the manifest named in the export log: ' MANIFEST
node staging/drive-apps-script/convert.mjs convert "$MANIFEST" "$RUN/index.json"

read -r -p 'Staging reads used today: ' USED_READS
read -r -p 'Staging storage and index bytes used: ' USED_STORAGE
node staging/drive-media/cli.mjs plan --index "$RUN/index.json" \
  --destination ssg-operate-v2-staging --out "$RUN/plan.json" \
  --max-reads 2000 --used-reads "$USED_READS" --used-storage "$USED_STORAGE"
```

Use only the ZIP from the private app-created folder. The converter verifies the root, version, completion, checkpoint checksum, shard order and SHA-256 checksums, unique IDs, folder relationships, derived metadata and coverage totals. It requires a private directory outside the repository and creates the output exclusively. SHA-256 checks detect transfer corruption and do not authenticate a hand-edited manifest. Use the original export. The local output is compatible with the existing Node.js planner.

Review the staging-only dry run and source coverage. A separate owner approval for the exact plan digest is required before the existing `apply` command. Existing collision protection, create-only preconditions, quota limits, staging journals, verification, and separately approved rollback remain in force. See [existing staging import and rollback commands](MCGI-MEDIA-INDEXER.md). Apps Script never invokes them.

## 4. Refresh

Run `startScan` after a completed scan to create a separate private folder. Resume and export it in the same way. From two converted indexes, use the existing reconciling command.

```bash
node staging/drive-media/cli.mjs changes --previous "$RUN/index.json" \
  --index "$REFRESH_INDEX" --out "$RUN/changes.json"
```

`REFRESH_INDEX` is the converted output of the completed refresh. The converter also accepts `changes PREVIOUS_MANIFEST CURRENT_MANIFEST REPORT`. The private change report flags additions, rename and folder changes, other metadata edits, and unobserved IDs. None are automatic deletions or updates. Existing reviewed staging metadata is retained.

## Quotas and storage

A slice targets 225 seconds including checkpoint setup and stops starting ordinary metadata requests with less than 15 seconds in its own work window. This leaves a margin under the published six-minute execution limit. Apps Script can still interrupt a slow service operation. A slice has up to 40 source requests and 3,000 unique entries, at most 200 per page, with 300 ms pacing and exponential delay after transient errors. The Advanced service does not expose raw response headers to this implementation. Budgets include retries within a slice. Whole scans cap at 20,000 source attempts and 50,000 unique discovered entries. Confirm the source size and revisit the plan if a hard ceiling is reached.

Script Properties hold only output IDs and control flags. Each immutable record shard has at most 80 records and an 8 MiB cap. The operational checkpoint has a 32 MiB cap. Source work approximates one root lookup plus one request per folder page. Each execution also checks the output folder and checkpoint metadata, retrieves the private checkpoint once via URL Fetch, and writes checkpoint and shard files as needed. Export reads the checkpoint once and writes a manifest. Keep continuation opt-in and monitor daily trigger runtime, Advanced Drive API usage, URL Fetch, and private Drive storage. The published trigger runtime allowance varies by account type. Do not treat the scanner's per-slice limits as daily quota guarantees. [Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas) · [Advanced Drive service](https://developers.google.com/apps-script/advanced/drive)

## Verification

Five mocked Apps Script and converter tests passed. They cover scopes, nested pagination, access denial, transient retry, write interruption, deadline resume, overlapping execution protection, pause/cancel, 2,400 synthetic entries, duration compatibility, shard checks, incomplete exports, real planner compatibility, and refresh. The existing 26 unit, staging, importer and verifier tests passed. So did 12 Step 3 browser scenarios, 10 authenticated Step 4 browser scenarios, seven Workerd groups, the adapter smoke test, and sixteen local Firestore rules decisions. Existing browser tests covered media search, both editors' TRT and manual overrides, both lyrics prompters, and 20-client convergence.

Actual Apps Script execution, native consent, descendant access, and live export remain to be verified by an authorized operator. No cloud Apps Script project was created or run during development. No actual library metadata or credentials are included.
