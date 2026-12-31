# Stage 20 — dormant enterprise benefit allocation rehearsal

This is an internal local-only fictional limit ledger, not an HR platform activation, employee health-record access, employee eligibility certification, insurance, actual enterprise cash account or payment service. No public route, external employer system, real employee or payment is connected. Trusted fixture roles are supplied by an internal test runner only.

The existing family funding principles are extended without treating a benefit limit as money. A plan and participating fictional member have independent caps; an exact service reference is allocated once with a replay key. Concurrent allocations serialize at the plan row and cannot exceed the plan or member limit. An explicit release preserves historical allocation, prevents silent same-service reuse and frees the limit, even if participation was subsequently withdrawn. Finance reviewers receive only aggregate fixture limit/reserved/remaining/count values, never employee/service identifiers or clinical data. Payer status does not create clinical access or funding secured.

Migration 0077 holds only synthetic UUID references and amount/state evidence. The internal service is disabled without an explicit local-only flag and disposable loopback database, and uses transactional audit for mutations. The database prohibits overwriting identifiers/amounts or deleting allocations; only reserved-to-released state is allowed. Actual employer contract, benefit eligibility, payroll and HR security, aggregation suppression/anti-reidentification policy, employee consent, reimbursement, finance provider integration and domain review remain separate gates.

## Verification evidence

Two rule tests and seven PostgreSQL/Nest integration tests across enterprise benefit, HMO and family funding passed. 59 migrations applied; 0077 rollback and reapply succeeded when empty, destructive rollback after fixture history was refused. API TypeScript, outbox, tenant-scope and secret scan passed. No real employer, employee, clinical record or payment was used.
