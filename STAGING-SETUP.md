# SSG Operate 2.0 staging setup

**STEP 5 IN PROGRESS.** The preparation starts from hybrid commit `1dbd2967c61775baefd315e9413f9768fa3990f4`. The audited production main remains `1118284794bb8820bd8e517a4f0d12bee4c7da1f`. Use the latest reviewed staging preparation commit on `ssg-operate-v2-development`. All commands below run from that repository in Google Cloud Shell in Chrome. The physical devices only need Chrome. No cloud resources were created by this preparation.

For an existing staging deployment at the previous preparation revision, use the [correction update instructions](STAGING-CORRECTION.md).

## 1. Create and confirm isolated resources

- In Firebase Console create a separate **Spark** project, preferably `ssg-operate-v2-staging`. Enable the default Firestore database in Native mode. Leave Analytics optional. In Hosting confirm that the actual site is `ssg-operate-v2-staging` or a staging-suffixed variant. The browser will use its canonical `https://SITE.web.app` address. Use no custom or production domains.
- In Firebase Project settings → General → Your apps, add a Web App and record its public `apiKey`, `appId`, `projectId` and `authDomain`. Use `PROJECT.firebaseapp.com` as the auth domain. In Authentication → Sign-in method enable Google and select the staging support email. In Authentication → Settings → Authorized domains verify `SITE.web.app` and `PROJECT.firebaseapp.com`. Remove unrelated custom domains from staging if present. Use authorized Google test accounts and avoid importing user data.
- In Cloudflare Dashboard → Workers & Pages confirm the **Free** plan, the account ID and its `workers.dev` subdomain. Create a uniquely named staging Worker shell only if the name is unused. Use `ssg-operate-v2-staging` or the confirmed staging-suffixed variant. The shell lets the dashboard register secrets before the real code deploys. Keep its public route disabled until preflight. It does not constitute an application deployment. The application deployment uses the actual repo Worker and creates its own SQLite namespace from migration `v1`.
- If an identifier is taken, use `ssg-operate-v2-staging-<suffix>`, where the suffix contains 2–7 lowercase letters or digits. Record the exact project, site, Worker, account and subdomain. Confirm both free plans and review account usage before any deployment. Keep the production project, application hosting and any production Worker outside these steps.

## 2. Configure the staging checkpoint identity

In Google Cloud Console switch to the exact staging project. Under IAM & Admin → Roles create a staging custom role containing `datastore.entities.get`, `datastore.entities.update` and `datastore.entities.delete`. Create a dedicated service account such as `ssg-stage-checkpoints`. Grant only that role, scoped to the staging database where IAM conditions are available. The source can update and delete existing guides. It does not need create, list, Firebase Admin, Owner, or Editor to act as the Worker checkpoint writer.

If organization policy permits a key, create a staged key in a controlled administrative session. In Cloudflare → staging Worker → Settings → Variables and Secrets set the following as **secrets**.

| Name | Purpose and type | Source and destination |
| --- | --- | --- |
| `FIREBASE_SERVICE_EMAIL` | Staging service account email string | Service account Details to Cloudflare encrypted secret. Must end in `@PROJECT.iam.gserviceaccount.com`. |
| `FIREBASE_SERVICE_PRIVATE_KEY` | Multiline PKCS#8 PEM string | The key's `private_key` field to Cloudflare encrypted secret, with actual line breaks and PEM markers. Keep the JSON and key out of the repo, terminal history, and chat. |

When policy blocks keys, stop credential provisioning there. An approved workload identity federation with short-lived Google credentials is the alternative, but it requires a supported external identity and an explicit Worker integration. The current code exchanges a private-key assertion for a short-lived access token. It cannot use federation without a change. See [STAGING-SECURITY.md](STAGING-SECURITY.md).

## 3. Prepare the package in Chrome

Use Google Cloud Shell. Open the staging project in the console and start Cloud Shell. Use GitHub access that can see the reviewed development commit. If the commit exists only in a Codex workspace, make it available in the authorized development branch or use that same workspace before running the commands below. Do not substitute the remote production branch.

```bash
git clone --branch ssg-operate-v2-development https://github.com/protestadesnathangabriel-ssgchair/ssg-program-operator-tool.git
cd ssg-program-operator-tool
git status --short
git log -1 --format=%H
nvm install 24
nvm use 24
npm install --prefix /tmp/ssg-stage-tools firebase-tools@14.27.0 wrangler@4.54.0
export SSG_STAGING_BIN_DIR=/tmp/ssg-stage-tools/node_modules/.bin
cp staging/config.example.json staging.local.json
nano staging.local.json
read -r -p 'Reviewed full development commit: ' REV
node staging/prepare.mjs build staging.local.json "$REV"
```

Copy the public Web App settings into the example file and replace the Cloudflare account ID and subdomain. Keep the exact schema. The staging origin and Worker URL are derived from the confirmed names. The public Firebase API key and app ID go in this ignored file and are published in the generated frontend. Nothing secret belongs in it.

The generator copies an allowlist of static files from the pinned Git revision, removes the production and emulator branches from the generated browser code, and outputs a checksum manifest and isolated configurations. The generated Worker variables are public configuration.

