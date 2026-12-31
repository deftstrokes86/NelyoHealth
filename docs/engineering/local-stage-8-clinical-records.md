# Stage 8 — local longitudinal care history and clinical release

**Synthetic rehearsal only; PILOT-NO-GO.** This stage does not grant legal or clinical approval, implement actual clinical messaging, or open medical records to real users.

## Scope

- The patient portal at `/clinical-records` presents signed completed consultation summaries, prior signed versions, minimal longitudinal medical-entry and document metadata, independently released diagnostic results, and referral status. Private clinician notes, raw coding content, storage keys, document titles, unrelated patient identifiers and payer information are excluded. Existing medical record, appointment, document, laboratory and referral stores remain authoritative; no duplicate patient identity or record vault is created.
- A verified self-service patient can explicitly authorize the **original signing clinician for one completed visit**. Permission is bound to the currently effective organization-care consent ID and version, and has immutable grant/withdrawal history. A general-care consent withdrawal, expiry or version change invalidates the visit grant. Re-granting general consent alone never restores it. The patient can retain their own signed and conversation history; a clinician loses access on the next request, and the clinician page refreshes active authorization on focus and periodically rather than retaining sensitive content in browser storage.
- Only an elevated clinician with an active matching role, membership, approved synthetic credential and exact original appointment/signature association can read a granted visit, append a signed correction, or record a fixture response. The amendment stores a new version, reason, actor and signed time. Original summary and private encounter note remain immutable. The earlier appointment-follow-up surface now selects the latest signed release, preserving the historical source.
- Each visit may have one scoped conversation in the existing secure message store. Only fixed synthetic question/follow-up/acknowledgement labels are accepted; there is no free-text medical communication or external delivery. A repeated message request with the same UUID, actor, visit and fixture code is idempotent; changed content conflicts. Recorded entries are not claimed to have been delivered or clinically reviewed. Generic messaging read/send/mark/close cannot bypass the narrower visit authorization. Transactional event and audit metadata contain only references, roles and operational version information.
- Hardened the existing medical-record amendment path against cross-tenant entry references and raced or repeated corrections of an obsolete version; the existing database content guard now also prevents silent alteration of codes and provenance. Generic message read/send also verifies organization as well as patient.

## Configuration and rehearsal

Enable only in the existing single-tenant local fixture environment: `NELYO_DEPLOYMENT_ENV=local`, `NELYO_LOCAL_SYNTHETIC_ID_REVIEW=1`, `NELYO_LOCAL_CLINICAL_RECORDS=1`, a configured care tenant/reviewer, loopback PostgreSQL without TLS and a disposable `nelyohealth_synthetic_*` database. Do not set these switches for staging or production. Both patient and provider portal routes deliberately 404 without the flag. Browser BFF mutations enforce same-origin; all private API responses use no-store.

Migration `0061_synthetic_clinical_release_history` provides append-only release history, permission history, exact visit/thread link, and compatible read view. Rehearse via patient dashboard and clinician schedule links. Use only verified fictitious accounts (@example.invalid), a completed signed synthetic visit and explicit general-care and per-visit consent. The browser test additionally preserves reduced motion and checks responsive rendering, focus, same-origin enforcement, no storage, private network projection and revocation.

- HTTP and database scenarios: `tests/integration/database-local-clinical-records.spec.ts` with `NELYO_RUN_DB_INTEGRATION=1`, plus original messaging/medical-record/consent/consultation/diagnostic/referral regressions.
- Actual Next/Nest browser rehearsal: build the API, database and both web apps, then `node tests/clinical-records-portal/run.mjs` with the same disposable DB and `NELYO_TEST_CHROMIUM` pointing at the installed local Chromium executable. No external route is used.

## Remaining gates

Real authorization, clinical documentation semantics, correction signoff policy, guardian/proxy and emergency access, secure attachment scanning and download, retention/consent policy, clinical triage and message service levels, independent credential checks, external delivery, data residency, live patient/clinician acceptance and governance approvals remain outstanding. A patient-side history listing is not export, right-to-access fulfillment, legal consent certification or permission to disclose internal clinical notes. Browser revocation applies on subsequent access and does not erase information previously seen or independently saved. The fixture read is capped at 100 records per category; production pagination and load limits require review.

## Verification checkpoint

The disposable PostgreSQL/Nest suite passed 26 tests across seven files; the migration was applied, rolled back, and reapplied. API, patient and provider type checks and initial production builds passed. Final responsive browser verification is a separate pending checkpoint, not a claimed pass.
