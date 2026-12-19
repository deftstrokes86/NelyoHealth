# NelyoHealth on Render: private synthetic reviewer staging

**Prepared, not provisioned.** Render is selected for this review environment only.
This is not a production architecture decision. No actual staff/patient accounts,
IDs, medical data, provider emails, payment data, payment keys, or live video are
permitted in this environment. The staging promotion GitHub workflow is not a host.

## Workspace, budget, and scope

Create a new project named **NelyoHealth Reviewer Preview** in the owner's Render
workspace on a plan supporting network isolation. Do not attach shared production
services, secrets or databases. The [Render Blueprints spec](https://render.com/docs/blueprint-spec)
allows selecting this non-root Blueprint path. The application Blueprint does not
create a public web service. All three Node applications are private services; both
Postgres and Key Value have external IP access disabled. Service auto-deploys are
off. Keep PR previews disabled and turn off Blueprint Auto Sync separately in the
dashboard. The approved SHA is checked at process startup against Render's
build SHA. Use the same owner-reviewed Git candidate for all three.

Approximate list-price floor: $25/month Pro workspace, $7 × 3 app processes,
$7 for an ingress worker, $6 for Postgres compute and $10 for Key Value. That is
$69/month plus about $1.50/month for the configured 5 GB of Postgres storage
(~$71 total, ~$46 incremental on an existing Pro workspace), before tax, usage,
and any domain/access or mail costs. Postgres storage autoscaling is off. Verify eligible plans, PostGIS memory and
actual quote before approving. No storage, mail, or cost has been committed.
[Render pricing](https://render.com/pricing) · [Workspace isolation](https://render.com/docs/projects)

## Operator sequence (nothing here runs automatically as a live deploy)

1. Owner signs in to Render, confirms workspace, approves the budget, and publishes
   the reviewed candidate using normal repository permissions. Do not upload or
   auto-sync a local dirty tree. Apply the Blueprint only in a new isolated project.
   Immediately set Blueprint **Auto Sync → No** in its Settings and verify that
   each service still has auto-deploy off. These are independent settings; the
   service settings in YAML do not disable Blueprint Auto Sync.
   [Render sync controls](https://render.com/docs/infrastructure-as-code#disabling-automatic-sync).
   Set the exact candidate SHA for each application. Initially set API
   `NELYO_RENDER_REVIEW_APPROVED=0`; it serves a private parked health response, not
   care routes. Leave mail disabled. Set an ephemeral 32-byte hex MFA key in the API
   secret store. Do not put secrets into Git, chat, browser URLs, or screenshots.
2. Verify the private hostnames, network isolation, and denial of external Postgres
   and Key Value connections. Confirm both portals resolve the API's private
   host and port (the Blueprint-injected `fromService.hostport`, typically
   `nelyo-review-api-<hash>:10000`) and that the parked endpoint reports
   `review-disabled`. The first synthetic-only version uses Render's
   **internal** connections in the isolated project. It does not configure
   certificate-verified cross-network transport and must not carry real data. The
   Redis-compatible rate limiter must respond; the hosted API refuses requests if
   that dependency cannot answer rather than silently using a local limit.
3. From the parked API's approved Render shell, run the explicitly scoped commands
   below. The migration command refuses a database other than the exact named
   synthetic database. The seeder refuses a nonempty identity database or an active
   reviewer API and writes a new owner-only fixture file. This file contains synthetic
   passwords and authenticator seeds. Handle it through an approved private workflow,
   then delete it. Do not treat it as an enrollment tool for real clinicians.

   ```sh
   export NELYO_RENDER_MIGRATION_CONFIRM=nelyohealth_synthetic_render_review
   node infra/render/start-review.mjs migrate

   export NELYO_RENDER_SEED_CONFIRM=nelyohealth_synthetic_render_review
   export NELYO_LOCAL_CARE_FIXTURE_FILE=/tmp/nelyo-review-fixture.json
   node infra/render/start-review.mjs seed
   ```

4. Verify the owner-approved active Cloudflare zone and availability of both
   reviewer hostnames before provisioning the gateway. A separate worker in the
   same **Frankfurt isolated staging environment** must run an owner-reviewed,
   pinned Cloudflare Tunnel image. Set up and verify Access before publishing
   the two portal routes; those are the only HTTPS origins the worker can carry. Create two named-reviewer policies in Cloudflare
   Access with default deny and enforce Access verification at the tunnel or origin.
   Do not route Nest, Postgres, or Key Value through the tunnel. Preserve the public
   portal Host header for same-origin form validation. Set the clinician portal
   environment origin to its exact protected HTTPS origin. Follow the
   [Cloudflare Tunnel and Access documentation](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/).
   Do not introduce a publicly reachable fallback. Domain ownership, the ingress
   worker and reviewer identities are separate setup steps; the Blueprint cannot
   grant access to any of them.
5. Verify unsigned and uninvited access fails on both hostnames and no actual app
   responds at a public Render origin. Use the seeder's synthetic tenant UUID as
   `NELYO_CLINICIAN_MFA_TENANT_ID`; set API approval to 1 only after checks are recorded.
   Manually deploy the exact reviewed SHA. After activating the API, verify its
   private readiness endpoint and a real API-backed action from each portal
   using the resolved internal host and port. Do not count the parked health
   response as a pass. Confirm reviewer sign-in, patient login,
   clinician password + MFA, booking, private note vs released summary, and logout
   before sharing either URL. Check /api/ready internally and exercise failed
   sign-in and rate-limiter health, not just TCP connectivity.
6. Verify real mail only as a later, separately approved pass with a controlled
   recipient and trusted sender. The initial launcher deliberately strips mail
   configuration; restoring an email sender requires a reviewed change and a
   recipient restriction. At close, remove reviewer access and stop the worker.
   With owner approval only, verify Auto Sync is off, remove resources from the
   Blueprint with a reviewed manual sync (or detach the Blueprint), then delete
   or suspend the resources and verify billing. A Blueprint sync can recreate
   a deleted resource if the Blueprint still defines it.

Return to the parked API configuration on any acceptance failure. Do not reuse
these synthetic account credentials, expose other endpoints to unblock the tester,
or fall back to production storage or mail.
