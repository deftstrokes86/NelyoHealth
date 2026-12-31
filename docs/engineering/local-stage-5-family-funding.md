# Stage 5 — local synthetic family and diaspora funding

## Scope and explicit safety gates

This is a **local rehearsal only**, not a commercial family plan or a payment product. It implements the adult financing boundary in the proposed family-plan and diaspora-plan rules (REQ-COV-001/003/006/018/020/024 and REQ-LOCK-001/002), using the existing locally generated consultation quote. The product, legal, privacy, clinical and finance approval states in the governing documents remain unchanged.

Enable only with the existing local identity-review scope and a separate `NELYO_LOCAL_FAMILY_FUNDING=1`. The API requires loopback PostgreSQL without TLS, a disposable `nelyohealth_synthetic_*` database, an active configured care organization and a current personal session for a verified, activated `@example.invalid` self-service account. Both sponsor and beneficiary fixtures require a persisted date of birth at least 18 years ago (the fixture boundary, not a legal age determination). No identities, patients, dependent/guardian permissions or clinical proxies are created.

### Adult journey

1. A sponsor creates a family or diaspora fixture plan with a fixed 30/365-day rehearsal period, integer NGN-minor-unit budget, and auto-approval amount (zero means every requested amount requires review).
2. The sponsor manually invites one already existing verified adult by the account reference that person shares privately. No public lookup, external email or duplicate patient creation. A pending invitation enables nothing.
3. The addressed adult explicitly accepts **financial-only** participation or declines. Only an accepted member can select their own existing, current, exact consultation quote.
4. The API reads the quote amount and patient/tenant ownership from its existing authoritative source. It never accepts the transaction amount or the patient identity from the sponsor. The plan's pending and approved **reservations**, not successful charges, share one budget. Below-or-at-threshold amounts receive fixture approval; above-threshold requests require explicit sponsor approval. Competing plans cannot create simultaneous reservations against the same quote.
5. Revoking a member, leaving, closing the plan or withdrawing a reservation stops future allocation. Unpaid synthetic reservations are withdrawn on membership/plan termination, preserving history and the member's independent clinical identity. Re-entry requires a new invitation and acceptance. Quote cancellation, plan expiry, account suspension or invalid sessions prevent new approvals.
6. The sponsor sees financial-only membership references, plan terms, budget and reservation state. They never get the beneficiary quote or appointment identifiers, clinical information, record access, provider details, or implicit choice of another funding source. Beneficiaries see only their own membership/request history and own consultation quotes.

The portal's separate care-circle view reuses the existing authenticated `GET /api/me/care-circle` authorization after the same-origin BFF boundary. Funding acceptance **does not create a relationship or a clinical consent**, and revocation changes only financial participation, never clinical records or unrelated consent. Existing authoritative care-circle permission, relationship and consent checks remain untouched. Emergency guidance, triage, appointments and payment gates are not changed by this feature.

### Financial and technical limitations

- All allocations are reservations labelled `approved-fixture` or `pending-review`; they do **not** advance the existing finance quote, create a settled payment, debit a ledger, authorize disclosure, guarantee care coverage, or trigger transfer/remittance. Production approval, independent settlement integration, and refund/chargeback/reconciliation policy are outstanding.
- Current exact quote scope is consultation only. Medication/lab funding, mixed funding, renewal, payer transfer and policy edits, advanced category budgets, minors/dependents, external identity validation, cross-border rails, FX, regulatory review and international settlement are deliberately deferred.
- Financial reservations are transactionally serialized by plan; a partial unique index prevents multiple live reservations of a payment. Immutable historical rows and idempotent command results preserve explicit choices and audit references. A quote or plan becoming unavailable is shown as such; either authorized financial participant can explicitly withdraw the unspent reservation.
- No permission is granted based on payment or funding status. No live switch is enabled.

## Rehearsal entry point

Start the existing patient portal with the local feature flag, visit `/family-funding` (also linked from the personal dashboard). Use two separate verified adult fixture sessions. Seed a consultation and the existing synthetic operator quote for the beneficiary. Do not enter real identity, clinical, card or banking information.

Tests: `apps/api/src/local-synthetic/family-funding-rules.test.ts`, `tests/integration/database-family-funding.spec.ts`, and the existing care-circle authorization suite. Integration requires the disposable migrated local PostgreSQL configuration and `NELYO_RUN_DB_INTEGRATION=1`.

The `tests/family-funding-portal/run.mjs` browser rehearsal covers actual local Next/BFF/API desktop sponsor and mobile beneficiary, explicit funding-only acceptance, quote approval fixture, consent withdrawal, denial of cross-origin attempts and unchanged quoted balance. The local portal returns 404 when the flag is disabled. This is not verification of a real settlement or international payment.
