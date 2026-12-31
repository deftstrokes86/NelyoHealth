# Stage 15 — dormant home-care agency and nursing logistics rehearsal

This technical foundation is deliberately not a live nursing agency, treatment plan or clinical visit. The original `docs/workflows/home-care-visit.md` is design-now/implement-later; domain approval remains separate. No new HTTP endpoint, user portal, clinician assignment, medical recommendation, medication administration, live communication or care activation is wired. Authority facts come solely from an internal synthetic test runner and cannot be supplied through a public request.

The bounded logistics model exercises request, scheduling, assignment, en-route, check-in, start, completion, independent supervisor review and closure, missed/replacement-worker and cancellation paths. It rejects wrong tenant, patient, worker assignment, stale revision, invalid credentials/consent/scope, replay under revoked authority and changed idempotency binding. A reported incident stays open and cannot be represented as a completed clinical resolution or blocked by a funding state. No clinical suitability decision is automated.

Migration 0067 holds only fictional UUID references, nonclinical state/version and append-only transition history. The internal service requires explicit local-only opt-in and a disposable loopback database, row-locks the scoped visit, performs exact version/idempotency checks, and commits the fixture state/history and audit atomically. Real agency and worker credentials, legal/clinical scope approval, care-plan evidence, consent and role verification, geographical scheduling, recurrence, actual service assignment, supervisor/incident procedures, medication, device/browser and staff acceptance remain separate unimplemented or approval-gated items.

## Verification evidence

Four fixture rule tests and 14 PostgreSQL integration tests passed across three files. The disposable database applied 54 migrations; 0067 rolled back/reapplied before fixture activity, and refused destructive rollback after visit history existed. API TypeScript, outbox, tenant-scope and secret scan passed.
