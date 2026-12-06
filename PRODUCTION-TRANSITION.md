# SSG Operate 2.0 production preparation and protection

The owner accepted staging application af3327fada782ed74885ea728f9ac972a1050417, its 28 verified assets, and both physical Android keyboard tests. The preparation branch preserves the accepted application. GitHub’s Pages API reported branch main, path /, build type legacy and the existing project URL. No Pages workflow is tracked at protected V1 revision 1118284794bb8820bd8e517a4f0d12bee4c7da1f. The owner command also verifies the served V1 homepage, index and adapter before opening a backup.

## Compatibility matrix

| Area | Source comparison and production consequence |
| --- | --- |
| Firebase and Auth | The committed Web App configuration is identical and targets the original production project. V1 allows anonymous viewer initialization. V2 interactive sign-in and socket admission use Google; the Worker validates audience, issuer, revocation and account status. Preserve the original Auth project, Google provider and UIDs. Confirm the existing Pages domain and restrictions allow Google sign-in. Validate viewer and shared routes where V1 had anonymous behavior. |
| Roles and approval | Both applications store lowercase officer/admin roles by Firebase UID and the same officer access request structure. Both adapters lowercase role hints, but rules and Worker checks require canonical lowercase values. V2 rules exclude anonymous accounts from privileged roles. The private scan flags mixed-case privileged roles and a missing administrator. Confirm that the existing administrator can review requests. |
| Guides, Sequences and ownership | Both use guides/{id}, PROGRAM_FLOW and a single-list PROGRAM_SEQUENCE. Officer edit rights are project-role based and owner fields are display metadata. Preserve document IDs, layout/order, saved content and owner fields. The Worker validates path-safe IDs, unique row IDs, supported text/boolean fields, title, valid layout and order, a 400-record limit and bounded state. The offline scan uses the actual validator. A missing-type legacy Flow can seed and is visible by direct ID, but V2’s viewer list filters on explicit PROGRAM_FLOW. Review findings before cutover. |
| Permanent writes and checkpoints | V1 directly sets entire saved records or deletes them. V2 rules allow compatible creates and deny direct updates/deletes. The Worker writes the approved checkpoint generation/revision using an updateTime condition. A new Worker namespace cannot seed an existing foreign checkpoint. The scan flags typed timestamps, unsafe integers, integer-valued doubles and unsupported types in Guides because the current Worker may repack those values differently. |
| Libraries, lineups and queries | Existing collections, IDs and record aliases remain in the original project. V2 searches normalized/accented variants of the first term via searchTerms, then filters matching names, titles or other content including searchText. Libraries are excluded from the protection scan. Preserve existing search arrays and library records unchanged. Lineups remain keyed and queried by owner UID. No composite index is introduced by these queries. Verify single-field array indexing for searchTerms and ordinary single-field indexing for guides.type, lineups.owner and operatorSessions.guideId. |
| Live state | V1 publishes guideLiveDrafts to Firestore. V2 uses an authoritative SQLite Durable Object and a durable local IndexedDB queue. V2 rules disable old draft access and leave the operatorSessions presence format unchanged. Reconcile legacy drafts before the rules switch. Do not reuse or reset a staging namespace. |
| Rules and indexes | V1 publicly lists Guides and Sequences. V2 protects Sequences and restricts the viewer list to typed Flows. Capturing actual deployed rules and index overrides is mandatory. Keep the existing indexes and stage-only index config separate. Review an additive, targeted index change if an existing exemption prevents a required query. Never deploy an empty desired index list over production. |

The owner’s backup scan uses the targeted typed records and includes blocking paths in a private report. No whole-project migration is proposed. Targeted work requires review only if actual records are incompatible. A schema scan cannot establish live sign-in, provider linkage, the exact UID of a Google account, authorized domains/key restrictions, or working queries under deployed rules. The owner still needs those production checks.

## Owner-operated preparation

Use a clean checkout of the preparation branch with Node 24, authenticated GitHub CLI and an authorized Cloud Shell identity. The command explicitly authorizes read-only access to the original production project, including private Firestore role and approval records. It excludes the Auth user directory. Required access covers Firestore document/list/get operations, Firebase Rules release and ruleset read, Firestore database and index configuration read, and Firebase Auth project/provider configuration read. Do not grant credentials beyond the owner-approved roles.

