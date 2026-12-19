# Clinician authenticator sign-in

This builds password plus a pre-enrolled authenticator app (RFC 6238 TOTP), not
a public clinician registration, identity check, recovery workflow, or production
release. The real password is checked before the server issues a limited challenge.
A clinician session is issued only after a valid code and a fresh check of the exact
active organization and clinician membership. The provider web app stores its five-minute
challenge in a separate HttpOnly cookie; passwords, codes, challenges and authenticator
seeds must not appear in URLs, browser storage, or logs.

## Controls and configuration

- Set `NELYO_CLINICIAN_MFA_ENABLED=1` consistently on the API and provider portal.
  The API accepts this only in explicit local or staging configuration with an exact
  `NELYO_CLINICIAN_MFA_TENANT_ID` and a separately injected, 32-byte
  `NELYO_CLINICIAN_MFA_KEY` (64 hex characters). Do not enable or copy the synthetic
  device sign-in option to staging; the API refuses that fallback in MFA mode.
- Store each TOTP seed in the authenticated encrypted factor record, bound to the
  account and tenant. No real enrollment endpoint is exposed. Before staging with
  an actual reviewer authenticator, an authorized owner needs a reviewed identity
  check, enrollment ceremony, secret delivery, rotation and revocation procedure.
  Do not collect seeds via chat or email, directly copy the test fixture into an
  actual account, or treat all users in a tenant as approved clinicians.
- An MFA challenge is valid for five minutes and its token is stored only as a
  digest. It is bound to the verified password state. A used, cancelled, expired,
  or password-invalidated challenge cannot open a session. A code's time step
  is accepted only once per enrolled factor. Challenge and account attempt limits
  are database-backed, in addition to the existing per-source rate limiter.
- TOTP is not phishing-resistant by itself. This work does not certify a particular
  assurance level. Use a reviewed phishing-resistant sign-in option and recovery
  process before any launch that requires them.
  [NIST authenticator guidance](https://pages.nist.gov/800-63-4/sp800-63b.html).

## Synthetic check

Use an isolated loopback PostgreSQL/PostGIS database and compile the API and both
portals. Only the local fixture script may generate and save synthetic seeds.
Generate an ephemeral key inside the test process, not in a file or in chat. Run
the [actual-portal harness](../../tests/care-portal/README.md) with the MFA flag on; it provisions
separate synthetic enrolled factors per browser project. The harness runs
`node tests/care-portal/mfa-http.mjs` to exercise wrong,
expired, cancelled, and replayed challenges and check the elevated tenant session.
The browser verifies normal user entry through the actual sign-in form. Re-seed
before repeating MFA sign-ins for the same clinician within one 30-second time step.

See [private staging preflight](private-care-staging.md). A passing local run does
not configure a public endpoint, approved email delivery, device enrollment, or
production MFA.
