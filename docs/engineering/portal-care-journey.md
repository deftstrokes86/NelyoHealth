# Patient-to-clinician portal rehearsal

This local-only slice connects the actual Next.js patient and provider portals to the
Nest API and a disposable PostgreSQL/PostGIS database. It does not authorize clinical
use, enable a production login, send a live message, or create a telemedicine call.

- The patient signs in, chooses a future WAT slot within the configured tenant, and
  receives a booking reference. A pending ID review blocks slot selection and booking.
- The assigned clinician signs in to the same tenant, sees the same reference and time,
  and starts the appointment. The API checks clinician assignment, active tenant,
  workflow state and patient consent. The local clinician login uses a synthetic
  trusted-device fixture; production clinician MFA/enrollment is not part of this slice.
- Completing signs the private consultation note and releases explicitly approved
  patient-facing summary and next steps. The appointment, consultation, release,
  audit and reference-only outbox changes commit together. The patient endpoint does
  not read private clinical notes. A completed appointment cannot be signed again.
  Corrections to signed visits will need a separately reviewed amendment flow.
- Each portal read is scoped to the current subject or assigned clinician and the
  configured tenant. The API routes remain unavailable without explicit local opt-in,
  a loopback database named `nelyohealth_synthetic_*`, and the configured tenant.

See `tests/care-portal/README.md` for the desktop, tablet and mobile run against the
real apps. Synthetic browser evidence does not establish production readiness.
Live email, real identity proofing, provider MFA, video, clinical/privacy approval,
and operational handoff remain separate release gates.
