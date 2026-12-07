#!/usr/bin/env bash
# Owner-executed production change window. Run from the exact approved checkout.
set -euo pipefail
umask 077
export WRANGLER_SEND_METRICS=false
export PATH="$HOME/.ssg-staging-tools/firebase-14.27.0/node_modules/.bin:$PATH"

PREP=$(git rev-parse HEAD)
PROJECT=ssg-program-operator-tool
ORIGIN=https://ssgoperate.web.app
BACKUP="$HOME/.ssg-private-backups/production-v1-targeted"
for tool in node firebase wrangler gcloud gh jq curl; do command -v "$tool" >/dev/null; done
test "$(firebase --version)" = 14.27.0
node --input-type=module - "$PREP" <<'JS'
import {checkRepository} from './production/transition.mjs';
checkRepository(process.argv[2]);
JS

read -r -p 'Verified Cloudflare account ID and existing Workers subdomain (space separated): ' ACCOUNT SUBDOMAIN
read -r -p 'Independently retained targeted backup manifest SHA-256: ' MANIFEST
read -r -p 'Recorded pre-deployment ssgoperate Hosting release/version ID: ' PRIOR_HOSTING_VERSION
read -r -p 'Dedicated service account and role provisioning [new/existing]: ' IAM_MODE
[[ "$ACCOUNT" =~ ^[a-f0-9]{32}$ && "$SUBDOMAIN" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ && "$MANIFEST" =~ ^[a-f0-9]{64}$ ]]
test -n "$PRIOR_HOSTING_VERSION"
[[ "$IAM_MODE" == new || "$IAM_MODE" == existing ]]
WORKER="ssg-operate-v2-production.$SUBDOMAIN.workers.dev"
RELEASE="$BACKUP/release-$PREP"
test ! -e "$RELEASE"
WORK=$(mktemp -d "$BACKUP/controlled-release.XXXXXXXX")
printf '%s\n' "$PRIOR_HOSTING_VERSION" > "$WORK/previous-hosting-version.txt"

firebase hosting:sites:list --project "$PROJECT" --json | node --input-type=module -e '
  import {readFileSync} from "node:fs";
  import {verifyHostingProject} from "./production/transition.mjs";
  verifyHostingProject(JSON.parse(readFileSync(0,"utf8")));
'
jq --arg account "$ACCOUNT" --arg subdomain "$SUBDOMAIN" '
  .production.accountId=$account | .production.subdomain=$subdomain
' production/settings.example.json > "$WORK/settings.json"

node --input-type=module - "$BACKUP" "$MANIFEST" <<'JS'
import {load, verify} from './production/backup.mjs';
import {join} from 'node:path';
const [dir, expected]=process.argv.slice(2);
const verified=verify(dir,'ssg-program-operator-tool',expected);
if(load(join(dir,'production-seal.json')).manifestSha256!==verified.digest)throw Error('Accepted backup seal mismatch');
JS

cat <<'TEXT'
The next approval authorizes the freeze, dedicated production credential setup,
Worker and rules deployment, and publication to the existing ssgoperate site.
Confirm authorized Auth domain and Google officer access, ready indexes, free plans,
no ongoing DO fault, the previously accepted residual risks, and reconciled pending
and legacy edits. Confirm old editors are stopped, the original rules and Hosting
rollback point are retained, and the initial forecast fits the actual planned workload.
Confirm the production Worker and SQLite namespace are dedicated. For an existing IAM
identity, confirm the exact reviewed role and binding. Decline any offer to enable APIs
or billing.
TEXT
read -r -p 'Type OWNER AUTHORIZES CONTROLLED PRODUCTION RELEASE: ' APPROVAL
test "$APPROVAL" = 'OWNER AUTHORIZES CONTROLLED PRODUCTION RELEASE'

node --input-type=module - "$WORK/evidence.json" "$BACKUP" "$PREP" "$MANIFEST" "$ACCOUNT" "$WORKER" <<'JS'
import {atomic,load} from './production/backup.mjs';
import {requireQuotaClearance} from './production/transition.mjs';
import {quota} from './production/release-quota.mjs';
import {join} from 'node:path';
const [path,backup,preparation,backupSha256,productionAccountId,productionWorker]=process.argv.slice(2);
const seal=load(join(backup,'production-seal.json'));
const evidence=load('production/release-evidence.example.json');
for(const name of ['targetedProtectionReconciledUnderFreeze','identityAndRoleChecksComplete',
  'legacyDraftsReconciled','pendingEditsReconciled','dedicatedNamespaceConfirmed','requiredIndexesReady',
  'stagingIndependentlyVerified','freePlansConfirmed','maintenancePlanReady','excludedDataProtectionAccepted',
  'hostingDomainAuthConfirmed','durableObjectErrorsReviewed'])evidence[name]=true;