| Name | Value and source |
| --- | --- |
| `ENVIRONMENT` | String `staging` from the generator. |
| `FIREBASE_PROJECT` | The confirmed Firebase staging project ID. |
| `FIREBASE_WEB_API_KEY` | The public Firebase staging Web App API key. |
| `FRONTEND_ORIGIN` | Exactly `https://SITE.web.app`, derived from Hosting. |
| `SSG_LIVE_URL` | Browser global set from the staging Worker and subdomain. |
| `PROGRAMS` | Generated Worker binding to `LiveProgram`, with its own SQLite namespace. |

## 4. Authenticate and preflight

Use the Firebase CLI browser login or an already authorized Cloud Shell identity. For Cloudflare use a temporary staging-account-scoped deployment token with Workers script edit and account read as required by Wrangler. Enter that token only in the hidden terminal prompt. Use credentials authorized only for this staging operation.

```bash
"$SSG_STAGING_BIN_DIR/firebase" login --no-localhost
read -rs -p 'Cloudflare staging deployment token: ' CLOUDFLARE_API_TOKEN
export CLOUDFLARE_API_TOKEN
printf '\n'
node staging/prepare.mjs preflight staging.local.json "$REV"
```

Preflight fails closed on dirty or wrong branches and revisions, missing or unexpected staging identifiers, invalid generated assets, Firebase site or Web App mismatch, a Workers subdomain mismatch for the explicit account, or missing Cloudflare secret names. It performs a Wrangler dry run. The CLI explicitly sets the Firebase project, Cloudflare account, and `staging` environment. Verify free-plan selection in each dashboard. Do not proceed on a failed preflight.

## 5. Deploy only after preflight passes

Run each command in sequence. Each deploy re-runs preflight. Hosting deployment also requires the deployed Worker to pass live origin and invalid-token probes.

```bash
node staging/prepare.mjs deploy-worker staging.local.json "$REV"
node staging/probe.mjs staging.local.json
node staging/prepare.mjs deploy-firebase staging.local.json "$REV"
unset CLOUDFLARE_API_TOKEN
```

The wrapper runs Wrangler with `deploy --env staging --config wrangler.json`. It then uses Firebase `deploy --only firestore:rules,firestore:indexes,hosting --project PROJECT --config firebase.json`. Open only the confirmed `https://SITE.web.app` after deployment. Firebase and Cloudflare logs should contain aggregate diagnostics without authentication headers, payloads, or private data.

## 6. Bootstrap and run acceptance

1. Sign in to the staging site as the designated test administrator. In Firebase Authentication → Users, copy that staging UID. In the staging Firestore console create `users/<UID>` with one string field, `role`, set to `admin`. The first administrator is created with trusted console access. The app can grant another account `officer` through the normal request workflow.
2. Use an authorized staging provisioning identity in Cloud Shell. This is an operator procedure, separate from the Worker runtime account. Create the synthetic fixtures once. Reruns leave existing fixtures intact.
   ```bash
   read -r -p 'Confirmed staging Firebase project ID: ' STAGE_PROJECT
   node staging/fixtures.mjs staging.local.json "$STAGE_PROJECT"
   ```
3. Use different authorized Google accounts for the admin, officers, and an unapproved viewer. Run [STAGING-TEST-CHECKLIST.md](STAGING-TEST-CHECKLIST.md) on Android, a tablet, and Windows. Use [STAGING-SECURITY.md](STAGING-SECURITY.md) for authentication and runtime probes and [STAGING-CAPACITY.md](STAGING-CAPACITY.md) for rehearsal progression and stop thresholds.

For a staging rollback, pause authoring, preserve the synthetic checkpoint and canonical evidence, then restore a reviewed compatible staging Worker and the matching staging Hosting/rules together. Keep the SQLite namespace and verify generation and revision before resuming. If no prior compatible staging rollout exists, leave staging closed and retain the records for diagnosis. Production uses its own unchanged resources.


## Verification from preparation

| Check | Result |
| --- | --- |
| Build from the pinned development commit and verify the 28-file Hosting allowlist | PASS with synthetic settings |
| Compile staging Worker and SQLite migration with Wrangler dry run | PASS |
| Target validation and staging health, CORS, origin and invalid-token guards in local Workerd | PASS, 3 test cases |
| Step 3 Chromium regression | PASS, 12 scenarios |
| Step 4 Workerd and Firebase emulator rules | PASS, 6 server scenario groups and 16 rules decisions |
| Step 4 unit/verifier, adapter, and source checks | PASS, 14 unit/verifier cases plus adapter and source checks |
| Step 4 20-client browser/transport regression | PASS, 660 inputs in 61.141 seconds, 124 accepted revisions and SQLite writes, zero Firestore checkpoints during the typing run, 1 queued batch peak, 278/485/490 ms median/p95/max |
| Authenticated cloud preflight and staging deployment | BLOCKED pending confirmed isolated resource IDs and authorized access |
| Real Google authentication, physical devices, hibernation, cloud CPU and billing metrics, and extended cloud rehearsal | NOT RUN |
| Official Firebase hosted quota reconfirmation | BLOCKED by HTTP 403 from the Cloud network proxy |

The 20-client run used three independent Chromium contexts and 17 WebSocket observers. The latest verified commit is available from `git log -1 --format=%H` on the GitHub development branch.
