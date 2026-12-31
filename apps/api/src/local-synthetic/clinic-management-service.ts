import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  assignRole,
  createDomainEventEnvelope,
  createFacility,
  createMembership,
  createOrganization,
  getPersonById,
  getUserAccountById,
  insertAvailabilitySlot,
  listFacilitiesForOrganization,
  listMembershipsForPerson,
  runTransactionalCommand,
  transitionSlotStatusIf,
  updateMembershipStatus,
  updateOrganizationStatus,
  updateRoleAssignmentStatus
} from "@nelyohealth/database";
import type { CommandAuditOutcome, TransactionalCommandContext } from "@nelyohealth/database";
import type { ActingContext } from "../acting-context-resolver.js";
import { localOperatorMfaConfig } from "../clinician-mfa-service.js";
import {
  operatorHasCapability,
  operatorHasCapabilityInTransaction
} from "./operator-capabilities.js";
import { localUuid } from "./synthetic-identity-rules.js";

const fixtureCode = /^SYN-CLINIC-[A-Z0-9]{4,16}$/;
const facilityCode = /^FAC-[A-Z0-9]{3,16}$/;
type Registry = {
  id: string;
  fixtureCode: string;
  state: "pending" | "active" | "suspended";
  version: number;
  submittedBy: string | null;
  reviewedAt: Date | null;
};
type Result = Record<string, unknown> | "invalid" | "conflict" | null;
type Tx = TransactionalCommandContext<PoolClient, Record<string, unknown>>;
const clinicColumns =
  'organization_id AS id,fixture_code AS "fixtureCode",state,version,submitted_by_account_id AS "submittedBy",reviewed_at AS "reviewedAt"';
const exactKeys = (body: Record<string, unknown>, keys: string[]) =>
  Object.keys(body).length === keys.length && Object.keys(body).every((k) => keys.includes(k));
const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const validVersion = (value: unknown) =>
  Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) < 2147483647;
const isId = (value: unknown): value is string =>
  typeof value === "string" && localUuid.test(value);
const committed = (result: Record<string, unknown>, safeDetails: Record<string, unknown> = {}) => ({
  result,
  audit: { outcome: "committed", safeDetails }
});
const noop = (result: "conflict" | null, reasonCode: string) => ({
  result,
  audit: { outcome: "noop", safeDetails: { reasonCode } }
});
function validWindow(start: unknown, end: unknown) {
  // Accept unambiguous UTC only; reject past, oversized or far-future windows.
  if (
    typeof start !== "string" ||
    typeof end !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(start) ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(end)
  )
    return null;
  const first = Date.parse(start),
    last = Date.parse(end),
    now = Date.now();
  const interval = last - first;
  if (
    !Number.isFinite(interval) ||
    first <= now ||
    last > now + 90 * 86400000 ||
    interval < 15 * 60000 ||
    interval > 120 * 60000
  )
    return null;
  return { startAt: new Date(first).toISOString(), endAt: new Date(last).toISOString() };
}

/** Dedicated, fail-closed operator lane. Canonical tenancy and appointment records
 * are reused rather than storing a separate shadow clinic or scheduling system.
 * The registry is the independent scope proof: only partner clinics onboarded
 * by this local operator tenant are addressable. No clinical records are read. */