Use the fixed targeted directory below. Select at most 1,000 reserved document reads total for this preparation, including retries and resumed invocations. Verify dashboard headroom before spending that allowance. Run the following block in the prepared checkout and enter the exact preparation SHA from the release report. Reusing the same private directory resumes the existing frontier.

    (
      set -e
      umask 077
      read -r -p 'Approved preparation SHA: ' PREPARATION_SHA
      read -r -p 'Total targeted document-read allowance (maximum 1000): ' READS
      read -r -p 'Firestore request budget for this run: ' CALLS
      read -r -p 'Configuration metadata request budget for this run: ' METADATA_CALLS
      mkdir -p "$HOME/.ssg-private-backups"
      chmod 700 "$HOME/.ssg-private-backups"
      node production/transition.mjs prepare "$PREPARATION_SHA" \
        "$HOME/.ssg-private-backups/production-v1-targeted" \
        AUTHORIZE-READ-ONLY-PRODUCTION-INCLUDING-PRIVATE-FIRESTORE "$READS" "$CALLS" "$METADATA_CALLS"
    )

The utility preserves affected rules, indexes, redacted Auth configuration, the V1 source archive and public-file hashes. Its Firestore scope is exactly six top-level collections: guides, guideLiveDrafts, users, officerAccessRequests, lineups and operatorSessions. It preserves document IDs, typed values and available timestamps. It performs no collection discovery, nested reads, library queries or bulk library scans. Song, lyrics and media data remain in the original project, unchanged. The manifest records targeted coverage and incomplete database recovery explicitly.

Keep this directory through all retries. Atomic durable reservations are made before each request attempt, including expired-token and transient retries. Resume consumes only the remaining cumulative allowance. The command reports cumulative reserved reads on success or failure. If 1,000 is insufficient, keep the partial checkpoint and stop. Do not restart in another directory to bypass the ceiling. Release requires a completed seal. An abandoned .lock may be removed after confirming no backup process is running.

The pages span an interval. Before release, reconcile changes affecting these six collections under the editing freeze and accept the excluded-data limitations. Keep excluded collections and nested records unchanged during transition. The targeted manifest supplies no recovery coverage for those records or an entire database.

The Auth configuration backup captures domains and Google, anonymous and email sign-in settings without credentials. It excludes Auth users, password hashes, OAuth secrets, sessions, MFA enrollments and account tokens. The Firestore role records preserve their original UID keys. Keeping the original Auth project is necessary to retain accounts and linkage. A separate Auth account export requires distinct authorization and verified permissions. Its portability, Google linkages, MFA settings and any password hashes available depend on the actual project configuration. The restore utility does not recreate Auth accounts or credentials.

A collection listing reserves up to 20 document reads per page, even for empty or short results. A six-page first pass reserves 120 reads before retries. Two pages per collection reserve 240, and every retried attempt reserves its page size again. Real volume remains unknown until the authorized run. The fixed total ceiling is 1,000 reserved reads, or 2% of the published 50,000 daily Firestore free read allowance. Reserved consumption is a conservative local measurement, distinct from provider billing. Configuration metadata calls have a separate bounded request budget.

**Restore interface.** Run production/transition.mjs with Node from the approved preparation checkout. Use verify PREPARATION_SHA PRIVATE_DIR MANIFEST_SHA for offline artifact verification with an independently retained hash. Use restore-dry-run PREPARATION_SHA PRIVATE_DIR LIVE_MAIN_SHA MANIFEST_SHA READ_BUDGET CALL_BUDGET followed by AUTHORIZE-READ-ONLY-PRODUCTION-INCLUDING-PRIVATE-FIRESTORE to check presence at the exact original production target. Emergency restore-create-only takes the same positional arguments through CALL_BUDGET followed by OWNER-AUTHORIZES-CREATE-ONLY-ORIGINAL-PRODUCTION WRITE_BUDGET. The tool verifies the backup and source and destination project, skips every existing record, and applies exists:false to every approved create. A concurrent recreation fails closed. The backup retains historic version metadata; Firestore assigns new timestamps to newly created documents. Updating an existing record is outside the tool. A separately reviewed reconciliation must read its latest state and apply a current updateTime condition. This utility must never be run live as part of Step 1.

## Capacity and stop conditions

The accepted Worker rechecks Google token, account, program and role when admitting a socket or renewing its lease. Each ordinary accepted mutation updates the canonical SQLite row and broadcasts a delta. Firestore checkpointing, deletions, presence, query/listener activity and Rules-dependent reads remain separate from that hot path. The 90-second idle timer attempts a checkpoint after editing settles. The prior envelope assumes bounded Save, lease churn, relatively few reconnects and predictable presence or scroll writes. Actual observer fan-out, dependent reads, several programs and library searches can materially increase usage. The Guide asset picker can examine up to 100 media and 200 song candidates before local filtering. Durable Objects use WebSocket hibernation, but active work and pending I/O can still accrue duration.

