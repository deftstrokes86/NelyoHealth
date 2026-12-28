# Stage 2: prescription fulfilment and shared provider location services

Local synthetic development only. No production prescription, payment or
transport activation. The original approved provider-disclosure invariant
remains intact; four-kilometre matching is server-side.

## Priority sequence and acceptance
1. Clinician issues and signs an authorized prescription in an active encounter; immutable version, cancellation and expiry guard.
2. Patient sees their prescription and authorizes purpose-limited location search; no location is required to read the prescription.
3. Verified pharmacy and responsible professional eligibility, branch-scoped inventory management including exact medicine/strength/form, count, price, freshness and audit.
4. PostGIS 4,000 m exact in-stock matching, price comparison, no-match, no unauthorized branch details; no automatic widening.
5. Opaque expiring offer, conditional reservation, same-prescription and last-unit race tests, cancellation/expiry stock recovery.
6. Pharmacy accepts/clarifies or rejects prescription; partial availability, substitution only through approved professional workflow; no silent change.
7. Order-specific synthetic payment/confirmation and authorized detail release; refunds and rejection reconcile with inventory and financial ledger.
8. Pickup or delivery selection, approved delivery-capable service deep-link adapter (Uber/Bolt/inDrive candidates, not promised integrations), explicitly authorized destination disclosure only.
9. Pharmacist release to patient/authorized courier, one-time pickup evidence, dispatch confirmation, no premature completion or disclosure of diagnosis/medication to courier.
10. Patient receipt, failure/return/escalation, audit and care-history projection; full patient/pharmacist/clinician integration and responsive/mobile acceptance.

Location foundation is shared with labs, hospitals, clinics and home-care
provider discovery; exact disclosure rules and consent differ by journey.
Production requires approved transport restrictions and policies, real partner
capability verification, credential verification and privacy/clinical review.

## Acceptance discipline for every roadmap stage

Do not call a stage complete on happy-path success. Test explicit actor and
tenant/subject isolation, authorization revoked after initial read, concurrent
or replayed commands, stale version/state, expiry, cancellation, invalid
inputs, retries, interrupted journeys, failure and compensation routing,
responsive accessibility, data minimization and no secret/clinical leakage.
Record each passed, failed or untested case with evidence and residual gates.
For pharmacy: exact SKU/quantity, 3,999/4,001 m boundary, stale stock/price,
last-unit race, expired/cancelled prescription, wrong branch, premature/double
dispense, rejected/clarification order, unreleased proof, handoff replay,
receipt before handoff and delivery failure/reconciliation. No live vendor
assumptions or policy approval inferred from a synthetic test.

## Multi-branch chain and staff lifecycle

One pharmacy organization owns many separately verified facilities. Head office
has a scoped MFA administrator account, consolidated non-clinical stock and
order-count oversight, and the ability to request new facility verification.
The pharmacy administrator cannot verify their own staff credentials or branch
premises, nor read clinical prescription details without a professional
assignment. A verified independent pharmacy is the same model with one branch.

Only separately reviewed, MFA-ready pharmacist candidates can be assigned;
branch access can be added or removed, and an employment termination revokes
only the employer's role assignments, membership, sessions, pending challenges,
and factor. It leaves the personal account and unrelated sessions intact.
Active orders formerly assigned to the departed pharmacist return to the same
branch's authorized queue, keeping audit and clinical history. A branch with no
current verified pharmacist is excluded from new offers, reservations and
simulated payment. Re-employment requires separately approved credential and
factor provisioning. The current local authentication rehearsal uses a single
configured pharmacy tenant with multiple branches; production multi-tenant
factor enrollment and credential review remain separate gates.

## Delivery provider eligibility (reviewed 2026-12-28)

