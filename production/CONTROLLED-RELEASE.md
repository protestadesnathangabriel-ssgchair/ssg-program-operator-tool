# SSG Operate 2.0 controlled production release

Official URL https://ssgoperate.web.app/. Use the **existing** Hosting site ssgoperate in Firebase project ssg-program-operator-tool. GitHub remains the source repository. The old Pages source main at 1118284794bb8820bd8e517a4f0d12bee4c7da1f is preserved as V1 history. The application is af3327fada782ed74885ea728f9ac972a1050417. Use the exact updated preparation branch tip from the handoff and keep the accepted bb979c28d033320e0579784d9b5629bfc58e4231 backup seal. No new backup, migration or acceptance run is part of this release.

## Read-only clearance

From the clean updated preparation checkout in Cloud Shell, set up the pinned CLI in persistent storage and run the bounded quota check. This proves site membership using the explicit production project's Hosting Sites API. It fails before further work when the site cannot be verified.

    (
      set -e
      CLI_DIR="$HOME/.ssg-staging-tools/firebase-14.27.0"
      if [ "$("$CLI_DIR/node_modules/.bin/firebase" --version 2>/dev/null)" != 14.27.0 ]; then
        npm install --prefix "$CLI_DIR" --no-save --no-package-lock firebase-tools@14.27.0
      fi
      export PATH="$CLI_DIR/node_modules/.bin:$PATH"
      node production/quota-readiness.mjs
    )

The command queries Monitoring metric descriptors and bounded recent time-series observations for byte metrics. Confirm the resource and database scope, time window and aggregation. A latest byte gauge is not monthly egress. A truncated or empty series is not evidence of zero. For a cumulative counter use the increase over the quota period, accounting for counter resets; for a delta series add the matching intervals. If the read-only API is denied, use Metrics Explorer under the same project with the owner's existing browser access. If neither the metric API nor the dashboards expose quota-aligned current database size or chargeable monthly egress, record the missing metric and stop. Do not use an unrelated Firestore network gauge as billed egress or enable billing to obtain it.

In Cloudflare open **Workers & Pages → Durable Objects** for the exact account, then **Metrics** for SQLite namespaces. Capture UTC quota-day account usage for request equivalents, active duration in GB-s, SQLite row reads/writes and total storage. Include staging and unrelated namespaces. Use account totals when available. If only namespace charts are shown, inventory every relevant namespace, align their windows and sum complete nonoverlapping usage. A missing chart or incomplete namespace inventory blocks clearance. The supported GraphQL datasets are durableObjectsInvocationsAdaptiveGroups, durableObjectsPeriodicGroups, and durableObjectsStorageGroups. Use existing account analytics access only. Check whether hibernating WebSocket message counts are included before converting them to equivalents, and avoid counting them again. Confirm the account is on Free and Firebase is on Spark. [Cloudflare Durable Objects metrics](https://developers.cloudflare.com/durable-objects/observability/metrics-and-analytics/) · [Cloud Monitoring time series](https://cloud.google.com/monitoring/api/ref_v3/rest/v3/projects.timeSeries/list)

| Available observation | Scope and use |
| --- | --- |
| 20 Firestore reads and displayed 0% read/write/delete quota | Owner's displayed 24-hour window. Use precise quota counters where available; a rounded 0% is not a literal zero. |
| 1 peak daily active Auth user | Owner-reported, against the existing Auth product mode and its applicable limits. |
| 64 Worker invocations and 0 errors | Owner's displayed account window. These do not measure Durable Objects requests. |
| 2.43 ms median and 3.19 ms P99 CPU | Staging Worker observations. Against 10 ms, they are 24.3% and 31.9% respectively. Use the P99 only as a planning proxy and confirm production on release. |
| Firestore storage/egress and Durable Objects/SQLite | No authorized account observation was available during preparation. Obtain the actual measurements above before proceeding. |

Enter observed utilization and projected total separately in the release evidence. Starting event projection for one editor and five displays over four hours is 13,072 Firestore reads and 2,826 writes before other activity. This adds about 26.1 and 14.1 percentage points to the daily 50,000/20,000 limits. Apply the current usage plus planned load for every resource. Escalate at 60% and require projected total below 80%. Keep storage and monthly egress separate from daily operation counts. No telemetry value is asserted for the new Worker or namespace.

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
