# Stage 11 — local exception ownership and complaint handoff

**Synthetic rehearsal only.** This is not an approved complaint, emergency or clinical incident service and creates no SLA or external communication.

The existing local operations queue now claims an item on acknowledgement. Only its current owner can close a verified fixture or escalate it; escalation is an active state, not resolution. Another authorized operator must explicitly accept an escalated item. Reclaim of an acknowledged case is allowed only when the original assignment is absent or the previous owner is no longer eligible; active ownership cannot be stolen. Every change uses current elevated tenant/capability checks, version-locked writes, minimal projections and transactional audit with append-only history. Historic legacy escalated-to-owner closure reasons remain historical, not evidence of verified resolution.

The existing account-support intake accepts a fixed fictional service complaint category, with patient acknowledgement and scoped operator handoff. It stores no free-text complaint, clinical details or recovery credential. A closed handoff is not proof of a resolved real complaint. The system must not use this provisional workflow to make medical, safety, regulatory, refund or clinical disposition decisions.

The 90 draft source queues remain in `docs/operations/exception-queue-catalogue.md`. Only existing local fixture types and the added service-complaint handoff are exercised here. Actual queue triggers, evidence owners, priority, SLA, independent escalation, clinical/privacy/finance governance, safe remediation, real complaint resolution and pilot approval remain open. Migration rollback refuses to discard newly recorded escalation/complaint history.

## Recorded verification

53 migrations applied in disposable PostgreSQL; 0064 rollback and reapply succeeded before fixture activity. Seven rule tests and thirteen targeted support/appointment integration tests passed. Built API, admin browser and patient typecheck passed. Actual MFA-protected operator HTTP tests exercised tenant denial, ownership, non-owner denial, separate escalation/acceptance and audit; Chromium claimed and resolved a synthetic case. Authorization, outbox, tenant scope and secret scan passed. No genuine complaint resolution or emergency escalation service was tested.