No external URL, rider dispatch, or medicine delivery is activated.
[InDrive Nigeria courier](https://couriers.indrive.com/en-ng) excludes medicines.
[Bolt Nigeria customer terms](https://bolt.eu/en-ng/legal/rides/tnc-services-customer/)
restrict drugs, medicines and medical equipment.
[Uber general Courier guidance](https://help.uber.com/en/riders/article/faq-per-uber-courier?nodeId=b40b5f33-6503-4c1a-ac4e-83e1969e0626)
has a pharmacy/healthcare-facility exception, but the
[Nigeria service page](https://www.uber.com/ng/en/item-delivery/) does not establish
approval for the NelyoHealth pharmacy workflow. Confirm Nigerian availability,
contractual permission, permitted medication classes, patient-data protection,
authorized transport and proof/failed-delivery procedures before enabling any
provider. Use authorized pharmacy pickup or a specifically approved medicine
courier if no eligible delivery partner exists.

## Non-clinical pharmacy operations staff

A separate branch-scoped role and MFA workspace manages inventory and
commercial order coordination. A head-office administrator assigns only the
role independently approved for the staff candidate; an operations staff
credential does not represent pharmacist licensure. Operations staff cannot
read prescription instructions, prescribe, accept/reject/clarify prescriptions
or authorize fulfilment. A verified pharmacist must authorize the exact paid
order and quantity; the server rechecks that professional's current role and
credential and the authorization freshness before recording any delegated
preparation. The professional authorizer, actual fulfiller and handoff actor
are distinct persisted references; the canonical clinical dispense records the
authorizing pharmacist. The local demo permits only fictional medication and
proof. Actual technician/assistant delegation is gated by applicable law,
regulatory approval, licensed supervision and approved pharmacy procedures.

Every user-facing capability requires an adjoining functional screen or
explicitly documented API-only justification, including error, empty,
permission-denied, stale, recovery and completion states. Responsive web and
native-device screen coverage are recorded separately.

## Advanced inventory controls (synthetic local rehearsal)

Inventory is lot-based rather than a quantity counter. Each positive opening
balance needs a fictional lot code and expiry; existing untraceable balances
are retained in quarantine. Further receipts require an active branch supplier
record and a current inventory version. A price edit cannot rewrite physical
counts or refresh old stock observations. Availability is the sum of
unreserved, unexpired, non-quarantined, recently observed lots. Reservations
allocate earliest-expiring eligible lots and record exact batch allocations;
release and dispensing settle those same allocations atomically. A lot that
expires or is quarantined after reservation blocks further paid fulfilment;
the order remains an explicit reconciliation exception, never silently
dispensed or released after payment.

The inventory screen includes lot register, supplier directory and
deactivation, receiving, adjustable low-stock threshold, near-expiry and stale
observation indicators, quarantine, branch transfers, physical count and
reconciliation, and the movement ledger. Branch transfers are constrained to
the same organization and exact SKU/strength/form, use dispatch and separate
receipt acknowledgement, and support recorded physical returns. No real
supplier is contacted, no procurement or payment is initiated. Discrepant
stocktakes require a separate authorized pharmacist to approve; stale counts
cannot overwrite intervening movements, and reserved quantities are protected.
Exact counts can refresh observations without changing stock. A standalone
pharmacy uses all inventory functions without interbranch transfers.

## Pharmacy web UX refinement

The pharmacist, operations and owner consoles now have distinct headings,
role-safe branch context, priority metrics and focused work-area navigation.
The inventory view provides searchable/sortable catalog and batch lists,
health filters, supplier status, transfer and stocktake filters, guided
receiving and reconciliation forms, empty/error/success feedback and an
immutable movement ledger. Bulk reorder thresholds and quarantine require an
explicit separate confirmation and exact selection-version snapshot; the
server applies at most 50 branch-scoped entries atomically or rejects all.
A stale selection must be cleared and selected again. Branch switches clear
prior state and stale asynchronous results cannot overwrite the new branch.
The patient view includes guided search/review/receive steps, offer sorting
and pickup/delivery filter, per-order progress, isolated delivery selection
and pickup proof, and reservation history. Web screen coverage is distinct
from native support. Search and sort operate over bounded loaded results
until server-side pagination and high-volume catalog acceptance are
implemented; no real provider operation is activated.
