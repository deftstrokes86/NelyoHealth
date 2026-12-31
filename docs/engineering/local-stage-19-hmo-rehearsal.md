# Stage 19 — dormant HMO eligibility, authorization and claims rehearsal

This technical foundation is an internal local-only fixture, not an HMO product, insurance entitlement, capacity or clinical approval. No real payer, eligibility check, claim, payment, remittance or provider disclosure is activated. There is no public route or UI; supplied authority/evidence facts are synthetic test-runner facts, not trusted external decisions.

Eligibility (with explicit validity), exact-service prior authorization, claim submission based on a completed fixture, independent adjudication and exact amount remittance reference remain separate facts. Expired/mismatched eligibility cannot create authorization. A different reviewer is required from the requester/claim submitter. Whole-kobo amounts are bounded and a remittance reference must match the approved amount; a recorded reference is not actual money movement or funding. Payer/tenant/patient/service scope is fixed; an authorization or claim never confers clinical access, provider details, funding secured or live payment.

Migration 0075 creates dormant scoped cases and immutable history, one case per exact fixture service, uniqueness of a payer's remittance reference, version checks and a transactional audit. The internal service requires explicit local-only flag and synthetic loopback database. Actual legal/HMO accreditation, benefit/eligibility contracts, coverage limits, co-payment and claim adjustment rules, data-minimization/consent, signed callbacks and reconciliation into the approved operational ledger remain separately required. No stored value, insurance risk or real payer workflow is introduced.

## Verification evidence

Two rule tests and 14 PostgreSQL/Nest integration tests across HMO, family funding and local finance passed. 58 migrations applied; 0075 rollback and reapply succeeded on empty fixture data, while rollback with case history was explicitly refused. API TypeScript, outbox, tenant-scope and secret scan passed. No real HMO, patient or financial activity occurred.
