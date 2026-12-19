# Private synthetic staging: patient and clinician journey

**Decision: no hosted release yet.** The two portals and their Nest API passed the
synthetic journey on a local PostgreSQL/PostGIS database. No hosted runtime, private
staging URL, mail sender, or deployment of these changes is evidenced here. This
runbook is for a reviewer-only staging environment, not a public beta, a clinical
pilot, or a production migration.

## 1. Pin the candidate before changing infrastructure

- The local rehearsal was based on main
  `7e2f63e0120284a0d06a8fee9f4ef394c5ed0569` plus the reviewed onboarding and
  portal changes. That base SHA does **not** identify a hosted clinical candidate.
  The release owner records a fresh full source SHA after reviewing and applying
  the patches, separate artifact digests for both portals and the API, runtime
  versions, schema migration head, and the approved rollback artifact.
- Check the linked environment and repo workflow status separately.
  [The staging promotion workflow](../../.github/workflows/promote-staging.yml)
  validates a candidate and writes a **contract-only** manifest. A green job is
  not proof of a deployed application, migrated database, configured sender, or
  private gateway. Obtain evidence from the actual serving instances.
- Retain the human-only Git and deployment authority in
  [repository instructions](../../AGENTS.md). An environment owner supplies
  authorized account access and names reviewers; a human operator applies
  approved changes. No secrets in tickets, the candidate, output logs, or chat.

## 2. Confirm the hosts can run what was actually built

[ADR-P02-005](../adr/ADR-P02-005-iac-cloud-provider-and-deployment-path.md) records
Hostinger for the web surface, Supabase for Postgres/storage, and Supabase Edge
Functions/scheduled jobs for API/worker. It excludes a VPS and applies to the
foundation. It is not a purchase record, a deployment transcript, or permission
to silently switch providers. Make the following checks against the actual
authorized plan/project, not just vendor feature listings.

| Component | Preflight and acceptance |
| --- | --- |
| Patient and clinician web | Two **server-rendered** Next deployments, not a static export. Both need same-origin Route Handlers, server fetches, working HttpOnly Secure cookies and access to Nest. Hostinger documents Next.js full-stack/Node hosting on eligible plans; confirm the actual plan, two deployable app roots, supported build command from workspace root, runtime Node version and env injection. Prove that hPanel deploys the exact artifacts, not unreviewed auto-deploys from main. |
| API | The existing code starts a long-lived **Node/Express Nest** process via `apps/api/src/nest/main.ts`. A Supabase Edge Function's request-handler runtime and limits are not evidence this server can be deployed there unchanged. Fastest path to review with the architecture owner: approved private Node application hosting for the current Nest runtime (including Hostinger's supported Nest preset, if this account can protect its origins and reach staging dependencies). If the existing Edge placement must stay, build and validate an Edge-compatible API adapter as separate work before promotion. Update the ADR with explicit owner approval before changing placement. |
| PostgreSQL/PostGIS | A distinct Supabase staging project or separately approved, verified-isolated staging database: no production copy, roles, keys, storage bucket, or inbound lead feed. Enable/verify PostGIS and its schema search path against the repo migration set. Verify TLS with a trusted CA, credentials and ACLs, real connection/query and intended schema/write permissions. The current Nest pools use the local DB env contract and do not validate the server certificate when their SSL boolean is on; add a separately typed, fail-closed staging configuration with certificate validation and tested pooler/direct connection behavior. Use separate migration and application credentials; confirm the selected pooler behavior with transactions and migration locking. |
| Shared rate limiter and queue | Existing API limiter uses raw TCP Valkey without managed-service TLS/auth support. Add and test an authenticated, certificate-validating staging connection or an approved hosting-side equivalent. Require shared counters and expiry across instances and a meaningful degradation signal. Do not accept local in-process fallback as distributed evidence. Keep the queue worker disabled in the first narrow slice unless it is required by the reviewed acceptance goals; never silently switch on the fake communications adapter or let it drain into real destinations. Hostinger's web/cloud Node plans do not support inbound WebSockets or always-on workers. If a worker is required later, prove the ADR's scheduled-job equivalent or obtain a runtime decision. Video is out of scope. |
| Private ingress | Require individually named reviewers with MFA/SSO or a VPN/private-access policy **before** granting network access to either portal. Restrict Nest to the two server-side BFFs over a private network or an authenticated service ingress. Do not expose database or cache ports. Verify default hostnames, direct origin URLs/IPs and alternate paths cannot bypass reviewer/API policy. A robots rule, unlisted URL, front-end splash page or in-app login alone is not a private environment. Use a distinct hostname for each portal and no shared cross-domain session cookie. |

