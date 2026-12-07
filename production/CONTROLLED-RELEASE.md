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

Run the consolidated owner-operated command from the clean, pinned preparation checkout:

    bash production/deploy-controlled.sh

It binds the private release evidence to the accepted seal, records the existing Hosting rollback ID, and asks for one explicit go-ahead for the production mutations. Choose new only if the dedicated production IAM identity and role need provisioning. Choose existing only after verifying the existing narrow role and binding. The command verifies the exact production site, applies the freeze and maintenance, builds the guarded package, deploys the dedicated Worker and its secrets, checks both browser origins, applies the reviewed V2 rules, publishes Hosting, and verifies the served asset SHA-256 hashes. Stop on any failure. Keep the printed private working directory for recovery. A failed deployment may have created a service-account key. Use the private key ID receipt to review whether that key should be revoked under owner authorization.

The command writes the fixed observations and the initial four-hour one-editor/five-display capacity forecast to separate fields in private evidence. This is a planning reference for initial load. It does not restrict how long regular operations can run or establish a fixed participant limit. Recalculate headroom before materially expanding the forecast. The recorded 20 reads are a prior displayed window, and the Firestore write/delete usage percentages remain unknown. A conservative 1% planning reserve stands in for each dashboard reading rounded to 0%. Production CPU remains unknown and the existing staging P99 of 3.19 ms serves only as a 31.9% planning proxy on the 10 ms Worker limit. Neither proxy is persisted as measured production usage. Firestore storage projection reserves up to 9 MiB of document and index growth per targeted Guide across 18 programs. The Auth forecast uses a conservative Tier 1 DAU reference. If your applicable limits or workload differ, stop and revise the evidence before approving. Monthly egress stays null under the explicit owner acceptance.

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
