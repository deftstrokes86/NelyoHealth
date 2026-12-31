# Stage 4 local synthetic referral and acute follow-up increment

This is an implementation checkpoint for MVP referrals, acute triage and emergency escalation. It is **not** pilot authorization or clinical sign-off. It does not diagnose conditions, offer medical advice, contact real facilities or initiate transport.

## Local entry points

- Provider: /referrals, or the referral link for an in-progress assigned encounter on /schedule.
- Patient: /referrals in the signed-in portal. Existing public /emergency remains independent of login, billing and referral availability.
- Server: protected /api/local-referrals staff routes and separate /api/local-referrals/patient patient routes.

Set NELYO_LOCAL_REFERRALS=1 only with the existing local synthetic identity-review flag, scoped tenant/reviewer UUIDs, local deployment environment and loopback PostgreSQL database named nelyohealth_synthetic_.... The API fails closed outside this boundary. Migration 0050 includes a synthetic receiving facility directory with source tenant, receiving organization, facility, assigned receiver account, capability and approval switch. Verify approved synthetic clinician applications and active role assignments before inserting fixture directory records. No live facility enrollment or credentials are authorized. The included integration test creates a complete sample fixture with random identifiers.

## Implemented controls

- An elevated, currently approved synthetic clinician issues a restricted fixture referral against an assigned checked-in appointment and active matching consultation. The patient authorizes the exact recipient and minimum fictional packet before that assigned, credentialed receiving clinician can see it.
- Versioned acceptance, decline, scheduling, attendance, no-show, outcome return, clinician review, closure, cancellation, reissue and explicit expiry. An urgent or emergency referral opens a separate follow-up case; closure requires recorded contact and confirmed fixture outcome. Every accepted transition writes append-only state history and a transactional audit record. Patient cancellation or post-closure withdrawal removes the receiving projection; history remains.
- Patients cannot downgrade emergency-or-unsure intake to urgent or routine. Clinicians can open a case from their authorized high-concern intake queue and record failed/confirmed contact, fixture outcome and closure. The emergency page is accessible irrespective of payment, identity or referral.
- Existing clinical decision protocols remain draft. Clinical thresholds, actual recipient credentials and facility directory verification, external communications, transport, alternative facility workflows after a closed encounter, emergency-contact consent and real patient/partner testing remain release gates. Fixture priority and reason values must never be interpreted as medical advice.

## Acceptance checks

Run migration 0050 on a disposable local synthetic database; run the database-local-referrals integration test and the referral-rules and patient-intake-rules tests. Verify API and both web app TypeScript checks and authorization/tenant-scope static gates. Browser and real clinical pilot acceptance are distinct further checkpoints.

Local browser rehearsal: `tests/referrals-portal/run.mjs` verifies clinician desktop issuance against an actual fixture appointment, patient mobile authorization and withdrawal, receiving clinician tablet acceptance/attendance/outcome, and independent acute follow-up via the real authenticated BFF/API and PostgreSQL. With local feature flags disabled, both web referral pages return 404. This is local synthetic evidence only; field deployment and actual emergency/clinical policy approval remain gates.