Object.assign(evidence,{preparation,backupSha256,productionAccountId,productionWorker,
  metadataSha256:seal.metadataSha256,reviewSha256:seal.reviewSha256,quota,
  authorization:'OWNER AUTHORIZES CONTROLLED PRODUCTION RELEASE',
  durableObjectErrorDisposition:'OWNER REVIEWED HISTORICAL ERRORS AND ACCEPTS RESIDUAL UNCERTAINTY',
  egressException:{authorization:'OWNER ACCEPTS UNKNOWN FIRESTORE EGRESS FOR PRODUCTION OPERATIONS',
    reason:'NO_MATCHING_EGRESS_SERIES',stopConditionsAccepted:true}});
requireQuotaClearance(evidence);
atomic(path,evidence);
JS
printf 'Private release evidence: %s\n' "$WORK/evidence.json"

# Preserve a maintenance recovery package even if a later command fails.
mkdir "$WORK/maintenance"
cp production/maintenance.html "$WORK/maintenance/index.html"
cp production/freeze.rules "$WORK/freeze.rules"
printf '%s\n' '{"firestore":{"rules":"freeze.rules"},"hosting":{"site":"ssgoperate","public":"maintenance"}}' > "$WORK/maintenance.firebase.json"
trap 'printf "Deployment stopped. Keep editors closed and use the recovery procedure. Private workspace: %s\n" "$WORK" >&2' ERR
firebase deploy --only firestore:rules --project "$PROJECT" --config "$WORK/maintenance.firebase.json" --non-interactive
firebase deploy --only hosting --project "$PROJECT" --config "$WORK/maintenance.firebase.json" --non-interactive
for attempt in {1..12}; do
  if curl --fail --silent --show-error "$ORIGIN/?release=maintenance-$attempt" -o "$WORK/served-maintenance.html" &&
    cmp -s "$WORK/maintenance/index.html" "$WORK/served-maintenance.html"; then break; fi
  sleep 5
done
cmp "$WORK/maintenance/index.html" "$WORK/served-maintenance.html"
node --input-type=module - "$WORK/evidence.json" <<'JS'
import {atomic,load} from './production/backup.mjs';
const path=process.argv[2], evidence=load(path);
atomic(path,{...evidence,editsFrozen:true,checkedAt:new Date().toISOString()});
JS
node production/transition.mjs release-package "$PREP" "$BACKUP" "$WORK/settings.json" "$WORK/evidence.json"
FRONTEND_SHA=$(sha256sum "$RELEASE/frontend-manifest.json" | cut -d ' ' -f 1)

SA_NAME=ssg-operate-v2-checkpoint
SA="$SA_NAME@$PROJECT.iam.gserviceaccount.com"
ROLE_ID=ssgOperateV2Checkpoint
if [[ "$IAM_MODE" == new ]]; then
  gcloud iam service-accounts create "$SA_NAME" --project "$PROJECT" --display-name 'SSG Operate V2 production checkpoints'
  gcloud iam roles create "$ROLE_ID" --project "$PROJECT" --title 'SSG Operate V2 checkpoint' \
    --permissions datastore.entities.get,datastore.entities.update,datastore.entities.delete --stage GA
  gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$SA" \
    --role "projects/$PROJECT/roles/$ROLE_ID" --condition=None
fi
(
  KEYDIR=$(mktemp -d)
  trap 'rm -f "$KEYDIR/key.json" "$KEYDIR/worker-secrets.json"; rmdir "$KEYDIR"' EXIT
  gcloud iam service-accounts keys create "$KEYDIR/key.json" --project "$PROJECT" --iam-account "$SA"
  jq -er '.private_key_id' "$KEYDIR/key.json" > "$WORK/service-account-key-id.txt"
  jq -e --arg project "$PROJECT" --arg email "$SA" '
    select(.project_id==$project and .client_email==$email and (.private_key|length)>0) |
    {FIREBASE_SERVICE_EMAIL:.client_email,FIREBASE_SERVICE_PRIVATE_KEY:.private_key}
  ' "$KEYDIR/key.json" > "$KEYDIR/worker-secrets.json"
  cd -- "$RELEASE"
  wrangler deploy --config wrangler.json
  wrangler secret bulk "$KEYDIR/worker-secrets.json" --config wrangler.json
)
curl --fail --silent --show-error -H "Origin: $ORIGIN" -D "$WORK/clock.headers" \
  "https://$WORKER/clock" -o "$WORK/clock.json"
grep -iFx "access-control-allow-origin: $ORIGIN" < <(tr -d '\r' < "$WORK/clock.headers")
test "$(curl --silent --show-error -H 'Origin: https://protestadesnathangabriel-ssgchair.github.io' \
  -o /dev/null -w '%{http_code}' "https://$WORKER/clock")" = 403

firebase deploy --only firestore:rules --project "$PROJECT" --config "$RELEASE/firebase.json" --non-interactive
firebase deploy --only hosting --project "$PROJECT" --config "$RELEASE/firebase.json" --non-interactive
node production/transition.mjs verify-published "$PREP" "$RELEASE" "$FRONTEND_SHA"
printf 'Hosting SHA-256 checks passed. Keep edits closed through the authenticated officer check in the runbook.\n'