export function createClinicManagementService(pool: Pool) {
  const config =
    process.env.NELYO_LOCAL_CLINIC_MANAGEMENT === "1" ? localOperatorMfaConfig(pool) : null;
  const tenant = config?.tenantId;
  const permitted = async (ctx: ActingContext, capability: "clinics.read" | "clinics.manage") =>
    Boolean(
      tenant &&
      process.env.NELYO_LOCAL_CLINIC_MANAGEMENT === "1" &&
      (await operatorHasCapability(pool, ctx, capability))
    );
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  async function command(
    ctx: ActingContext,
    action: string,
    id: string,
    work: (
      tx: Tx,
      safeContext: {
        requestId: string;
        correlationId: string;
        idempotencyKey: string;
        operationTag: string;
      }
    ) => Promise<{ result: Result; audit: CommandAuditOutcome }>
  ): Promise<Result> {
    const requestId = randomUUID();
    const safeContext = {
      requestId,
      correlationId: requestId,
      idempotencyKey: requestId,
      operationTag: "clinic-" + action
    };
    const { result } = await runTransactionalCommand({
      ...deps,
      command: {
        name: "operations.synthetic-clinic." + action,
        aggregateId: id,
        action,
        actor: {
          accountRef: ctx.identity.accountId,
          personaKind: "staff",
          actorRole: "platform-admin",
          tenantRef: tenant
        },
        safeContext
      },
      work: async (tx) =>
        (await operatorHasCapabilityInTransaction(tx.client, ctx, "clinics.manage"))
          ? work(tx, safeContext)
          : noop(null, "missing-capability")
    });
    return result;
  }
  async function registry(client: PoolClient, id: string, lock = false) {
    const { rows } = await client.query<Registry>(
      "SELECT " +
        clinicColumns +
        " FROM nelyo_tenancy.synthetic_clinic_partner WHERE organization_id=$1 AND operator_tenant_id=$2" +
        (lock ? " FOR UPDATE" : ""),
      [id, tenant]
    );
    return rows[0] ?? null;
  }
  async function bump(client: PoolClient, clinic: Registry, state = clinic.state) {
    const { rows } = await client.query<Registry>(
      "UPDATE nelyo_tenancy.synthetic_clinic_partner SET state=$3,version=version+1,updated_at=NOW() WHERE organization_id=$1 AND operator_tenant_id=$2 AND version=$4 RETURNING " +
        clinicColumns,
      [clinic.id, tenant, state, clinic.version]
    );
    if (!rows[0]) throw new Error("Clinic registry version drift.");
    return rows[0];
  }
  return {
    async list(ctx: ActingContext) {
      if (!(await permitted(ctx, "clinics.read"))) return null;
      return (
        await pool.query<Registry>(
          "SELECT " +
            clinicColumns +
            " FROM nelyo_tenancy.synthetic_clinic_partner WHERE operator_tenant_id=$1 ORDER BY created_at DESC LIMIT 100",
          [tenant]
        )
      ).rows;
    },
    async detail(ctx: ActingContext, id: string) {
      if (!(await permitted(ctx, "clinics.read")) || !isId(id)) return null;
      const client = await pool.connect();
      try {
        const clinic = await registry(client, id);
        if (!clinic) return null;
        const sourceFacilities = await listFacilitiesForOrganization(client, id);
        const reviewStates = await client.query<{ facility_id: string; state: string }>(
          "SELECT facility_id,state FROM nelyo_tenancy.synthetic_clinic_facility_review WHERE organization_id=$1",
          [id]
        );
        const reviewMap = new Map(reviewStates.rows.map((row) => [row.facility_id, row.state]));
        const facilities = sourceFacilities.map((site) => ({
          ...site,
          reviewState: reviewMap.get(site.id) ?? "legacy"
        }));
        // Deliberately project only synthetic membership/role identifiers, not identity details.
        const staff = (
          await client.query(
            'SELECT m.id AS "membershipId",m.person_id AS "personId",m.status AS "membershipStatus",r.id AS "assignmentId",r.role_code AS role,r.status AS "roleStatus",s.role_assignment_id IS NOT NULL AS managed FROM nelyo_tenancy.organization_membership m JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=m.organization_id LEFT JOIN nelyo_tenancy.synthetic_clinic_staff s ON s.role_assignment_id=r.id AND s.organization_id=m.organization_id WHERE m.organization_id=$1 ORDER BY r.created_at LIMIT 100',
            [id]
          )
        ).rows;
        const slots = (
          await client.query(
            'SELECT slot_id AS "slotId",clinician_ref AS "clinicianPersonId",start_at AS "startAt",end_at AS "endAt",status FROM nelyo_appointment.availability_slot WHERE organization_ref=$1 ORDER BY start_at DESC LIMIT 100',
            [id]
          )
        ).rows;
        return { ...clinic, facilities, staff, slots };
      } finally {
        client.release();
      }
    },
    async create(ctx: ActingContext, value: unknown): Promise<Result> {
      if (!(await permitted(ctx, "clinics.manage"))) return null;
      const body = asObject(value);
      if (
        !exactKeys(body, ["fixtureCode", "facilityCode"]) ||
        typeof body.fixtureCode !== "string" ||
        !fixtureCode.test(body.fixtureCode) ||
        typeof body.facilityCode !== "string" ||
        !facilityCode.test(body.facilityCode)
      )
        return "invalid";
      const code = body.fixtureCode,
        facility = body.facilityCode;
      // Lock the owning operator tenant for concurrent fixture registration.
      return command(ctx, "register", tenant!, async ({ client }) => {
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('synthetic-clinic-register'),hashtext($1))",
          [tenant]
        );
        if (
          (
            await client.query(
              "SELECT 1 FROM nelyo_tenancy.synthetic_clinic_partner WHERE operator_tenant_id=$1 AND fixture_code=$2",
              [tenant, code]
            )
          ).rowCount
        )
          return noop("conflict", "fixture-already-registered");
        const org = await createOrganization(client, {
          legalName: "Synthetic " + code,
          displayName: "Synthetic " + code,
          organizationType: "hospital",
          status: "suspended"
        });
        const site = await createFacility(client, {
          organizationId: org.id,
          displayName: "Synthetic " + facility,
          status: "active"
        });
        const row = (
          await client.query<Registry>(
            "INSERT INTO nelyo_tenancy.synthetic_clinic_partner(organization_id,operator_tenant_id,fixture_code,submitted_by_account_id) VALUES($1,$2,$3,$4) RETURNING " +
              clinicColumns,
            [org.id, tenant, code, ctx.identity.accountId]
          )
        ).rows[0];
        return committed(
          { ...row, facilityId: site.id },
          { organizationRef: org.id, facilityRef: site.id }
        );
      });
    },
    async change(ctx: ActingContext, id: string, value: unknown): Promise<Result> {
      if (!(await permitted(ctx, "clinics.manage")) || !isId(id)) return null;
      const body = asObject(value),
        action = body.action;
      if (
        typeof action !== "string" ||
        ![
          "activate",
          "suspend",
          "add-facility",
          "activate-facility",
          "suspend-facility",
          "assign-admin",
          "suspend-admin",
          "reactivate-admin",
          "open-slot",
          "close-slot"
        ].includes(action) ||
        !validVersion(body.version)
      )
        return "invalid";
      const keys: Record<string, string[]> = {
        activate: [],
        suspend: [],
        "add-facility": ["facilityCode"],
        "activate-facility": ["facilityId"],
        "suspend-facility": ["facilityId"],
        "assign-admin": ["accountId"],
        "suspend-admin": ["assignmentId"],
        "reactivate-admin": ["assignmentId"],
        "open-slot": ["clinicianPersonId", "startAt", "endAt"],
        "close-slot": ["slotId"]
      };
      if (!exactKeys(body, ["action", "version", ...keys[action]])) return "invalid";
      if (
        action === "add-facility" &&
        !(typeof body.facilityCode === "string" && facilityCode.test(body.facilityCode))
      )
        return "invalid";
      if (["activate-facility", "suspend-facility"].includes(action) && !isId(body.facilityId))
        return "invalid";
      if (action === "assign-admin" && !isId(body.accountId)) return "invalid";
      if (["suspend-admin", "reactivate-admin"].includes(action) && !isId(body.assignmentId))
        return "invalid";
      if (action === "close-slot" && !isId(body.slotId)) return "invalid";
      const window = action === "open-slot" ? validWindow(body.startAt, body.endAt) : null;
      if (action === "open-slot" && (!isId(body.clinicianPersonId) || !window)) return "invalid";

      return command(ctx, action, id, async ({ client, enqueueDomainEvent }, safeContext) => {
        const clinic = await registry(client, id, true);
        if (!clinic) return noop(null, "not-found");
        if (clinic.version !== body.version) return noop("conflict", "version-conflict");
        if (action === "activate" || action === "suspend") {
          const next = action === "activate" ? "active" : "suspended";
          if (
            (action === "activate" && !["pending", "suspended"].includes(clinic.state)) ||
            (action === "suspend" && clinic.state !== "active")
          )
            return noop("conflict", "state-conflict");
          if (action === "activate" && clinic.state === "pending") {
            if (!clinic.submittedBy || clinic.submittedBy === ctx.identity.accountId)
              return noop("conflict", "independent-review-required");
            await client.query(
              "UPDATE nelyo_tenancy.synthetic_clinic_partner SET reviewed_by_account_id=$2,reviewed_at=NOW() WHERE organization_id=$1",
              [id, ctx.identity.accountId]
            );
          }
          if (!(await updateOrganizationStatus(client, id, next)))
            throw new Error("Clinic organization missing.");
          // Closing only still-open slots is race-safe with canonical booking claims.
          // Booked visits remain untouched for appointment-operations review.
          const closed =
            next === "suspended"
              ? ((
                  await client.query(
                    "UPDATE nelyo_appointment.availability_slot SET status='closed',updated_at=NOW() WHERE organization_ref=$1 AND status='open'",
                    [id]
                  )
                ).rowCount ?? 0)
              : 0;
          // Re-activation must not resurrect older tenant-scoped sessions;
          // personal and other-clinic sessions remain untouched.
          const revoked =
            next === "suspended"
              ? ((
                  await client.query(
                    "UPDATE nelyo_identity.session SET status='revoked',revoked_at=NOW(),updated_at=NOW() WHERE active_tenant_id=$1 AND status='active'",
                    [id]
                  )
                ).rowCount ?? 0)
              : 0;
          const result = await bump(client, clinic, next);
          return committed(
            { ...result, closedSlots: closed, revokedSessions: revoked },
            { organizationRef: id, closedSlots: closed, revokedSessions: revoked }
          );
        }
        if (clinic.state !== "active") return noop("conflict", "clinic-not-active");
        if (
          !(
            await client.query(
              "SELECT id FROM nelyo_tenancy.organization WHERE id=$1 AND status='active' FOR SHARE",
              [id]
            )
          ).rowCount
        )
          return noop("conflict", "clinic-not-active");
        if (action === "add-facility") {
          const name = "Synthetic " + body.facilityCode;
          if (
            (
              await client.query(
                "SELECT 1 FROM nelyo_tenancy.facility WHERE organization_id=$1 AND display_name=$2",
                [id, name]
              )
            ).rowCount
          )
            return noop("conflict", "facility-exists");
          const site = await createFacility(client, {
            organizationId: id,
            displayName: name,
            status: "suspended"
          });
          await client.query(
            "INSERT INTO nelyo_tenancy.synthetic_clinic_facility_review(facility_id,organization_id,submitted_by_account_id) VALUES($1,$2,$3)",
            [site.id, id, ctx.identity.accountId]
          );
          const result = await bump(client, clinic);
          return committed(
            { ...result, facilityId: site.id },
            { organizationRef: id, facilityRef: site.id }
          );
        }
        if (action === "activate-facility" || action === "suspend-facility") {
          const site = await client.query<{
            state: string;
            submitted_by_account_id: string;
            site_status: string;
          }>(
            "SELECT r.state,r.submitted_by_account_id,f.status AS site_status FROM nelyo_tenancy.synthetic_clinic_facility_review r JOIN nelyo_tenancy.facility f ON f.id=r.facility_id AND f.organization_id=r.organization_id WHERE r.facility_id=$1 AND r.organization_id=$2 FOR UPDATE OF r,f",
            [body.facilityId, id]
          );
          const current = site.rows[0];
          if (!current) return noop(null, "facility-not-available");
          const activate = action === "activate-facility";
          if (
            activate &&
            (current.submitted_by_account_id === ctx.identity.accountId ||
              !["pending", "suspended"].includes(current.state) ||
              current.site_status !== "suspended")
          )
            return noop("conflict", "independent-facility-review-required");
          if (!activate && (current.state !== "active" || current.site_status !== "active"))
            return noop("conflict", "facility-state-conflict");
          const next = activate ? "active" : "suspended";
          const changed = await client.query(
            "UPDATE nelyo_tenancy.facility SET status=$3,updated_at=NOW() WHERE id=$1 AND organization_id=$2",
            [body.facilityId, id, next]
          );
          if (changed.rowCount !== 1) throw Error("fixture-facility-missing");
          await client.query(
            "UPDATE nelyo_tenancy.synthetic_clinic_facility_review SET state=$3,reviewed_by_account_id=CASE WHEN $3='active' THEN $4::uuid ELSE reviewed_by_account_id END,reviewed_at=CASE WHEN $3='active' THEN NOW() ELSE reviewed_at END WHERE facility_id=$1 AND organization_id=$2",
            [body.facilityId, id, next, ctx.identity.accountId]
          );
          const result = await bump(client, clinic);
          return committed(
            { ...result, facilityId: body.facilityId, facilityState: next },
            { organizationRef: id, facilityRef: body.facilityId }
          );
        }
        if (action === "assign-admin") {
          if (body.accountId === ctx.identity.accountId) return noop(null, "target-unavailable");
          const account = await getUserAccountById(client, String(body.accountId));
          if (
            !account ||
            account.status !== "active" ||
            !account.loginEmail?.endsWith("@example.invalid")
          )
            return noop(null, "target-unavailable");
          const person = await getPersonById(client, account.personId);
          // A patient account or anyone already in any tenant is not an eligible new
          // staff fixture. Serialize the account so two clinics cannot claim it.
          const eligible = await client.query(
            "SELECT id FROM nelyo_identity.user_account WHERE id=$1 AND NOT patient_self_service AND status='active' FOR UPDATE",
            [account.id]
          );
          if (
            !eligible.rowCount ||
            !person?.displayName.startsWith("Synthetic ") ||
            (await listMembershipsForPerson(client, account.personId)).length
          )
            return noop(null, "target-unavailable");
          const membership = await createMembership(client, {
            organizationId: id,
            personId: account.personId,
            status: "active"
          });
          const role = await assignRole(client, {
            organizationId: id,
            membershipId: membership.id,
            roleCode: "organization-admin"
          });
          await client.query(
            "INSERT INTO nelyo_tenancy.synthetic_clinic_staff(role_assignment_id,organization_id,membership_id) VALUES($1,$2,$3)",
            [role.id, id, membership.id]
          );
          const result = await bump(client, clinic);
          return committed(
            { ...result, membershipId: membership.id, assignmentId: role.id },
            { organizationRef: id, membershipRef: membership.id, assignmentRef: role.id }
          );
        }
        if (action === "suspend-admin" || action === "reactivate-admin") {
          // Resolve and lock the target account first, then membership/role, then
          // its scoped sessions, consistent with staff-authentication lock order.
          const matching = (
            await client.query<{ account_id: string }>(
              "SELECT a.id AS account_id FROM nelyo_tenancy.synthetic_clinic_staff s JOIN nelyo_tenancy.organization_membership m ON m.id=s.membership_id AND m.organization_id=s.organization_id JOIN nelyo_identity.user_account a ON a.person_id=m.person_id WHERE s.organization_id=$1 AND s.role_assignment_id=$2 AND a.login_email LIKE '%@example.invalid' AND NOT a.patient_self_service FOR UPDATE OF a",
              [id, body.assignmentId]
            )
          ).rows[0];
          if (!matching) return noop(null, "target-unavailable");
          const managed = (
            await client.query<{
              membership_id: string;
              status: string;
              membership_status: string;
            }>(
              "SELECT s.membership_id,r.status,m.status AS membership_status FROM nelyo_tenancy.synthetic_clinic_staff s JOIN nelyo_tenancy.role_assignment r ON r.id=s.role_assignment_id AND r.organization_id=s.organization_id AND r.membership_id=s.membership_id JOIN nelyo_tenancy.organization_membership m ON m.id=s.membership_id AND m.organization_id=s.organization_id WHERE s.organization_id=$1 AND s.role_assignment_id=$2 AND r.role_code='organization-admin' FOR UPDATE OF r,m",
              [id, body.assignmentId]
            )
          ).rows[0];
          if (!managed) return noop(null, "target-unavailable");
          const next = action === "suspend-admin" ? "suspended" : "active";
          const expected = next === "active" ? "suspended" : "active";
          if (managed.status !== expected || managed.membership_status !== expected)
            return noop("conflict", "state-conflict");
          // Don't manage memberships which acquired another role through another workflow.
          if (
            (
              await client.query(
                "SELECT 1 FROM nelyo_tenancy.role_assignment WHERE organization_id=$1 AND membership_id=$2 AND id<>$3 AND status<>'revoked'",
                [id, managed.membership_id, body.assignmentId]
              )
            ).rowCount
          )
            return noop("conflict", "membership-has-additional-role");
          await updateRoleAssignmentStatus(client, String(body.assignmentId), next);
          await updateMembershipStatus(client, managed.membership_id, next);
          const revoked =
            next === "suspended"
              ? ((
                  await client.query(
                    "UPDATE nelyo_identity.session SET status='revoked',revoked_at=NOW(),updated_at=NOW() WHERE active_tenant_id=$1 AND user_account_id=$2 AND status='active'",
                    [id, matching.account_id]
                  )
                ).rowCount ?? 0)
              : 0;
          const result = await bump(client, clinic);
          return committed(
            { ...result, assignmentId: body.assignmentId, revokedSessions: revoked },
            { organizationRef: id, assignmentRef: body.assignmentId, revokedSessions: revoked }
          );
        }
        if (action === "open-slot" && window) {
          const clinician = String(body.clinicianPersonId);
          const clinicianAccount = await client.query(
            "SELECT a.id FROM nelyo_identity.user_account a JOIN nelyo_identity.person p ON p.id=a.person_id WHERE a.person_id=$1 AND a.status='active' AND NOT a.patient_self_service AND a.login_email LIKE '%@example.invalid' AND p.display_name LIKE 'Synthetic %' FOR UPDATE OF a",
            [clinician]
          );
          if (!clinicianAccount.rowCount) return noop(null, "target-unavailable");
          // Membership lock is shared with clinician suspension. Validate a real
          // active clinician role and an active synthetic account in this exact clinic.
          const membership = await client.query(
            "SELECT m.id FROM nelyo_tenancy.organization_membership m JOIN nelyo_tenancy.role_assignment r ON r.organization_id=m.organization_id AND r.membership_id=m.id WHERE m.organization_id=$1 AND m.person_id=$2 AND m.status='active' AND r.role_code='clinician' AND r.status='active' FOR UPDATE OF m,r",
            [id, clinician]
          );
          if (!membership.rowCount) return noop(null, "target-unavailable");
          // Serialize clinician scheduling across managed clinics. This checks overlap
          // without exposing any other-clinic slot details.
          await client.query(
            "SELECT pg_advisory_xact_lock(hashtext('synthetic-clinic-slot'),hashtext($1))",
            [clinician]
          );
          if (
            (
              await client.query(
                "SELECT 1 FROM nelyo_appointment.availability_slot WHERE clinician_ref=$1 AND status IN ('open','booked') AND start_at<$3 AND end_at>$2 LIMIT 1",
                [clinician, window.startAt, window.endAt]
              )
            ).rowCount
          )
            return noop("conflict", "overlapping-slot");
          const slotId = randomUUID(),
            now = new Date().toISOString();
          await insertAvailabilitySlot(client, {
            slotId,
            clinicianRef: clinician,
            organizationRef: id,
            ...window,
            createdAt: now,
            updatedAt: now
          });
          await enqueueDomainEvent(
            createDomainEventEnvelope({
              eventType: "AppointmentSlotOpened",
              aggregateId: slotId,
              safeContext,
              payload: { slotRef: slotId, clinicianRef: clinician, organizationRef: id, ...window }
            })
          );
          const result = await bump(client, clinic);
          return committed({ ...result, slotId }, { organizationRef: id, slotRef: slotId });
        }
        if (action === "close-slot") {
          const slot = await client.query<{ status: string }>(
            "SELECT status FROM nelyo_appointment.availability_slot WHERE organization_ref=$1 AND slot_id=$2 FOR UPDATE",
            [id, body.slotId]
          );
          if (!slot.rowCount) return noop(null, "target-unavailable");
          if (
            slot.rows[0].status !== "open" ||
            !(await transitionSlotStatusIf(client, {
              slotId: String(body.slotId),
              organizationRef: id,
              expected: "open",
              next: "closed",
              updatedAt: new Date().toISOString()
            }))
          )
            return noop("conflict", "slot-not-open");
          const result = await bump(client, clinic);
          return committed(
            { ...result, slotId: body.slotId },
            { organizationRef: id, slotRef: body.slotId }
          );
        }
        return noop("conflict", "unsupported-action");
      });
    }
  };
}
