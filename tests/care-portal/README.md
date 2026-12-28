# Real-portal synthetic journey

The browser signs into the actual Next patient and clinician apps, exercises the
real API and PostgreSQL records, and uses no fake HTTP endpoints or external providers.
Use only a fresh disposable PostgreSQL/PostGIS database on loopback, named
`nelyohealth_synthetic_care_portal_*`. Build the API and both apps.
The runner migrates and seeds that database, starts local app processes and cleans up
the owner-only fixture file automatically:

```sh
bash tests/care-portal/run.sh
```

For already-running portals, the manual steps follow. Run `pnpm db:migrate` against
the disposable database before seeding.

From the repository root, with built packages and the local database configuration
already exported:

```sh
export NELYO_DEPLOYMENT_ENV=local
export NELYO_LOCAL_CARE_FIXTURE_FILE=/tmp/nelyo-disposable-run.json # must not exist
export NELYO_LOCAL_CARE_JOURNEY_TENANT="$(node tests/care-portal/seed.mjs)"
export NELYO_TEST_PATIENT_ORIGIN=http://127.0.0.1:4273
export NELYO_TEST_PROVIDER_ORIGIN=http://127.0.0.1:4274
```

Start the Nest API on loopback with these variables (e.g. port 4400) and point both
portals at it via `NELYO_API_BASE_URL=http://127.0.0.1:4400`. Start the production
builds of both Next apps on the two origins above. Keep servers bound to loopback
with no live credentials or mail endpoints. If using a system Chromium, set
`NELYO_TEST_CHROMIUM`; otherwise use the Playwright-managed Chromium.

```sh
pnpm exec playwright test -c tests/care-portal/playwright.config.ts
```

Re-seed with a new file before repeating the test. A test consumes its own slot.
Delete the private fixture file, stop the servers, and dispose of the test database
after the run. Nothing here verifies real email delivery, video, or production readiness.

To exercise simultaneous requests, start a **fresh** synthetic run with
`NELYO_CARE_RACE=1 bash tests/care-portal/run.sh`. The same authenticated portal session
submits booking, start, and signing pairs concurrently. Each pair must persist one
success and return a conflict for the duplicate; follow-up must still survive reload.
This is a functional concurrency check, not a capacity or production load test.

### Local personal-account MFA rehearsal
Set `NELYO_LOCAL_PATIENT_MFA=1` and use a distinct ephemeral 32-byte hex
`NELYO_PATIENT_MFA_KEY` on the disposable local synthetic database. With the
desktop synthetic identity-review branch enabled, the browser test enrolls
a personal authenticator through Account settings, confirms the code,
checks that existing sessions are revoked and password-only sign-in is
rejected, signs in with a fresh code, disables the factor with password
and a fresh code, then completes the existing care journey. The API tests
also cover concurrent code replay, password recovery without factor bypass,
and failed-code throttling. Do not reuse the clinician key or provision
real users; enrollment is local-only.

### Local structured profile/intake and clinician-review gate

Migration 0039 adds only a synthetic intake record, not a production clinical
triage model, and reuses the canonical patient-profile service. Enable the
local-only rehearsal with `NELYO_LOCAL_PATIENT_INTAKE=1` together with the
existing synthetic identity-review scope, one assigned MFA clinician, and a
loopback disposable PostgreSQL database. The profile requires verified
identity and explicit profile-registration consent. The intake requires
separate explicit sharing consent and contains only bounded fictional values
and references. The patient can withdraw sharing; this removes the case from
the reviewer queue and blocks new routine booking. Existing consultation
participation consent remains separate.

The patient's stated urgency is only a routing input. Possible emergencies
and uncertainty show immediate external help guidance independent of
registration, payment or a clinician queue; no automated clinical diagnosis
or clinical safety clearance is made. Urgent and possible-emergency fixtures
cannot be self-downgraded to routine or cleared for routine booking. Only the
assigned elevated clinician may manually clear the routine fictional fixture;
new reports reset the revision, stale actions conflict, and both direct
booking APIs require the gate in the transaction when enabled. Do not
enable with real data or before clinical review of rules, thresholds,
guidance, escalation staffing and jurisdiction-specific protocols.

Run the alternative Playwright test with
`NELYO_LOCAL_PATIENT_INTAKE=1 NELYO_TEST_PATIENT_INTAKE=1`, the local isolated
care harness and video disabled. The default regression leaves this feature
disabled so historical synthetic care fixtures retain their prior scope.

### Local pharmacy inventory and 4 km discovery rehearsal

Migration 0040 is additive synthetic-only marketplace storage. An eligible
verified branch is linked to an active pharmacy organization and facility; an
elevated pharmacist with a current membership/branch role may create or update
exact fictional SKU stock, stock count, strength, formulation, NGN minor-unit
price and version. Reserved units cannot be removed by a stock adjustment.

With `NELYO_LOCAL_PHARMACY=1` and the existing disposable loopback care
fixture, the patient can search an active, owned fictional prescription using
explicit location consent. PostGIS filters at 4,000 m server-side; only fresh,
sufficient exact-SKU stock with an eligible facility qualifies. Coordinates
are not persisted. The search returns display name, price, availability,
opaque expiring selection token and pickup/delivery eligibility, not the
protected branch ID, address, distance, map or contact details. No unapproved
radius expansion or provider-detail release.

A selection reserves stock transactionally, once per active prescription,
with stale-price/expiry/quantity checks, and a scoped release restores only
the reserved units. Expired holds are reclaimed on the next authorized
operation. A local tenant advisory lock serializes the rehearsal; production
throughput and background expiry scheduling need separate work. No settled
payment, dispensing, external rider booking, or disclosure is implied by a
reservation. Controlled medication is excluded. Live provider approval and
professional verification remain release gates.

Run `NELYO_LOCAL_PHARMACY=1 NELYO_TEST_PHARMACY=1` with the local care
harness and disabled video for the patient browser and pharmacist API
rehearsal. The pharmacist's elevated test session and prescription are
seeded fixtures, not evidence of real sign-in or clinician issuance.
