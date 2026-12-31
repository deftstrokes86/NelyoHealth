# Stage 30 — local cross-role acceptance and development handoff

**Technical verdict:** the defined synthetic regression, five responsive role journeys and recovery evidence passed. **Operational verdict: PILOT-NO-GO.** This checkpoint is not clinical validation, legal approval, production launch, paid-pilot permission or proof of complete feature parity against the 30-stage roadmap.

## Roadmap coverage

- Stages 1–2: foundation, patient/clinician/clinic workflows, pharmacy/prescription/inventory foundations (previously published on main).
- 3–5: diagnostic order/results, referral and emergency separation, family-sponsored care/funding workflows.
- 6–10: independent provider and facility review, synthetic finance ledger/refunds, longitudinal clinical history and consent, security gates, combined acceptance.
- 11–15: operator case ownership and escalation, pilot-readiness review, relationship-based authority, appointment-only caregiver coordination, dormant home-care logistics.
- 16–20: pharmacy stock reconciliation and holds, specimen identity and critical-result release hold, clinic-site review, dormant HMO coverage and employer benefit ledger.
- 21–25: dormant public programme scope, dispute settlement hold, signed fixture partner event receipt ordering, bounded AI governance, dormant privacy rights review.
- 26–30: caregiver accessibility and explicit WAT, concurrent telemetry isolation, disposable PostgreSQL recovery, approval-evidence metadata review, final cross-role acceptance.

Each is a bounded development checkpoint, with production integrations, clinical authority, policy and human acceptance separately gated. See the corresponding stage engineering notes for precise scope and omissions.

## User-facing surface count

Compared with the verified stage-two main checkpoint, the code adds nine dedicated web routes: patient diagnostics, referrals, family funding, clinical records and care coordination; provider diagnostics, diagnostics management, referrals and clinical records. Five pre-existing routed screens were expanded (admin operations, patient dashboard and clinician onboarding, provider home and schedule). The total checked-in Next.js page-route count rose from 66 to 75 across public website and portal apps (patient 60, provider 12, admin 2, organization 1). This is not a count of mobile-native screens, dialogs, conditional states or backend-only features.

## Final evidence

- Fresh disposable PostgreSQL/PostGIS: 63 migrations applied; full rerun **239/239 integration tests across 54 files**, including opt-in local notifications; zero failures and skips.
- Base and focused tests: 318/318 unit tests (41 files), 38/38 additional local rule/workflow tests (14 files, reported separately to avoid claiming a unique total), 7/7 contract tests; nine existing governance/recovery/assurance tests plus two fail-closed evidence-gate tests.
- Initial integration run had two real test failures; both were reproduced against a shared synthetic outbox backlog. The test-only fixture isolation repair passed five focused scenarios and preserved unrelated pending records. See the separate repair note. The entire suite was rerun on a fresh DB; neither failure was skipped and production FIFO dispatch was not modified.
- API/database and patient/provider/admin browser builds passed; package type-checks and authorization coverage, outbox, patient portal, projection, tenant-scope, registry and secret-pattern gates passed. All five contract mirror exemptions are still governed rather than dismissed. An additional repository-wide TypeScript check initially found fixture environment literals missing the Next.js-augmented NODE_ENV field; five test files were corrected, 16 focused checks passed again, and the repository-wide check subsequently exited zero.
- Actual browser rehearsals on the integrated application: caregiver (revoking consent/relationship, appointment-only projection, WAT and mobile), laboratory (specimen and critical fixture hold), clinical records (signed corrections and revocation), finance (exact capture, partial refunds, reconciliation/dispute, independent review), operator (MFA, handoff and audit). Desktop/tablet/mobile where supported by each harness. Test-only acceptance changes did not alter the application sources used by these builds.
- Actual custom PostgreSQL dump and restore reconciled migration identifiers/checksums, all three fictional marker rows and 120 Nelyo tables in a new disposable target.
- Graphify refreshed a code-only AST map (446 source/check files, 3,900 nodes and 9,720 edges). It supported focused navigation; no token-saving number or exhaustive dependency analysis is claimed.

The read-only evidence check requires passing counts, no failed/skipped test summary, recovery evidence, and the five named browser logs. It correctly rejected the initial failing run and accepted the final one. See [machine-readable summary](./local-stage-30-acceptance-summary.json). Its passing result explicitly retains PILOT-NO-GO and does not authorize merging protected main.

## Remaining gates

- Main review and CI: publish the verified cumulative branch through protected GitHub review. A prior GitHub Foundation CI run failed before executing visible steps; logs were unavailable. Local evidence does not substitute for successful cloud CI or required review; no protection was disabled.
- Reconcile historical approval/stop registers with current named domain owners. Stage 12 still tracked 11 partial, approval-gated or open cross-workflow controls; Stage 29 historical inventory had 38 rows, 37 marked pilot-blocking and no approval evidence supplied. These counts are not a claim of unique current legal obligations.
- Real identity/credentials and provider/partner agreements, regulated clinical scope, Nigeria-specific legal/privacy review, emergency/critical-result protocols, data handling and human consent, live payment/settlement/refunds and external communication/provider connections.
- Real operational pilot with training, staffing, devices, performance, accessibility/localization, live dependency failure, backup retention/disaster recovery, and independently approved stop/rollback conditions.

All work and fixtures are synthetic/local. No real patients, financial funds, external callbacks, production systems or partner communications were activated.

## Screen-completion follow-up

The original design file enumerates 200 screen-level requirements across 14 role groups. The 67-definition pre-existing patient preview catalog (54 preview-only) is not working-screen completion. See the [conservative 200-ID coverage inventory](./local-stage-30-screen-coverage-inventory.csv) and [new 24-priority workflow-first UI/UX roadmap](./screen-completion-priorities.md). The historical 200-ID list is an auxiliary reference only; the new independent workflow inventory derives 149 screen families and 797 named view/action/state requirements across all 30 personas, 30 technical stages, 25 state machines, 20 journeys and 54 exception cases. Every user-facing feature must have its adjoining screens, states, navigation, authorization and real-browser proof before it is called complete. The technical acceptance above is not whole-product delivery.
