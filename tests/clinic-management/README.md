# Synthetic partner-clinic operations (priority 5)

This is a **local-only** operational exercise, not production clinic onboarding.
No real partner, licence, staff credential, patient record, email or external
service is used. The clinic registry is exclusively a scope/fixture ledger.
The original tenancy organizations, facilities, memberships, role assignments and
appointment availability remain authoritative; no duplicate clinical system is made.

## Enable and integrate

- Use the same isolated operator tenant and MFA configuration as the operator portal
  (`NELYO_LOCAL_OPERATOR_MFA=1`, a distinct ephemeral operator key and tenant,
  `NELYO_DEPLOYMENT_ENV=local`, disposable loopback PostgreSQL database named
  `nelyohealth_synthetic_*`).
- Apply migration **0034_synthetic_clinic_management**, after the operator
  capability migration. Set `NELYO_LOCAL_CLINIC_MANAGEMENT=1`.
- Register `ClinicManagementController` from
  `apps/api/src/nest/resource/clinic-management.controller.ts` in the existing
  ResourceModule. It injects the existing RESOURCE_DATABASE_POOL.
- Grant `clinics.read` and/or `clinics.manage` through the existing synthetic
  operator capability mechanism. Reads and writes fail closed independently.
  For mutations, a database transaction revalidates and locks the grant,
  account, session and staff assignment. No client-supplied tenant or role.
- Only registry-mapped organizations belonging to the configured operator
  tenant are addressable. No hard-scoped clinician or existing organization
  can be 'adopted' merely by passing its ID.

## API

Every request uses the authenticated, elevated operator session.

| Route | Request / result |
|---|---|
| GET /api/local-clinic-management | Own registry entries: id (canonical organization ID), fixtureCode, state, version |
| GET /api/local-clinic-management/:id | Entry plus facilities, role/membership refs, and availability refs/status |
| POST /api/local-clinic-management | `{ "fixtureCode": "SYN-CLINIC-DEMO1", "facilityCode": "FAC-MAIN" }`; registers pending registry, canonical suspended organization and first facility |
| POST /api/local-clinic-management/:id | Versioned command, described below. Returns updated registry and affected reference/count. |

Commands: send current integer `version`, and exactly the keys listed:
- `{"action":"activate","version":1}`: pending/suspended -> active
- `{"action":"suspend","version":2}`: active -> suspended; closes open slots,
  preserves booked or prior closed slots; revokes active sessions scoped to this clinic. No appointment cancellation or external
  notice is implied.
- `{"action":"add-facility","version":2,"facilityCode":"FAC-NORTH"}`: new facility
  under this clinic, unique fixture code, clinic must be active.
- `{"action":"assign-admin","version":3,"accountId":"<preseeded synthetic account uuid>"}`:
  creates the canonical membership and organization-admin role for a preseeded,
  active, previously unassigned synthetic staff person. No patient accounts,
  self-assignment, clinician qualification, platform-admin grant or invitation.
- `{"action":"suspend-admin","version":4,"assignmentId":"<managed assignment uuid>"}`
  and `reactivate-admin`: changes the managed role and corresponding membership;
  unrelated roles cannot be touched. Suspension revokes only this staff member's clinic-scoped active sessions; personal and other-clinic sessions and accounts themselves remain unchanged.
- `{"action":"open-slot","version":5,"clinicianPersonId":"<approved synthetic clinician person uuid>","startAt":"<future UTC ISO>","endAt":"<future UTC ISO>"}`:
  active clinic, active clinic membership+clinician role, synthetic active account,
  future 15–120 min window within 90 days. Existing open/booked overlapping
  availability is rejected. A canonical availability record plus
  AppointmentSlotOpened outbox event and audit are transactional.
- `{"action":"close-slot","version":6,"slotId":"<canonical slot uuid>"}`: closes
  an OPEN slot scoped to clinic; a booked slot is not modified.

Malformed request -> 400, stale version/state -> 409, scope/capability/unknown
target -> 404 (auth guard handles authentication/primary-session denial).
On successful commands, the version increments. Reload detail after conflicts.
Admission to clinic operations is not a credential approval; the separate
clinician-onboarding lane must grant genuine synthetic clinician membership.
If integrating onto a new partner clinic, scope that clinic through the explicit
clinician-onboarding tenant configuration rather than expanding the auth gate.
Native provider scheduling/appointment operations still need their own canonical
authorization; the clinic lane's advisory overlap lock governs its own writes.

## Verification

Run `pnpm exec vitest run tests/integration/local-clinic-management.spec.ts --maxWorkers=1`
with `NELYO_RUN_DB_INTEGRATION=1` and the local disposable database settings,
after all migrations. The test seeds fresh fixture actors and elevated
sessions, and cleans only its own records. It never sends a real email nor
calls an external provider.

Verified in the pinned local PostgreSQL/PostGIS test run: 7/7 tests (six direct service tests and one actual Nest HTTP test). Includes
concurrent duplicate registration/activation, scoped detail/foreign actor and
target denials, capability revocation and primary authentication denial,
canonical organization/facility and admin-role lifecycle, clinic membership and
availability validation, overlap conflicts, booked-slot preservation,
atomic suspension, scoped session revocation (personal sessions preserved), and 11 committed audited mutations/3 slot outbox events.
Admin UI is in `apps/admin-web/app/operations/clinic-panel.tsx`, imported as `ClinicPanel({canManage})` and routed through the existing operator BFF. It selects clinic detail, registers/activates/suspends clinics, creates facilities, assigns/suspends/reactivates non-clinical admins, and opens/closes clinician slots. Slot entry is WAT (UTC+01:00) explicitly converted to UTC. The HTTP test verified guard denials (no session, primary session, cross-tenant and read-only writes), opaque 404, malformed 400, registration 201, activate/detail 200, no-store and stale 409. The dedicated `node tests/clinic-management/browser.mjs` runner (requires freshly built combined API/admin and migrated disposable synthetic DB; API port 4456, admin 4296, `NELYO_TEST_CHROMIUM` pinned executable) passed actual operator MFA sign-in, registration, activation, facilities, admin assignment/suspension/reactivation, WAT/UTC slot persistence in a Tokyo-timezone browser, slot close, clinic suspension, read-only UI plus forged BFF write denial, and sign-out. Production
clinic licensing/review, real staff credential lifecycle and notifications
remain gated.