| Existing one-program model | Reads / writes | Operating disposition |
| --- | ---: | --- |
| Four hours, 1 editor and 5 displays | 13,072 / 2,826 | Start here after confirming dashboard headroom. Limit unnecessary observers and reconnects. |
| Four hours, 3 editors and 10 displays | 27,288 / 5,828 | Close to the 60% read threshold before background use. Require measured margin, especially presence fan-out and searches. |
| Eight hours, 3 editors and 10 displays | 54,116 / 11,636 | Beyond the expected daily read quota. Shorten or split into different quota days with a new headroom check. |

Plan against Firestore’s published eligible free allowances of 50,000 reads, 20,000 writes and 20,000 deletes per day, 1 GiB storage and 10 GiB monthly outbound transfer. Daily Firestore quotas reset around midnight Pacific time. Cloudflare Free planning uses 100,000 Worker requests per account per UTC day and 10 ms Worker CPU per HTTP request. The existing Durable Object model uses 100,000 request equivalents, 13,000 GB-s, 5 million SQLite rows read and 100,000 rows written daily and 5 GB of SQLite storage per account. Incoming WebSocket messages count at the published request-equivalent ratio. Confirm exact current entitlements, Auth product mode and project/provider rate limits. Direct official HTML access was blocked by the Cloud proxy. Cloudflare’s official documentation repository was accessible and the Firestore and Auth values still require the owner’s current console check. [Firestore quotas](https://firebase.google.com/docs/firestore/quotas) · [Authentication limits](https://firebase.google.com/docs/auth/limits) · [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Durable Object limits](https://developers.cloudflare.com/durable-objects/platform/limits/) · [Durable Object pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)

The owner’s 40,000 staging reads came from migration work. The 76 Worker invocations, displayed 2 ms CPU and zero errors do not measure tail latency, active GB-s or SQLite usage. Escalate at 60% and stop expanding the workload at a projected 80%, or earlier for quota errors, CPU tail, per-object limits or a narrower account allowance. Preserve the 20% reserve. Sum independent programs and background traffic, and combine staging and production where they share a Cloudflare account. Allow room for checkpoints and recovery before signing off.

**Dashboard checklist**

- Firestore reads, writes, deletes, storage and egress. Record reset time, unrelated traffic, concurrent programs, presence watchers, dependent reads and cached versus cold queries.
- Firebase Auth product mode, current sign-in and lookup limits, failed or throttled requests, Google configuration, redirect/origin authorization and UID linkage. Index/exemption status for the required queries.
- Cloudflare account plan, Worker and DO requests, CPU tail and exceeded limits, active GB-s, socket admissions/reconnects and hibernation, SQLite reads/writes and total/per-object storage. Add staging and other services on the account. Keep Firebase Spark and Cloudflare Free.

## Guarded production deployment procedure

The official V2 origin is now the existing Firebase Hosting site https://ssgoperate.web.app/. GitHub remains the source repository, and production main remains the protected V1 history. The controlled release runbook supersedes the former GitHub Pages publication instructions. It reuses the already accepted targeted protection seal. [Controlled production release](production/CONTROLLED-RELEASE.md)

## Rollback and data protection

**Before any V2 production state or writes**, an owner-approved V1 revert is eligible only after proving the original artifact, rules and indexes, quiescing V2 clients and reconciling their pending work. Restore the captured Pages source and V1 release bytes through a reviewed revert, verify the served frontend and original rule release, preserve indexes and reconfirm identity before reopening.

**After any V2 activity or uncertainty**, keep V1 editing closed. An isolated run of the actual V1 adapter read a V2-shaped record, then a stale V1 editor overwrote both newer content and the marker through a whole-document save. Maintain V2’s restrictions and put the public URL into the prepared static maintenance page if needed. Stop new editing, retain the dedicated production Durable Objects and all existing Firestore records. Whenever safe, let V2 editors settle receipts and Save, and privately preserve offline/conflict recovery copies. Compare the confirmed generation and revision with the permanent checkpoint before targeted manual reconciliation. Create-only recovery is for approved missing records. A repair must use the original production V2 namespace and a verified compatible frontend. Never reopen V1 or apply a full stale backup after V2 activity. production/rollback.mjs encodes this fail-closed decision.

## Verification and remaining gates

The focused preparation tests exercise the strict collection scope, cursor resume, durable retry accounting, manifest integrity, isolated create-only recovery and release evidence. The existing V1 stale-write and maintenance findings still apply.

**Preparation tooling is ready for owner execution.** Step 1 remains open until the owner runs the bounded procedure and verifies targeted protection, private compatibility results and the missing cloud evidence. No live Firestore/Auth records or provider configuration were read or modified in this work. Repository-level Pages metadata and the protected Git refs were verified. No deployment or activation ran.
