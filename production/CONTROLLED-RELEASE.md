# SSG Operate 2.0 controlled production release

Official URL https://ssgoperate.web.app/. Use the **existing** Hosting site ssgoperate in Firebase project ssg-program-operator-tool. GitHub remains the source repository. The old Pages source main at 1118284794bb8820bd8e517a4f0d12bee4c7da1f is preserved as V1 history. The application is af3327fada782ed74885ea728f9ac972a1050417. Use the exact updated preparation branch tip from the handoff and keep the accepted bb979c28d033320e0579784d9b5629bfc58e4231 backup seal. No new backup, migration or acceptance run is part of this release.

## Conditional quota clearance

The owner verified that the existing ssgoperate site belongs to the original project. Do not repeat quota discovery. Keep the existing release guard’s association check at deployment time.

| Observed evidence | Value |
| --- | --- |
| Firestore default-database storage | 154,694,007 bytes, 14.41% of 1 GiB. The owner reported partial pagination. |
| Firestore reads and quota counters | 20 reads in the earlier displayed 24-hour window and rounded 0% for reads, writes and deletes |
| Firebase Auth | One peak daily active user |
| Worker account | 47 invocations and zero Worker errors in the displayed 24-hour window |
| Cloudflare Durable Objects, December 6 | 149 requests, 1.01 GB-s, 145 SQLite rows read, 126 written, and 49.15 kB of storage across one listed namespace. Seven DO errors. |
| Staging CPU planning proxy | 2.43 ms median and 3.19 ms P99. Production CPU remains unobserved. |
| Firestore monthly egress | Unknown. No matching allocation/usage or rate/net_usage series. |

**Historical Durable Object review.** The owner supplied seven DO errors on December 6 across the one listed namespace. The separately reported Worker window had zero errors. These counters operate at different layers and may cover different windows. The counts establish historical errors, with no request-level cause, current recurrence, or production impact established. The production Worker uses a dedicated namespace. Do not infer that the errors were benign or resolved. The owner may accept this residual uncertainty after reviewing the available evidence and confirming there is no known ongoing fault that makes deployment unsafe. A known ongoing issue blocks release. Record both `durableObjectErrorsReviewed: true` and `durableObjectErrorDisposition: "OWNER REVIEWED HISTORICAL ERRORS AND ACCEPTS RESIDUAL UNCERTAINTY"` only after that decision. No stress test or quota rediscovery is required.

