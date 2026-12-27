# Local synthetic clinician onboarding

This workflow is **not a licence-verification service** and must not be used
for actual clinicians or patients. It is restricted to the disposable
`nelyohealth_synthetic_*` database on loopback, named fixture identities
(`@example.invalid`), and explicit local flags. Do not submit real licence
numbers, certificates, identity documents, or clinical data.

## Configuration

- `NELYO_DEPLOYMENT_ENV=local`, loopback HOST, loopback Postgres without SSL,
  and `NELYO_LOCAL_SYNTHETIC_CLINICIAN_ONBOARDING=1`.
- Existing distinct local operator MFA tenancy and key
  (`NELYO_LOCAL_OPERATOR_*`), plus clinician MFA config
  (`NELYO_CLINICIAN_MFA_ENABLED=1`, key and tenant). Set
  `NELYO_LOCAL_CLINICIAN_ONBOARDING_TENANT` to that exact clinician MFA tenant,
  **not** the operator tenant. Keys are distinct. The target must be an active
  hospital organization.
- A synthetic applicant must already have activated the email, passed the
  local fixture identity review, and signed in with personal-account MFA.
  Approval requires a separately pre-provisioned synthetic clinician
  authenticator and password credential. The operator cannot create or view
  those secrets through this workflow.
- Grant only the explicit capabilities required in the configured operator
  tenant, using the tested operator control centre or fixture provisioning:
  `clinicians.read` and `clinicians.manage` are independent, default-deny.
- The controller `ClinicianOnboardingController` uses
  `RESOURCE_DATABASE_POOL` and the centralized authorization guard.

## User journeys

- Applicant: patient portal route **/clinician-onboarding**, with
  cookie-protected, same-origin BFF GET/POST **/api/clinician-onboarding**.
  Submit a fictional reference such as `SYN-LIC-AB123456`, choose general
  practice or family medicine, request a status refresh, and resubmit only
  when a correction was requested.
- Reviewer: admin operations **Clinician applications** panel. The operator
  may request correction, reject, approve, suspend or reinstate if granted
  the required manage capability. Viewer-only roles cannot mutate.
- Approved applications atomically create the existing tenancy membership and
  clinician role; the clinician MFA flow still enforces password, an enrolled
  tenant factor, challenge single-use and active membership/role. Application
  creation does not grant clinical access.
- Suspension removes clinical-role assignments (including legacy clinician
  aliases), suspends a clinician-only membership, revokes active sessions
  and challenges in the target clinic, and closes its open availability.
  Mixed-role memberships retain unrelated roles. Personal sessions and other
  tenants are untouched. Booked slots and existing appointments are not
  cancelled silently; operational disposition belongs to appointment
  management. Reinstatement activates the recorded clinician role only and
  never reopens old slots or sessions.
- State and revision history are atomic with the mandatory central command
  audit. No real documents, reference bodies, or authenticator material is
  stored in audit details.

## Protected API

- GET and POST `/api/local-clinician-onboarding/applicant`; POST accepts
  exactly `{version,credentialRef,specialty}` (version zero for new,
  current version for corrections). Only own elevated personal context.
- GET `/api/local-clinician-onboarding/reviewer`: requires elevated validated
  operator tenant + `clinicians.read`.
- POST `/api/local-clinician-onboarding/reviewer/:id`: requires elevated
  validated operator tenant + `clinicians.manage`. Accepts exactly
  `{version,action,reason}`, with these closed action/reason pairs:
  - `request-information`, `fixture-correction-needed`
  - `reject`, `fixture-ineligible`
  - `approve`, `fixture-verified`
  - `suspend`, `fixture-compliance-suspension`
  - `reinstate`, `fixture-compliance-cleared`
- Invalid body: 400; incompatible state/version or incomplete fixture
  enrollment: 409. Missing row or denied domain access: uniform 404.
  Session assurance failures may be 401/403 at the platform guard. No caller
  passes a target tenant, account ID, arbitrary role or unstructured reason.
- Output is the bounded synthetic application record, no contact details,
  clinical data or MFA material. Applicant no-record response is
  `{state:"not-submitted",version:0}`.

## Verification

With Node/pnpm dependencies available and migrations applied to a disposable
local synthetic database:

- Source integration:
  `NELYO_RUN_DB_INTEGRATION=1 pnpm exec vitest run tests/integration/synthetic-clinician-onboarding.spec.ts`
  (the harness creates synthetic fixtures, distinct keys, and genuine local
  operator and clinician MFA sessions; cleanup is run-scoped).
- After API/admin-web/patient-web are built:
  `node tests/clinician-onboarding-portal/run.mjs`
  (actual Chromium two-browser workflow; local ports 4421, 4295, 4296;
  optional `NELYO_TEST_CHROMIUM` path; use a fresh disposable DB).

Live medical licensing authority checks, real document storage, applicant
communications, professional credential policy, production operators and
clinician enrollment provisioning remain out of scope.
