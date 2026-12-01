# Staging free-tier measurement

Status is **NOT RUN** for provider metrics and rehearsals. The local architecture evidence is in the current Step 4 final reports. This plan keeps projections distinct from actual cloud usage.

| Resource | Published planning allowance | Reconfirmation |
| --- | ---: | --- |
| Workers Free requests and CPU | 100,000/day and 10 ms CPU per request | PASS official Cloudflare source |
| Durable Object request equivalents and duration | 100,000/day and 13,000 GB-s/day | PASS official Cloudflare source |
| SQLite rows and storage | 5 million reads/day, 100,000 writes/day, 5 GB total | PASS official Cloudflare source |
| Firestore Spark reads and writes | 50,000/day and 20,000/day | BLOCKED official quota page returned HTTP 403 through the Cloud network proxy |
| Firestore Spark storage and outbound | 1 GiB and 10 GiB/month on eligible database | BLOCKED same source |

Cloudflare Free usage is account-wide for the applicable service, and daily limits reset at 00:00 UTC. Firebase free quota applies to the eligible database in the project and daily quotas reset around midnight Pacific time. Confirm in the owner dashboards before a run and subtract baseline account workloads. Incoming WebSocket application messages count at 20:1 toward the DO request-equivalent billing model. Outgoing frames are separate from that request count. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Official DO pricing source](https://raw.githubusercontent.com/cloudflare/cloudflare-docs/production/src/content/partials/durable-objects/durable-objects-pricing.mdx) · [Firebase quotas](https://firebase.google.com/docs/firestore/quotas)

## Ramp safely

1. Capture dashboard counters and CPU/error rates for ten idle minutes. Verify healthy Google-authenticated admissions and one valid checkpoint. If views use only a sample or report with a delay, record the sampling window and follow up after counters settle.
2. Run one editor with one display. Type for 60 seconds, idle, explicitly Save, then reconnect three times. Capture Worker requests, DO request equivalents and elapsed duration, incoming messages, SQLite rows, and Firestore reads/writes. Check the permanent document immediately before and after ordinary typing.
3. Run one editor and five displays for 15 minutes with intermittent typing around 25%. Include a late join, brief reconnect burst, and controlled presence and checkpoint activity. Compare this interval against the idle and sustained intervals.
4. Run three editors and ten displays for a short interval only if projected headroom remains. Stage separate field edits, one simultaneous same-field edit, and reconnects on two devices. Keep a tally of display/scroll presence and authenticating sessions.
5. Rehearse an extended event first at one editor and five displays, then up to three editors and ten displays for four hours only after measured headroom supports the full interval. Avoid the Step 4 modeled eight-hour expanded configuration without measured evidence of lower Firestore read usage.

Stop adding load at 60% of any daily allowance. Stop the rehearsal if the measured rate predicts crossing 80% before it ends, on a quota response, on repeated CPU limit errors or authorization failures, or on a growing unrecovered queue. Pause typing and capture evidence, then let accepted pending edits converge when service is available. Keep the 20% reserve for existing activity. Observe Workers CPU percentiles and error analytics under small and realistically sized programs. A staging result must include the actual provider evidence or disclose gaps from sampling and delayed metrics.

| Evidence | Where to measure |
| --- | --- |
| Application operations | Officer-only staging metrics plus timed operator tally for Saves, refreshes and reconnects. Preserve instance IDs so resets do not look like zero use. |
| Cloudflare provider requests/CPU/errors | Workers and DO dashboards for the exact time window, with paid plans disabled. |
| SQLite rows and storage | Provider dashboard if exposed, compared with application SQL-cursor counts. Record any measurement delay. |
| Firestore project usage and billing quota | Firebase Usage dashboard and Google Cloud Firestore metrics. Separate ordinary script batches from presence, authorization, and checkpoint windows. |
| Bandwidth and extrapolations | Dashboard where provided. Label estimated JSON bytes and time extrapolations as estimates. |

Record starting and ending counters, idle baseline, edit duty, roles and session counts, times and timezone, measured rows, request-equivalent estimates, CPU percentiles, errors, remaining headroom, and PASS, FAIL, BLOCKED, or NOT RUN for each stage.