Vendor evidence: [Hostinger Node.js application hosting](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/),
[Hostinger web/cloud Node limits](https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/),
[Supabase Edge Functions](https://supabase.com/docs/guides/functions) and
[limits](https://supabase.com/docs/guides/functions/limits),
[Supabase PostGIS](https://supabase.com/docs/guides/database/extensions/postgis),
[Supabase environment separation](https://supabase.com/docs/guides/deployment/managing-environments),
and [Upstash TLS connection guidance](https://upstash.com/docs/redis/troubleshooting/econn_reset).
These establish provider options only, not account access, entitlement, or compatibility
with this candidate.

## 3. Keep the local-only guard and add a separately reviewed staging path

Do **not** set a hosted deployment to `NELYO_DEPLOYMENT_ENV=local`, point it to a
fake loopback alias, or reuse the fixture's trusted-device proof. The current
care journey is intentionally gated by local mode, a dedicated loopback
`nelyohealth_synthetic_*` database and `NELYO_LOCAL_CARE_JOURNEY_TENANT`. The
clinician sign-in screen and API use a synthetic device proof. The browser fixture
runs locally; it is not a server-side setup script to copy into the hosted release.

Before any hosted care action is reachable:

1. Build a separate, default-off staging activation policy in a reviewed
   candidate. It must require typed `staging` configuration, an exact allowlisted
   synthetic tenant, positive proof that the database is the assigned staging
   instance, a working private ingress, and the role-specific readiness checks.
   Absence or mismatch must fail closed. No local overrides in hosted config.
2. Require both reviewer-perimeter access and application identity. Clinician
   sign-in needs an approved real MFA mechanism for the **reviewer** identity,
   mapped to a dedicated synthetic clinician account with verified membership and
   assignment; explicitly test wrong role, employer/sponsor, other clinician/tenant,
   expired/revoked sessions, and failed MFA. A perimeter login does not replace
   those checks. No actual patient or clinician identity records are loaded.
3. One synthetic tenant, generated names and consultations, one named reviewer
   cohort. Create test ID-review states via an approved non-public staging
   fixture path scoped to that tenant and database, with audit evidence. Do not
   upload real ID documents, call an identity vendor, approve any real identity,
   or allow a user to approve themselves. Test both the pending and reviewed
   branches with synthetic users. Public ID review remains a separate release gate.
4. Keep email delivery controlled, even if the host uses Internet mail transport.
   Default is delivery disabled until reviewers and one authorized inbox are
   named. Use a staging-only authenticated HTTPS mail adapter and test sender
   with an exact recipient allowlist enforced at the API and adapter; reject all
   other recipients, disable tracking rewrites, and never ship URL fragments,
   tokens, passwords, addresses or note bodies to logs/analytics. The staging
   origin must be HTTPS and fixed, not inferred from an inbound Host header.
   The local JSONL adapter is proof of application logic only, not a hosted adapter.
5. Treat all signed note and summary content as sensitive, even when synthetic.
   Use nonclinical text, structured reference-only audit logs, disabled analytics
   and session replay, a short retention window, and a documented purge/disable
   owner. No patient-facing routes, email recipients, provider calls or test
   credentials outside this staging perimeter.

## 4. Human-controlled execution and evidence

- **Before release:** record named operator, authorization for the selected
  runtime/plan, exact Git candidate, runtime and migration commands, reviewed
  secret references, approved reviewer list, protected hostnames, database
  ownership/project ID, PostGIS/current schema proof, short retention and
  deletion procedure. Dry-run migrations on a disposable staging database, verify
  the state before/after and practice restore. Follow the provider's approved
  transport; do not point the local runner at staging or production.
- **After private rollout:** verify both portals are serving the same reviewed
  source SHA. Log liveness separately. Nest `/api/ready` currently does only a
  TCP Postgres check; separately verify authenticated DB access, migration head,
  PostGIS function availability, shared rate limiting and cache ACLs, server BFF
  ownership, cookie isolation, and clean redacted logs. Confirm outsiders cannot
  reach all origin paths; confirmation from an authenticated test browser alone
  is insufficient.
- **Controlled inbox:** after authorizing one controlled mailbox, send a
  synthetic activation and synthetic reset through the real staging sender.
  Check receipt/folder and sender authentication, handle absence or delayed mail,
  verify client link remains usable after passive preview, and complete each action
  at the protected origin. Confirm resend/expiry/replay behavior, generic unknown
  email responses and prior-session revocation. Record result, time and message
  reference only. Never copy action links into the evidence record.
- **Care journey:** with a synthetic pending patient, booking is refused. With a
  fixture-reviewed patient, choose a slot and confirm the same appointment ID and
  WAT time in both portals. Unassigned clinicians cannot start it; assigned
  clinicians can start, explicitly approve and sign once. Reload both portals:
  the patient sees the released summary and next steps, never the private note.
  Verify stale/duplicate attempts cannot overwrite the first result. Verify
  synthetic IDs against scoped API/audit records, not screenshots alone.
- **Rollback:** first close test access and disable staging flags, mail and
  workers, then roll back both portals and API together to known artifact
  digests. Prefer forward-compatible migrations and a restore drill. Do not run
  the portal migration down over signed rehearsal rows as a default rollback,
  because it removes their release/link tables. On an authorized disposable
  restore, halt writes, preserve diagnostic evidence, restore the scoped backup,
  verify that reopening is safe, and expire temporary test material.

Mark the environment as **private synthetic staging verified** only when the
platform owner can show a running protected URL for each portal, matching source
and artifact evidence, safe connected services, a controlled inbox result, and a
fresh end-to-end browser result. This status does not authorize real patients,
real ID collection, production email, production data, video, paid provider
connections, or public use.

## Current decision required

Confirm whether there is an existing Hostinger plan and isolated Supabase staging
project that can meet the private-ingress, TLS and runtime requirements. If they
are not already available, the release owner must approve the infrastructure path
before changing accounts or incurring cost. In parallel, implement and review the
separate hosted access flag, clinician MFA, strict DB/Valkey transport and mail
allowlist. Do not weaken the existing local guard while waiting.
