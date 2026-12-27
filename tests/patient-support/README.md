# Restricted patient-account support rehearsal (priority 6)

**Implemented:** signed-in self-service case intake and a separately authenticated, explicitly
granted operator queue, both backed by PostgreSQL, with audit/history and optimistic revisions.
The local web pages are `/account/support` in patient-web and the patient-support section of
operator `/operations`.

**Not an account-unlock or lost-factor-reset workflow.** A patient who still has an authenticated
personal session may open one active case in each closed category: account assistance,
identity-review assistance, or lost authenticator. Cases contain only references, closed
categories and lifecycle metadata. No unrestricted patient search, contact information,
identity evidence, clinical notes, financial data, support free text, credential values or
authenticator secrets are returned or accepted. A user who cannot sign in needs a separate,
approved independent account-recovery channel. It is neither configured nor simulated as a
password-only route here.

## Handoff and authorization

- A case starts `open`. Staff with explicit `patients.manage` may triage and route it. They cannot
  act as the patient, inject arbitrary account IDs, approve a clinical identity review, consent
  for another person, or bypass any authentication challenge.
- `patients.read` permits the minimal queue projection. It does not permit mutations.
  Operators need the configured dedicated local operating tenant, an active elevated
  non-clinical staff session, and the explicitly granted capability. Grants, session and role
  are rechecked within the transaction; absent or wrong-scope cases return the same opaque
  not-found response.
- Routing a lost-authenticator case requires proof of the existing approved identity-review
  state and corresponding history event from the independently configured clinician reviewer
  in a distinct care-review tenant. Patient-account identities and reviewer identities are
  checked against the persistent case, not supplied in the body. This earlier approval is a
  minimum prerequisite, **not proof of the present claimant’s identity**.
- The patient must explicitly acknowledge the *support handoff only* in their own current
  personal session before staff can close it. Lost-authenticator acknowledgement additionally
  requires an elevated session, an active enrolled factor, and revalidation of the exact identity
  review event. Cancellation by the patient terminates the case without a handoff.
- All mutations write a revisioned history row and transactional central audit record.
  Duplicate case intake and stale/invalid state transitions are rejected. Closure means a
  support handoff was acknowledged, not that authentication or recovery was reset.
- The existing password/TOTP user-control lifecycle, identity review, and governing clinical
  consent remain wholly separate. This module never changes passwords, sessions, factors,
  account status, identity verification or clinical consent.

## Local setup

Requires the explicitly opted-in local fixture DB (`nelyohealth_synthetic_*` on loopback), all
migrations (including 0032 operator capabilities and 0035 support cases), API and web servers.
Set `NELYO_LOCAL_PATIENT_SUPPORT=1`, the existing local operator MFA and clinical identity-review
configuration with distinct valid synthetic tenant UUIDs and a dedicated reviewer. Existing
patient MFA key must be independently generated. No external emails, provider services,
patient data or real authentication accounts can be used. Add grants only for authorized
synthetic operator fixtures.

The controller exposes:

| Endpoint | Subject | Input |
| --- | --- | --- |
| GET `/api/local-patient-support/patient` | current patient | none |
| POST same path | current patient | `{kind: "account-help" | "identity-review-help" | "lost-authenticator"}` |
| POST `/api/local-patient-support/patient/:id` | case-owning patient | `{action: "acknowledge" | "cancel", version}` |
| GET `/api/local-patient-support/operator` | elevated operator with `patients.read` | none |
| POST `/api/local-patient-support/operator/:id` | elevated operator with `patients.manage` | `{action: "triage" | "route" | "close", version}` |

Patient browser mutations use the cookie-backed same-origin BFF at `/api/patient-support`.
Its strict body schema accepts only the closed intake category or a case ID/revision/action,
never a subject selector, account credential, or medical data. Other-tenant access, revoked
sessions, denied capabilities, and invalid states are rejected server-side; hidden UI buttons
are not an authorization mechanism.

## Targeted checks

```sh
pnpm exec vitest run apps/api/src/local-synthetic/patient-support-rules.test.ts
# after configuring a *new disposable synthetic database* and applying migrations:
NELYO_RUN_DB_INTEGRATION=1 pnpm exec vitest run tests/integration/database-patient-support.spec.ts
```

The persistent suite covers scoped case intake, duplicate/concurrent requests, wrong account,
tenant and capability denial, invalid/stale revision, consent acknowledgement/cancellation,
independent identity review and elevated patient participation, audit/history, preservation
of existing consent/factor/session state, and denial of a no-code MFA login after handoff.
It creates randomized fictional fixtures and removes them afterwards.

A separate real browser rehearsal is available after the API, admin-web and patient-web
production-style builds have finished and all migrations are applied to an empty disposable
local synthetic database:

```sh
NELYO_TEST_CHROMIUM=/path/to/pinned/local/chrome-headless-shell node tests/patient-support/run.mjs
```

This starts and stops isolated loopback API/admin/patient servers (ports 4416, 4288 and 4289
by default), seeds only fabricated accounts, and uses separate browser contexts. It exercises
patient MFA sign-in, case intake in a mobile-size viewport, operator MFA sign-in and triage,
denial before independent reviewer approval, the existing reviewer MFA and identity-review
endpoint, patient acknowledgement, operator close, history and no-code login denial.
