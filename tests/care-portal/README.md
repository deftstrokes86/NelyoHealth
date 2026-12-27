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
