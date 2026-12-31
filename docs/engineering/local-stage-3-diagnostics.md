# Stage 3 — local diagnostic workflow recovery

**Scope:** Synthetic-only MVP development. Not a clinical, licensing, laboratory, operational, or financial release. The Dec 28 unpushed workspace could not be recovered; this is a new implementation based on GitHub checkpoint 0b17ac2 and the documented workflow.

- The local patient portal can request enabled fixture catalogue tests only when the catalogue explicitly allows self-request. A clinician can issue a restricted fixture test from the assigned checked-in appointment and its active consultation; the underlying laboratory order preserves the original encounter reference.
- Explicit location consent, 4 km PostGIS matching, verified fixture branches and future available slots. Pre-funding offers contain only provider display name as the provider identity, an opaque account/order-scoped token, appointment time and fixture price. No patient coordinates are persisted. Home collection is disabled.
- Separate simulated payment and booking, scope/version checks and a unique slot reservation. A booked specimen has its own identifier; mismatched specimen references, stale transitions and foreign accounts are denied. Rejection creates a new specimen reference and requires recollection.
- Verified branch staff perform collection and enter synthetic values; an independently qualified reviewer must verify before release. Each released value is immutable; corrections retain the previous released value while a new version undergoes independent review. No clinical inference or automatic prescription.
- Patient result sharing is independent of booking and payment, limited to the original ordering clinician, and revocable. The local synthetic result is not copied into an unscoped medical observation or telemetry event.
- Management supports requesting a branch for an existing facility, staff fixture credential requests, independent verification or suspension by the configured care-tenant reviewer, catalogue and self-request flags, and fixture pricing and slot creation. It cannot approve real professional credentials.
- Local staff MFA uses the existing password/TOTP infrastructure, a distinct explicitly configured fictional lab tenant and key, secure HTTP-only cookies, strict same-origin BFF, elevated sessions and fresh branch-role checks.

## Local setup

Use the repository-pinned Node and pnpm versions and an isolated PostgreSQL database named `nelyohealth_synthetic_*`; run `pnpm db:migrate`. Set `NELYO_DEPLOYMENT_ENV=local`, `NELYO_LOCAL_SYNTHETIC_ID_REVIEW=1`, the configured care tenant and reviewer UUIDs, and `NELYO_LOCAL_DIAGNOSTICS=1`. For laboratory MFA, configure a distinct `NELYO_LOCAL_LABORATORY_TENANT` and `NELYO_LOCAL_LABORATORY_MFA_KEY` in the local environment, never in the repository. The fixture reviewer and lab admins must have valid elevated sessions; the existing platform's local fixture enrollment process must provision password and TOTP factors.

Patient portal: `/dashboard` → `/diagnostics`. Provider portal: `/schedule` (issue during the active encounter), `/diagnostics` (laboratory and clinician views), `/diagnostics/management` (synthetic catalogue, branch, staff and slot management). The Nest module is local-only and uses authenticated no-store routes.

## Verification commands

- `pnpm exec vitest run apps/api/src/local-synthetic/diagnostics-rules.test.ts`
- `NELYO_RUN_DB_INTEGRATION=1 pnpm exec vitest run tests/integration/database-local-diagnostics.spec.ts` (isolated real PostgreSQL/PostGIS, synthetic data)
- `pnpm --filter @nelyohealth/api typecheck`, `pnpm --filter @nelyohealth/patient-web typecheck`, `pnpm --filter @nelyohealth/provider-web typecheck`
- `pnpm test`; relevant authorization/tenant/projection gates

## Outstanding gates

Actual clinician/laboratory licensing verification, approved diagnostic catalogue and clinical result protocols including critical-result handling, production payment and refund integration, verified real locations, legal/clinical approvals, real staff enrolment and controlled mobile/field pilot remain outside this guarded local implementation. Cross-tenant identity and doctor/patient consent are never implied by a payment. Selecting a slot before simulated payment locks the slot until explicit cancellation; automated hold expiry/recovery and refund handling require additional work. Currently one local lab organization is selected for MFA at a time; the data model accommodates multiple branches and organizations. No home collection or external clinical dispatch is enabled.

The browser rehearsal is available at `tests/diagnostics-portal/run.mjs` after building the API and both Next portals. Run against disposable fixture data with an installed headless Chromium executable. The real local patient/mobile, technician/desktop and independent reviewer/tablet journey was verified; local-only pages also returned 404 when their feature flags were off in the running web apps. Clinical issuance additionally requires an active patient profile and exact appointment, clinician, tenant and consultation link. Post-booking local projection provides the approved fixture name/time and specimen identifier; real branch contact/address disclosure requires a verified provider and production policy.
