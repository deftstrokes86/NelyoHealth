# Stage 10 — cross-workflow local assurance

This technical checkpoint reconciles all 25 authoritative `INV-WFL` rows from `docs/workflows/cross-workflow-invariants.md` with actual passing test assertions. Run the isolated PostgreSQL integration suite with Vitest JSON reporting, then:

```sh
node --test tools/checks/stage10-assurance.test.mjs
node tools/checks/stage10-assurance.mjs /path/to/integration-report.json
```

The gate requires distinct invariant IDs and existing, passing, non-skipped assertion evidence. Failing/missing evidence, duplicate and incomplete coverage are rejected. It deliberately distinguishes local evidence, partial evidence, approval-gated and open items. It is an evidence index, not a clinical or production certification.

## Verified at this checkpoint

- 52 migrations applied in a disposable loopback PostgreSQL/PostGIS database.
- All 48 integration specification files passed: 225 tests passed, four opt-in notification tests skipped in the combined invocation. Re-running notification coverage with its explicit local-only opt-in passed all five tests (including the four skipped), so all 229 unique integration tests have passing evidence.
- Unit suite: 314 passed; contract suite: seven passed. Authorization coverage, transactional outbox, portal typecheck fence, projection, tenant scope and basic secret scan passed. API and database compiled successfully.
- Stage 8 responsive authenticated Next/Nest/PostgreSQL browser journey passed; prior Stage 3–7 targeted local workflows and Stage 9 boot-boundary checks are separately evidenced in their stage checkpoints.
- 25 invariant rows indexed, 14 have local-evidence labels, eight partial evidence, two explicit approval gates and one open item. Fourteen is not a claim of production readiness.

## Open controls

Refund/reversal/chargeback disclosure and critical-result handling remain explicit approval gates. Delivery minimization remains open. Partial evidence includes emergency independence, order/stock/payment reconciliation, provider-detail conditions, appointment/encounter split, prescription fulfilment, no autonomous prescribing, production remediation and authenticated external callbacks. Real integrations, approved clinical/privacy/security rules, physical-device acceptance and production deployment are not enabled. No real patient or financial activity occurred.
