# Stage 12 — technical pilot readiness and human-gate review

**Current verdict: PILOT-NO-GO.** This is the read-only, synthetic technical validation checkpoint, not the live pilot or an approval.

## Evidence inventory

As of the Stage 10 checkpoint: 52 local PostgreSQL/PostGIS migrations, 314 unit tests, seven contract tests, 225 combined integration tests plus four explicitly enabled local notification tests, all passed. The exact combined API, database, patient and provider builds and the authenticated responsive clinical-record browser journey passed. All 25 cross-workflow invariants were inventoried; 11 still have partial, approval-gated or open evidence. Stage 11 exception-flow evidence is published in its own checkpoint.

The repository's draft Phase 0 approval register contains 38 historical approval rows; 37 are marked as pilot-blocking and evidence-not-present. This is not proof that all 37 are necessarily distinct current blockers: current reconciliation and named domain-owner review are required. The draft pilot stop-condition catalogue contains 55 rows, all requiring manual review and monitoring where instrumented. No actual authority, conditions, licensed provider or regulator approval is inferred from code or tests.

## Reproduce the review

On an isolated synthetic checkout, run the Stage 10 evidence gate against actual passing test reports, save its summary JSON, then:

```sh
node --test tools/checks/stage12-pilot-review.test.mjs
node tools/checks/stage12-pilot-review.mjs /path/to/stage10-assurance-summary.json
```

The report checks the exact draft approval and stop inventories and refuses malformed/duplicate or unexpectedly changed counts. It presents missing evidence and review obligations without enabling workflows or marking a real pilot approved. An affirmative human review remains necessary even if all synthetic tests pass.

## Decisions required before real pilot

- Founder/product: target city, adult outpatient inclusion/exclusion, partner scope, capacity, and independent quality thresholds.
- Clinical and regulatory: named qualified clinical owner, credential verification, safe telemedicine/referral and emergency/critical-result protocols, and approval for each clinical capability.
- Privacy/security/legal: approved data handling, patient consent and retention, disclosure policy, incident/stop procedures, verified hosting and access controls, vendor agreements, and applicable regulatory review.
- Finance: approved exact-order payment/refund/chargeback/settlement policies, real gateway sandbox and reconciliation, no stored-value or custody assumptions.
- Operations: trained staff and independently approved queue/complaint ownership, live device and failure rehearsal, actual stop/resume authority, access revocation and recovery; no invented response SLA.
- Release: repository CI execution and protected review, production environment review, backup/restore and deployment sign-off. No production activation is part of this checkpoint.

Until these controls are independently approved and operationally tested, only synthetic local development can continue. Advanced stages may be built behind local-only gates; none acquires pilot permission from this assessment.
