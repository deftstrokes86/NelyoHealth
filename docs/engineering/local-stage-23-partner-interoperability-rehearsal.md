# Stage 23 — dormant partner event interoperability rehearsal

This is an internal fictional transport protocol and receipt store, not an active partner API, FHIR integration, live clinical exchange or webhook endpoint. No external provider, real patient data or key is configured. The test runner supplies ephemeral fixture keys and a separately scoped binding.

A strict version-one envelope permits only opaque event/partner/tenant/resource references, monotonic sequence, UTC timestamp and fixed fixture acknowledgement/completion states. Exact canonical fields are signed with HMAC and constant-time verification. Unknown fields (including clinical content), wrong binding, bad signature, expired-window and invalid sequence are denied. The short fixture timestamp window is not a production integration contract.

Migration 0083 records an explicitly approved fixture stream and immutable minimal digest receipts. Current stream and event lock serialize state transitions; identical signed event replay does not duplicate or regress state. An event ID reused with different binding/content conflicts. No raw clinical payload, external call, signature or key is stored or exposed. A receiver acceptance is only the recorded fixture transport acknowledgement, not actual care, payment or partner fulfillment.

Actual partner agreements, approved canonical/standard schemas, credential issuance/rotation and revocation, signed external callbacks, consent and minimum data access, integration security/monitoring, domain acceptance and production failure/recovery remain separately gated. No external connection is activated.

## Verification evidence

Two signature/state unit tests and six PostgreSQL/worker integration tests passed. 62 migrations applied; 0083 rollback/reapply succeeded on an empty fixture store. Actual scoped signed receipt, exact concurrent replay, out-of-order denial, changed event binding, cross-tenant rejection and immutable history were exercised. API TypeScript, outbox, tenant-scope and secret scan passed. No external HTTP or key was used.