Populate each observable resource with observed and projected utilization separately for the actual planned workload. Retain 60% escalation and a strict projected ceiling below 80%. The earlier four-hour scenario is a planning reference. Production CPU remains unobserved. [Production capacity assumptions](../PRODUCTION-TRANSITION.md#capacity-and-stop-conditions)

**Unknown egress acceptance for regular operations.** Leave `quota.firestoreEgress` explicitly null. Keep the separate general deployment authorization, and put this object at `egressException` in the private evidence file:

    {
      "authorization": "OWNER ACCEPTS UNKNOWN FIRESTORE EGRESS FOR PRODUCTION OPERATIONS",
      "reason": "NO_MATCHING_EGRESS_SERIES",
      "stopConditionsAccepted": true
    }

The owner sets this only after accepting that monthly egress headroom is unverified. Regular operations are governed by the monitored free-tier limits and actual workload projections. This acceptance does not estimate or certify egress usage. If verified egress telemetry becomes available, use the measured gate for subsequent clearance.

Stop admitting clients and pause new edits at 60% observed use, 80% projected use, a quota or resource-limit warning, abnormal traffic or reconnects, fresh unexplained DO errors, or loss of visibility into the other required metrics. Settle receipts and Save where safe. Retain pending recovery, put up maintenance when needed, and preserve the production namespace. The guard validates evidence before release. The owner enforces operating limits and stop conditions.

Confirm that Authentication → Settings → Authorized domains includes **ssgoperate.web.app**, and Google sign-in is enabled in the original project. The prior accepted Auth evidence covers the old origin. If needed, add only this exact domain under separately authorized deployment, without removing existing domains or changing users, providers or UIDs. Confirm required single-field indexes from the sealed index/exemption inventory and current readiness. The approved application needs no new composite index. Preserve unrelated indexes. A specific required exemption or missing index must be resolved with a separately reviewed targeted change before the readiness gate.

## Controlled change window

Execute only after the owner authorizes this deployment and the measured quota gate is cleared. Use one Cloud Shell session. Have the owner ready with the Cloudflare account ID and Workers subdomain, an independently retained backup manifest SHA, and the current active ssgoperate Hosting release/version recorded from the Hosting dashboard. Verify the dedicated production Worker name and namespace are unused in that account. Use existing authorized Firebase and Wrangler logins and Node 24. Stop if an organization policy prevents approved least-privilege credentials. Decline any prompt to enable an API or billing.

Bring V1 edits to a confirmed Save and reconcile older draft state or pending local edits before closing editor sessions. Confirm that no relevant records changed since the accepted targeted seal, or reconcile only the known changed records with separate bounded authorization. Stay blocked if the scope of intervening edits is unknown. The freeze applies to the six targeted collections and existing production clients. The old GitHub Pages URL remains a historical source and operators must close it. The freeze rules below deny all client reads and writes against the shared Firebase database, including old Pages tabs. Coordinate IAM writers separately because Firestore Rules do not cover them.

Set the following variables from the clean release-preparation checkout. The first command in this block uses the existing site's Hosting history, so confirm and record its prior rollback version in the browser first.

    set -e
    umask 077
    PREP=$(git rev-parse HEAD)
    BACKUP="$HOME/.ssg-private-backups/production-v1-targeted"
    CLI_DIR="$HOME/.ssg-staging-tools/firebase-14.27.0"
    export PATH="$CLI_DIR/node_modules/.bin:$PATH"
    export WRANGLER_SEND_METRICS=false
    PROJECT=ssg-program-operator-tool
    ORIGIN=https://ssgoperate.web.app
    read -r -p 'Owner Cloudflare account ID: ' ACCOUNT
    read -r -p 'Existing Workers subdomain: ' SUBDOMAIN
    read -r -p 'Independently retained targeted manifest SHA-256: ' MANIFEST
    [[ "$ACCOUNT" =~ ^[a-f0-9]{32}$ && "$SUBDOMAIN" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ && "$MANIFEST" =~ ^[a-f0-9]{64}$ ]]
    WORKER="ssg-operate-v2-production.$SUBDOMAIN.workers.dev"
    node --input-type=module - "$PREP" <<'JS'
    import {checkRepository} from './production/transition.mjs';
    checkRepository(process.argv[2]);
    JS
    firebase hosting:sites:list --project "$PROJECT" --json | node --input-type=module -e '
      import {readFileSync} from "node:fs";
      import {verifyHostingProject} from "./production/transition.mjs";
      verifyHostingProject(JSON.parse(readFileSync(0,"utf8")));
    '
    node production/transition.mjs verify "$PREP" "$BACKUP" "$MANIFEST"
    WORK=$(mktemp -d "$BACKUP/controlled-release.XXXXXXXX")
    jq --arg account "$ACCOUNT" --arg subdomain "$SUBDOMAIN" \
      '.production.accountId=$account | .production.subdomain=$subdomain' \
      production/settings.example.json > "$WORK/settings.json"
    jq --arg prep "$PREP" --arg worker "$WORKER" --arg account "$ACCOUNT" --arg manifest "$MANIFEST" \
      --slurpfile seal "$BACKUP/production-seal.json" \
      '.preparation=$prep | .productionWorker=$worker | .productionAccountId=$account |
       .backupSha256=$manifest | .metadataSha256=$seal[0].metadataSha256 | .reviewSha256=$seal[0].reviewSha256' \
      production/release-evidence.example.json > "$WORK/evidence.json"
    printf '%s\n' "$WORK/evidence.json"

Fill the private evidence file with actual quota percentages and the verified attestations. Use the authorization phrase already required by the transition guard and current UTC verify time when signing off. The freeze-related entries are marked true only after completion. Keep the independent backup and review SHA evidence. An unresolved item stays false or null and prevents the release.

Before any production mutation, validate the quota evidence in the current shell. This command is local and does not repeat quota discovery:

    node --input-type=module - "$WORK/evidence.json" <<'JS'
    import {readFileSync} from 'node:fs';
    import {requireQuotaClearance} from './production/transition.mjs';
    const evidence=JSON.parse(readFileSync(process.argv[2],'utf8'));
    if(evidence.authorization!=='OWNER AUTHORIZES CONTROLLED PRODUCTION RELEASE')
      throw Error('Owner deployment authorization required');
    requireQuotaClearance(evidence);
    JS

Once existing editors are reconciled and stopped, enforce the authorized freeze and serve maintenance at the official URL. These are production mutations.

    mkdir "$WORK/maintenance"
    cp production/maintenance.html "$WORK/maintenance/index.html"
    cp production/freeze.rules "$WORK/freeze.rules"
    printf '%s\n' '{"firestore":{"rules":"freeze.rules"},"hosting":{"site":"ssgoperate","public":"maintenance"}}' > "$WORK/maintenance.firebase.json"
    firebase deploy --only firestore:rules --project "$PROJECT" --config "$WORK/maintenance.firebase.json" --non-interactive
    firebase deploy --only hosting --project "$PROJECT" --config "$WORK/maintenance.firebase.json" --non-interactive
    curl --fail --silent --show-error "$ORIGIN/?release=maintenance" -o "$WORK/served-maintenance.html"
    cmp "$WORK/maintenance/index.html" "$WORK/served-maintenance.html"

After confirming the freeze and targeted reconciliation, complete the remaining evidence fields. Build the guarded package from the accepted seal and current approved tooling. Do not regenerate the accepted seal. The package binds ssgoperate on the existing project, emits the approved 28 frontend assets and sets the Worker CORS origin to https://ssgoperate.web.app. GitHub main remains unchanged.

    node production/transition.mjs release-package "$PREP" "$BACKUP" "$WORK/settings.json" "$WORK/evidence.json"
    RELEASE="$BACKUP/release-$PREP"
    FRONTEND_SHA=$(sha256sum "$RELEASE/frontend-manifest.json" | cut -d ' ' -f 1)
    printf '%s\n' "$FRONTEND_SHA"

Use a dedicated production Google service account. If the exact account and reviewed role already exist, reuse them and verify their permissions. Otherwise the following commands are the authorized provisioning path. The role omits list and create. Firestore IAM scope is project or database level, so do not describe this as collection-only access. Use only the original project and never reuse a staging key. Key creation blocked by policy is a release blocker.

    SA_NAME=ssg-operate-v2-checkpoint
    SA="$SA_NAME@$PROJECT.iam.gserviceaccount.com"
    ROLE_ID=ssgOperateV2Checkpoint
    gcloud iam service-accounts create "$SA_NAME" --project "$PROJECT" --display-name 'SSG Operate V2 production checkpoints'
    gcloud iam roles create "$ROLE_ID" --project "$PROJECT" --title 'SSG Operate V2 checkpoint' \
      --permissions datastore.entities.get,datastore.entities.update,datastore.entities.delete --stage GA
    gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$SA" \
      --role "projects/$PROJECT/roles/$ROLE_ID" --condition=None
    (
      set -e
      umask 077
      KEYDIR=$(mktemp -d)
      trap 'rm -f "$KEYDIR/key.json" "$KEYDIR/worker-secrets.json"; rmdir "$KEYDIR"' EXIT
      gcloud iam service-accounts keys create "$KEYDIR/key.json" --project "$PROJECT" --iam-account "$SA"
      jq -e --arg project "$PROJECT" --arg email "$SA" '
        select(.project_id==$project and .client_email==$email and (.private_key|length)>0) |
        {FIREBASE_SERVICE_EMAIL:.client_email,FIREBASE_SERVICE_PRIVATE_KEY:.private_key}
      ' "$KEYDIR/key.json" > "$KEYDIR/worker-secrets.json"
      cd -- "$RELEASE"
      wrangler deploy --config wrangler.json
      wrangler secret bulk "$KEYDIR/worker-secrets.json" --config wrangler.json
    )

Keep the key ID privately for rotation/revocation as appropriate. The generated config uses a new SQLite namespace. Verify the intended browser origin and rejection of the legacy browser origin without reads. If either assertion fails, keep maintenance on and block publication.

    curl --fail --silent --show-error -H "Origin: $ORIGIN" -D "$WORK/clock.headers" \
      "https://$WORKER/clock" -o "$WORK/clock.json"
    grep -iFx "access-control-allow-origin: $ORIGIN" < <(tr -d '\r' < "$WORK/clock.headers")
    test "$(curl --silent --show-error -H 'Origin: https://protestadesnathangabriel-ssgchair.github.io' \
      -o /dev/null -w '%{http_code}' "https://$WORKER/clock")" = 403

Apply the reviewed V2 rules and publish only Hosting at the verified existing site. Keep operators out until essential checks finish. The V2 rules reject V1 direct updates and deletes to existing Guides, but a stale V1 session can still make compatible creates. Closing legacy sessions is part of the operational freeze. Once V2 rules and the live frontend are available, treat any uncertainty as possible V2 activity.

    firebase deploy --only firestore:rules --project "$PROJECT" --config "$RELEASE/firebase.json" --non-interactive
    firebase deploy --only hosting --project "$PROJECT" --config "$RELEASE/firebase.json" --non-interactive
    node production/transition.mjs verify-published "$PREP" "$RELEASE" "$FRONTEND_SHA"

The final verifier checks site association again and hashes the homepage plus all 28 served assets. Perform one essential authenticated check from ssgoperate.web.app with an existing owner-approved Google officer. Confirm the expected UID and officer role and verify one read-only Worker access against an approved existing program. Do not enter a program editor or click Start or Save during this check. In the authenticated browser console substitute only the approved program ID and exact verified Worker host. The console returns an HTTP status and authorized boolean only.

    await (async () => {
      const id = 'OWNER_APPROVED_PROGRAM_ID';
      const worker = 'OWNER_VERIFIED_WORKER_HOST';
      const user = firebase.auth().currentUser;
      if (!user || user.isAnonymous) throw Error('Google officer session required');
      const response = await fetch('https://' + worker + '/programs/' + encodeURIComponent(id) + '/access', {
        headers: {Authorization: 'Bearer ' + await user.getIdToken()}, cache: 'no-store', redirect: 'error'
      });
      return {status: response.status, authorized: response.ok && (await response.json()).authorized === true};
    })();

Stop on an unexpected UID, role, CORS response or hash. Let the owner independently authorize opening editing.

## Recovery boundary

Before any V2 activity, if every client has stopped and work is reconciled, the owner can roll the **existing ssgoperate** Hosting site back to its recorded pre-release version in Firebase Hosting release history. Restore the captured original Firestore Rules release only under explicit rollback authorization and after confirming there are no V2 writes. Preserve indexes, verify the original served site and check normal access before reopening V1. GitHub history stays protected.

After any V2 write, live state creation, or uncertainty, keep V1 writes closed. Re-publish the maintenance package to the same Hosting site using its exact configuration. Retain the dedicated Worker and namespace. Allow safe authorized V2 checkpointing first where possible and reconcile receipts and pending work before any database-wide freeze. If normal editing cannot be safely isolated, use the prepared deny-all rules and quiesce privileged writers separately. Preserve conflict/offline recovery files privately and retain the namespace generation. Repair against that same V2 state. The accepted targeted backup supplies create-only recovery for covered missing records. It cannot roll back newer records, excluded libraries, Auth accounts or the entire database.
