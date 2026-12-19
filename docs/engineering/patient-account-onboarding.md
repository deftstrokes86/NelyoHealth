# Patient email activation and account recovery

Patient enrollment begins with a name and email. Registration creates a pending account with no
session. The email owner must use the link and set a password to activate it. This replaces any
credential supplied before email ownership was proved. Email activation enables sign-in and the
patient dashboard; it does not verify identity. Newly email-activated patient accounts cannot book
through the appointment endpoint or the booking tool until an approved review is recorded. Existing
accounts retain their prior behavior. The emergency information page is unaffected.

The migration adds separate email-activation and identity-review timestamps and a challenge table.
Tokens are single-use, bound to the account, email and purpose, and stored only as SHA-256 digests.
Activation expires after 60 minutes and reset after 30 minutes. Issuance is throttled per account and
purpose in addition to the authentication route’s rate limiter. The activation and reset link secrets
are in URL fragments, not server query strings. The browser removes the fragment after reading it.
Reset changes the credential and revokes the account’s sessions in one transaction. A password login
checks that the validated credential is still current while holding the same account lock used by
reset. Authenticated sign-out ends only the current session. Do not enable self-approval of identity.

## Delivery setup

- In local mode only, set `NELYO_DEPLOYMENT_ENV=local`,
  `NELYO_PATIENT_EMAIL_ORIGIN=http://127.0.0.1:<patient-port>`, and
  `NELYO_SYNTHETIC_AUTH_MAIL_FILE` to a disposable owner-only JSONL file. Only test-domain recipients
  are captured. Treat captured links as test credentials and discard the file after verification.
- A live sender needs a trusted patient web origin via `NELYO_PATIENT_EMAIL_ORIGIN` (HTTPS), an
  approved HTTPS mail adapter via `NELYO_AUTH_MAIL_ENDPOINT`, and its bearer credential via
  `NELYO_AUTH_MAIL_BEARER` in secret storage. The adapter accepts a JSON object containing
  `to`, `template` (`activate` or `password-reset`), and `actionUrl`. Configure it to use approved
  email templates, avoid logging links or wrapping them in tracking redirects, and handle delivery
  failures. The API calls it after database commit, never inside a transaction. Unknown/ineligible
  addresses get the same accepted payload. Do not configure unapproved or live credentials for tests.
- Without a configured adapter, registration and email-link requests return 503 instead of telling
  the patient to wait for an email. Already-issued links and existing sign-in still work. The
  configured adapter accepting a request is not proof of delivery; verify mail receipt and link
  compatibility with supported clients before enabling public onboarding. Local delivery and a passing test suite are
  not evidence of provider deliverability. No public ID-upload route or approval permission is
  provided here. Select the proofing requirements and approved review system before collecting IDs.

## Verification

Apply the migration to a dedicated synthetic PostgreSQL/PostGIS database, then run the API and the
patient app with the local settings. For the integration suite, set the usual local database
variables and run `NELYO_RUN_DB_INTEGRATION=1 pnpm exec vitest run tests/integration/api-auth-http.spec.ts`.
The suite provisions its own temporary synthetic mail file. It covers duplicate submissions
(including concurrent mixed-case addresses), no configured mail adapter, activation, expiry,
token replay, wrong-purpose rejection, restricted booking, and revocation of multiple sessions on
reset. Before the pilot, verify a fresh signup and reset in a controlled staging inbox and confirm
that provider outages, bounces, and delayed messages are visible to the operations owner.
