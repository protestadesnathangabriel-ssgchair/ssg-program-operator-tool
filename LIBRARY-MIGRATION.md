# SSG Operate 2.0 library migration tooling

Use this package only for the approved library copy. The application remains on the owner-tested staging revision `364753b455c4c5340a3ca84417b3dd9242eab79f`. The migration code is independent of the staging app.

The explicit source allowlist is `ssg-program-operator-tool`, and the only live destination is `ssg-operate-v2-staging`, both using the default Firestore database. The source connection supports only reads. The only top-level collections eligible are `mediaLibrary`, `songLibrary`, and `lyricsLibrary`. The tool preserves original document IDs and Firestore REST typed fields, including search terms and text, media URL aliases, durations, lyrics and line breaks, versions, nested metadata and native field types. Firestore generates new system creation and update timestamps at the destination. The tool does not follow document references or fetch media URLs. The existing deployment accepts legacy and corrected field names.

## 1. Browser-first setup and read-only inventory

Open Chrome → Google Cloud Console → Cloud Shell. Use an organization-authorized Cloud Shell identity. For inventory use only permissions to read/query the named projects, normally `datastore.entities.get` and `datastore.entities.list` scoped as narrowly as IAM allows. Verify the identity and project grants in the consoles. The program obtains the short-lived Google token through `gcloud` and keeps it out of output, manifests, and files. Keep the artifacts outside Git and restrict access. They contain library document IDs and fingerprints, which may still be private.

Get the reviewed tooling commit from the development branch into this checkout through an authorized Git transfer before running the commands. The tool uses Node 24 with no npm installation. The live commands deliberately omit `--local`. The local mode is limited to two synthetic projects on loopback.

```bash
cd ssg-program-operator-tool
git switch ssg-operate-v2-development
git log -1 --format=%H
nvm install 24
nvm use 24
umask 077
RUN_DIR=$(mktemp -d "$HOME/ssg-library-migration.XXXXXXXX")
SOURCE=ssg-program-operator-tool
DESTINATION=ssg-operate-v2-staging
TOOL=staging/library-migration/cli.mjs

gcloud auth list --filter=status:ACTIVE
node "$TOOL" inventory --role source --project "$SOURCE" \
  --page 100 --max-reads 10000 --out "$RUN_DIR/source.json"
node "$TOOL" inventory --role destination --project "$DESTINATION" \
  --page 100 --max-reads 10000 --out "$RUN_DIR/destination.json"
node "$TOOL" compare --source "$SOURCE" --destination "$DESTINATION" \
  --source-inventory "$RUN_DIR/source.json" --destination-inventory "$RUN_DIR/destination.json" \
  --out "$RUN_DIR/plan.json"
```

Source inventory itself needs explicit source read authorization. The commands use document-name ordered, cursor-paginated Firestore queries. The dry run compares local manifests and issues no cloud requests. Review `plan.json`, including every collision. Matching fingerprints are still collisions. A collision stays outside this plan even if the destination record is later deleted. Record the displayed plan digest and review the projected cost before giving separate authorization for migration. Inventory manifests are observational and can drift while live users edit records. A changed source fingerprint stops migration before copying that batch. For a reviewed restart after source changes, create fresh inventories, a new plan and a separate journal. Keep each old journal for its own rollback.

## 2. Run only after explicit migration authorization

The owner must approve the exact source, destination and plan digest after reviewing the dry run. Use an approved destination identity with entity create and read permissions. Source permissions remain read-only. An OAuth token used directly against Firestore is governed by Google Cloud IAM, so use appropriately scoped grants. This tool does not change IAM, rules, indexes, billing, or application deployments.

```bash
read -r -p 'Owner-approved plan digest: ' APPROVED_PLAN
node "$TOOL" migrate --source "$SOURCE" --destination "$DESTINATION" \
  --plan "$RUN_DIR/plan.json" --approve "$APPROVED_PLAN" --journal "$RUN_DIR/journal.json" \
  --batch 10 --delay-ms 250 --max-reads 3000 --max-writes 1000
```

Every batch uses atomic Firestore create preconditions. The tool logs the intent to a private journal before sending it. The confirmed Firestore update timestamp is recorded only after a successful response. A collision that appears after inventory is skipped or rejected by the commit precondition. No path overwrites it. The payload cap is 8 MiB with at most 25 documents per batch. Use a smaller batch if the payload cap is reached.

The migrator checks the Google access token expiry before each request and refreshes early. A Firestore HTTP 401 triggers one forced Cloud SDK refresh. A second 401 stops the command. Transient read failures can be retried twice, and every read attempt counts against the local limit. A lost connection or uncertain response during a commit stops without replaying the write. Progress reports the durable journal counts and remaining local budgets at startup, every 30 seconds, and on exit.

After an authentication stop, use the original plan, digest and journal. Keep the same staging destination and approved source. Use fresh read and write limits based on both projects' quota headroom. Do not repeat the inventories just to resume.

For a budget stop, review the dashboard and rerun the same command with the same approval and journal when budget is available. A pending record that is absent can be retried. A record that exists after an interrupted or ambiguous commit is marked `unattributed`, even when its fields match. Leave it for separate review. It is never treated as safely deletable. Keep the private artifact directory, restore its shell variables when reconnecting, and never run two writers against the same journal. A process killed mid-command can leave `journal.json.lock`. Remove that lock only after confirming the previous process has exited. Reuse the journal rather than deleting it.

## 3. Verify the copy

```bash
node "$TOOL" verify --source "$SOURCE" --destination "$DESTINATION" \
  --plan "$RUN_DIR/plan.json" --journal "$RUN_DIR/journal.json" \
  --max-reads 10000 --out "$RUN_DIR/verification.json" \
  --checkpoint "$RUN_DIR/verification.checkpoint.json"
```

Verification reads only the destination. It checks typed fingerprints, recorded update timestamps, and reviewed collisions. Exit status `2` means one or more records need review. An unattempted, changed or unattributed record cannot count as verified. Use the same checkpoint and report paths for every resume. The report is written only once all creation candidates and collisions have been examined. A checkpoint is updated atomically every 100 examined records and on controlled interruption, budget exhaustion, or exit. Use Ctrl+C for a controlled stop. A hard kill can require re-reading the tail after the last durable checkpoint. The original plan and journal are read-only inputs and must match their exact recorded bytes. The checkpoint also binds the source, destination, and canonical plan digest.

The verifier prints progress at startup, every 30 seconds, and at exit. The remaining read budget covers every attempt, including authentication and transient retries. Exit status `0` means all records matched, `1` means verification stopped or failed, and `2` means verification completed with issues. Use Linux Cloud Shell with `flock`. The persistent `.verify.lock` and checkpoint `.lock` files can be left in place because the kernel releases their advisory locks when a process exits. Do not remove them while a verifier might still be running. An existing migration lock is checked separately.

Resumed verification is **not a single point-in-time snapshot**. Keep staging libraries unchanged and all migration jobs stopped from the first verification run through the final report. In the existing staging app, use an approved officer account to sample actual media, song and lyrics searches, check a known duration, and open an authorized media link. Check that the Lyrics Prompter loads content by its original ID. Some Firebase SDKs interpret native cross-database document references as local references. The tool preserves the stored reference as-is, so review any such references separately if the library uses them. Search fields and URL strings are unaffected by that SDK behavior.

## 4. Roll back only with separate authorization

Use the same plan and journal and obtain explicit rollback approval for that digest. The rollback identity also needs destination entity delete permissions. Rollback checks the exact recorded update timestamp and typed fingerprint and deletes only journal-confirmed creations with a Firestore update-time precondition. Existing collisions, unattributed records, and any records edited or recreated after migration are preserved.

```bash
read -r -p 'Separately approved rollback plan digest: ' APPROVED_ROLLBACK
node "$TOOL" rollback --source "$SOURCE" --destination "$DESTINATION" \
  --plan "$RUN_DIR/plan.json" --approve-rollback "$APPROVED_ROLLBACK" \
  --journal "$RUN_DIR/journal.json" --batch 10 --delay-ms 250 \
  --max-reads 3000 --max-writes 1000
```

Review journal statuses after rollback. A changed timestamp, missing document, unattributed record, or pending intent gives review status `2`. If a response is lost after an actual delete, rerunning sees the record missing and leaves it alone. A Firestore precondition failure never deletes a different record from the failed batch. Keep the journal private and intact. Treat hand-edited manifests as untrusted.

## Quota estimates

For `S` source documents and `D` destination documents, inventory reads roughly `S + D` documents plus one read for each empty query or trailing empty page. Every candidate checked by migration uses at most two document reads across both projects, and successful creation uses one destination write. Verification reads one destination document per plan entry, including reviewed collisions. Rollback reads at most one document per journal-confirmed creation and spends one delete per unchanged creation. Retries and failed batches can still consume quota. At 1,000 new records, the basic budget is up to 2,000 migration reads, 1,000 writes, 1,000 verification reads plus collisions, and up to 1,000 reads and 1,000 deletes for rollback. Storage, automatic indexing, and outgoing bytes depend on the data.

Commands cap reads at 40,000 and writes/deletes at 16,000 per invocation, with smaller limits in the examples. These are local limits, and the tool does not know the projects’ current Firestore usage. Check the operator dashboards and applicable Spark limits before every run or resume. Account for existing traffic, read volume, index storage, and billing reset boundaries. If one inventory cannot fit the safe daily allowance, stop and review a partitioned inventory plan separately. Firebase managed export/import and Cloudflare changes are unnecessary. [Firestore quotas](https://firebase.google.com/docs/firestore/quotas)

## Isolated verification

With an isolated Firestore emulator on `127.0.0.1:8187` that accepts the two synthetic projects, Node 24, Firebase JS SDK and rules-unit-testing available through `NODE_PATH`:

```bash
node --test tests/library-migration.cjs
node tests/adapter.cjs
python3 tests/check-source.py
```

The suite clears only `demo-ssg-library-source` and `demo-ssg-library-dest` on loopback. It tests page-size-one inventory, library-only selection, exact typed values and IDs, indexed queries with the deployed adapter and rules, media aliases and duration, lyric retrieval, duplicate prevention, collisions, source drift, receipt loss and resume, read/write ceilings, and rollback preconditions. No live source or destination requests were made in development.
