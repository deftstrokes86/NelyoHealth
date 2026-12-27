import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  requiresPatientIdentityReview,
  runTransactionalCommand,
  type AppointmentStatus,
  type CommandActor,
  type CommandAuditOutcome
} from "@nelyohealth/database";
import {
  cancelAppointment,
  createPgAppointmentServiceDeps,
  rescheduleAppointment,
  transitionAppointmentStatus,
  type AppointmentSafeContext,
  type AppointmentWriteAccessContext
} from "../appointment-service.js";
import type { ActingContext } from "../acting-context-resolver.js";
import {
  operatorHasCapability,
  operatorHasCapabilityInTransaction
} from "./operator-capabilities.js";
import { localUuid } from "./synthetic-identity-rules.js";

const actionableStatuses = ["requested", "confirmed"] as const;
const isUpcoming = (start: Date) => start.getTime() > Date.now();
const exceptionReasons = ["booking-handoff", "schedule-review", "missed-visit-follow-up"] as const;
type ExceptionReason = (typeof exceptionReasons)[number];
type ScheduleRow = {
  appointment_id: string;
  scheduled_start: Date;
  scheduled_end: Date;
  status: AppointmentStatus;
};
type ScopedAppointmentRow = ScheduleRow & { clinician_ref: string };
type SlotRow = { slot_id: string; start_at: Date; end_at: Date };
type BookingRow = ScheduleRow & {
  organization_ref: string;
  exception_id: string | null;
  exception_state: string | null;
};

const resultRow = (row: ScheduleRow) => ({
  appointmentId: row.appointment_id,
  startsAt: row.scheduled_start.toISOString(),
  endsAt: row.scheduled_end.toISOString(),
  status: row.status,
  timeZone: "Africa/Lagos" as const
});
const validStatus = (status: string) => (actionableStatuses as readonly string[]).includes(status);

/** A further local-only rehearsal gate, never staging or production. */
export function localAppointmentCareTenant(
  env: NodeJS.ProcessEnv,
  options: Pick<Pool["options"], "host" | "database" | "ssl">
): string | null {
  const tenant = env.NELYO_LOCAL_CARE_JOURNEY_TENANT;
  return env.NELYO_DEPLOYMENT_ENV === "local" &&
    !env.RENDER &&
    options.host === "127.0.0.1" &&
    !options.ssl &&
    [undefined, "127.0.0.1", "::1"].includes(env.HOST) &&
    /^nelyohealth_synthetic_[a-z0-9_]+$/.test(options.database ?? "") &&
    typeof tenant === "string" &&
    localUuid.test(tenant)
    ? tenant
    : null;
}

export function createAppointmentOperationsService(pool: Pool) {
  const deps = createPgAppointmentServiceDeps(pool);
  const getCareTenant = () => localAppointmentCareTenant(process.env, pool.options);
  async function read<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      return await fn(client);
    } finally {
      client.release();
    }
  }
  function personalScope(ctx: ActingContext) {
    const tenant = getCareTenant();
    return tenant &&
      ctx.workspace === "personal" &&
      ctx.sessionStatus === "active" &&
      ctx.persona.actorRole === "patient" &&
      ctx.activeTenantId === null
      ? { organizationRef: tenant, patientRef: ctx.identity.personId }
      : null;
  }
  function clinicianScope(ctx: ActingContext) {
    const tenant = getCareTenant();
    return tenant &&
      process.env.NELYO_CLINICIAN_MFA_ENABLED === "1" &&
      ctx.workspace === "organization" &&
      ctx.activeTenantValid &&
      ctx.activeTenantId === tenant &&
      ctx.sessionStatus === "active" &&
      ctx.authLevel === "elevated" &&
      ctx.persona.actorRoles.includes("clinician")
      ? { organizationRef: tenant, clinicianRef: ctx.identity.personId }
      : null;
  }
  const actor = (
    ctx: ActingContext,
    role: "patient" | "clinician" | "platform-admin"
  ): CommandActor => ({
    accountRef: ctx.identity.accountId,
    personaKind: ctx.persona.kind,
    actorRole: role,
    tenantRef: ctx.activeTenantId
  });
  const access = (
    ctx: ActingContext,
    role: "patient" | "clinician"
  ): AppointmentWriteAccessContext => ({
    decisionRequestId: randomUUID(),
    actorId: ctx.identity.accountId,
    actorRole: role,
    actorType: role,
    purpose: "care-delivery",
    requiresRelationship: false,
    relationshipType: "none",
    requestedConsentDomains: [],
    sessionStatus: ctx.sessionStatus,
    sameTenant: true,
    emergencyStatus: "none",
    activeEncounter: false,
    evaluatedAt: new Date().toISOString()
  });
  const safeContext = (operation: string): AppointmentSafeContext => {
    const id = randomUUID();
    return { requestId: id, correlationId: id, idempotencyKey: id, operationTag: operation };
  };

  return {
    async patientAppointments(ctx: ActingContext) {
      const scope = personalScope(ctx);
      if (!scope) return null;
      return read(async (client) => {
        const restricted = await requiresPatientIdentityReview(client, ctx.identity.accountId);
        const { rows } = await client.query<ScheduleRow>(
          `SELECT appointment_id,scheduled_start,scheduled_end,status FROM nelyo_appointment.appointment
          WHERE organization_ref=$1 AND patient_ref=$2
          ORDER BY scheduled_start DESC,appointment_id LIMIT 100`,
          [scope.organizationRef, scope.patientRef]
        );
        return rows.map((row) => ({
          ...resultRow(row),
          canCancel: validStatus(row.status) && isUpcoming(row.scheduled_start),
          canReschedule: !restricted && validStatus(row.status) && isUpcoming(row.scheduled_start)
        }));
      });
    },
    async replacementSlots(ctx: ActingContext, appointmentId: string) {
      const scope = personalScope(ctx);
      if (!scope || !localUuid.test(appointmentId)) return null;
      return read(async (client) => {
        const { rows } = await client.query<ScopedAppointmentRow>(
          `SELECT appointment_id,scheduled_start,scheduled_end,status,clinician_ref
          FROM nelyo_appointment.appointment WHERE appointment_id=$1 AND organization_ref=$2 AND patient_ref=$3`,
          [appointmentId, scope.organizationRef, scope.patientRef]
        );
        const current = rows[0];
        if (!current) return null;
        if (
          (await requiresPatientIdentityReview(client, ctx.identity.accountId)) ||
          !validStatus(current.status) ||
          !isUpcoming(current.scheduled_start)
        )
          return "conflict" as const;
        const slots = await client.query<SlotRow>(
          `SELECT s.slot_id,s.start_at,s.end_at FROM nelyo_appointment.availability_slot s
            WHERE s.organization_ref=$1 AND s.clinician_ref=$2 AND s.status='open' AND s.start_at>NOW()
            AND EXISTS(SELECT 1 FROM nelyo_tenancy.organization_membership m
              JOIN nelyo_tenancy.organization o ON o.id=m.organization_id
              JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=o.id
              JOIN nelyo_identity.user_account a ON a.person_id=m.person_id
              WHERE o.id=s.organization_ref AND m.person_id=s.clinician_ref AND o.status='active'
                AND m.status='active' AND a.status='active' AND r.status='active' AND r.role_code='clinician'
                AND r.facility_id IS NULL)
            ORDER BY s.start_at,s.slot_id LIMIT 25`,
          [scope.organizationRef, current.clinician_ref]
        );
        return slots.rows.map((row) => ({
          slotId: row.slot_id,
          startsAt: row.start_at.toISOString(),
          endsAt: row.end_at.toISOString(),
          timeZone: "Africa/Lagos" as const
        }));
      });
    },
    async reschedule(ctx: ActingContext, appointmentId: string, body: unknown) {
      const scope = personalScope(ctx);
      if (!scope || !localUuid.test(appointmentId)) return null;
      const input = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
      if (
        Object.keys(input).length !== 1 ||
        typeof input.newSlotId !== "string" ||
        !localUuid.test(input.newSlotId)
      )
        return "invalid" as const;
      // Identity review is a prerequisite for a new choice of care slot. A
      // patient who loses verification retains the right to cancel their booking.
      if (await read((client) => requiresPatientIdentityReview(client, ctx.identity.accountId)))
        return null;
      const outcome = await rescheduleAppointment(deps, {
        appointmentId,
        newSlotId: input.newSlotId,
        localPatientScope: scope,
        subjectPersonRef: scope.patientRef,
        actor: actor(ctx, "patient"),
        access: access(ctx, "patient"),
        safeContext: safeContext("appointment.local-operations.reschedule")
      });
      if (outcome.status === "rescheduled")
        return { appointmentId, status: "rescheduled" as const };
      return outcome.status === "slot-unavailable" ? ("conflict" as const) : null;
    },
    async cancel(ctx: ActingContext, appointmentId: string, body: unknown) {
      const scope = personalScope(ctx);
      if (!scope || !localUuid.test(appointmentId)) return null;
      const input = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
      if (Object.keys(input).length !== 0) return "invalid" as const;
      const outcome = await cancelAppointment(deps, {
        appointmentId,
        cancellationReasonCode: "patient-request",
        localPatientScope: scope,
        subjectPersonRef: scope.patientRef,
        actor: actor(ctx, "patient"),
        access: access(ctx, "patient"),
        safeContext: safeContext("appointment.local-operations.cancel")
      });
      if (outcome.status === "cancelled") return { appointmentId, status: "cancelled" as const };
      return outcome.status === "not-cancellable" ? ("conflict" as const) : null;
    },
    async clinicianAppointments(ctx: ActingContext) {
      const scope = clinicianScope(ctx);
      if (!scope) return null;
      const { rows } = await pool.query<ScheduleRow & { has_visit: boolean }>(
        `SELECT a.appointment_id,a.scheduled_start,a.scheduled_end,a.status,
          EXISTS(SELECT 1 FROM nelyo_consultation.consultation c WHERE c.appointment_ref=a.appointment_id) AS has_visit
          FROM nelyo_appointment.appointment a WHERE a.organization_ref=$1 AND a.clinician_ref=$2
          ORDER BY a.scheduled_start DESC,a.appointment_id LIMIT 100`,
        [scope.organizationRef, scope.clinicianRef]
      );
      return rows.map((row) => ({
        ...resultRow(row),
        noShowWindowOpen:
          row.status === "confirmed" && row.scheduled_end.getTime() <= Date.now() && !row.has_visit
      }));
    },
    async noShow(ctx: ActingContext, appointmentId: string, body: unknown) {
      const scope = clinicianScope(ctx);
      if (!scope || !localUuid.test(appointmentId)) return null;
      const input = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
      if (Object.keys(input).length !== 0) return "invalid" as const;
      const outcome = await transitionAppointmentStatus(deps, {
        appointmentId,
        toStatus: "no-show",
        assignedNoShowScope: scope,
        actor: actor(ctx, "clinician"),
        access: access(ctx, "clinician"),
        safeContext: safeContext("appointment.local-operations.no-show")
      });
      if (outcome.status === "transitioned") return { appointmentId, status: "no-show" as const };
      return outcome.status === "invalid-transition" ? ("conflict" as const) : null;
    },
    async operatorOverview(ctx: ActingContext) {
      if (!(await operatorHasCapability(pool, ctx, "appointments.read"))) return null;
      return read(async (client) => {
        await client.query("BEGIN");
        try {
          if (!(await operatorHasCapabilityInTransaction(client, ctx, "appointments.read"))) {
            await client.query("ROLLBACK");
            return null;
          }
          // Only operational metadata; do not load reason-for-visit, identity,
          // clinical notes, consultation or consent values in this operator lane.
          // The only cross-tenant rows allowed are the explicitly configured
          // care pilot and partner clinics registered to this operator tenant.
          // Lock the registry relationship for a coherent permission snapshot.
          const registered = await client.query<{ organization_id: string }>(
            "SELECT organization_id FROM nelyo_tenancy.synthetic_clinic_partner WHERE operator_tenant_id=$1 FOR SHARE",
            [ctx.activeTenantId]
          );
          const scope = [
            ...new Set(
              [
                ctx.activeTenantId!,
                getCareTenant(),
                ...registered.rows.map((r) => r.organization_id)
              ].filter((v): v is string => v !== null)
            )
          ];
          const counts = await client.query<{ status: AppointmentStatus; count: number }>(
            "SELECT status,COUNT(*)::int AS count FROM nelyo_appointment.appointment WHERE organization_ref=ANY($1::uuid[]) GROUP BY status ORDER BY status",
            [scope]
          );
          const recent = await client.query<BookingRow>(
            `SELECT a.appointment_id,a.organization_ref,a.scheduled_start,a.scheduled_end,a.status,
              x.exception_id,e.state AS exception_state
            FROM nelyo_appointment.appointment a
            LEFT JOIN LATERAL (
              SELECT exception_id FROM nelyo_foundation.synthetic_appointment_exception
              WHERE tenant_id=$2 AND appointment_ref=a.appointment_id AND appointment_organization_ref=a.organization_ref
              ORDER BY created_at DESC,exception_id LIMIT 1
            ) x ON TRUE
            LEFT JOIN nelyo_foundation.synthetic_operator_exception e ON e.id=x.exception_id AND e.tenant_id=$2
            WHERE a.organization_ref=ANY($1::uuid[]) ORDER BY a.scheduled_start DESC,a.appointment_id LIMIT 100`,
            [scope, ctx.activeTenantId]
          );
          await client.query("COMMIT");
          return {
            counts: counts.rows,
            appointments: recent.rows.map((row) => ({
              ...resultRow(row),
              organizationRef: row.organization_ref,
              exceptionId: row.exception_id,
              exceptionState: row.exception_state
            }))
          };
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        }
      });
    },
    async raiseException(ctx: ActingContext, appointmentId: string, body: unknown) {
      if (
        !localUuid.test(appointmentId) ||
        !(await operatorHasCapability(pool, ctx, "appointments.manage"))
      )
        return null;
      const input = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
      if (
        Object.keys(input).length !== 1 ||
        typeof input.reason !== "string" ||
        !(exceptionReasons as readonly string[]).includes(input.reason)
      )
        return "invalid" as const;
      const reason = input.reason as ExceptionReason;
      const id = randomUUID();
      const tenant = ctx.activeTenantId!;
      const { result } = await runTransactionalCommand({
        ...deps,
        command: {
          name: "operations.synthetic-appointment-exception.raise",
          aggregateId: appointmentId,
          action: "raise",
          actor: actor(ctx, "platform-admin"),
          safeContext: safeContext("operations.synthetic-appointment-exception.raise")
        },
        work: async ({
          client
        }): Promise<{
          result: null | "conflict" | { exceptionId: string; state: string };
          audit: CommandAuditOutcome;
        }> => {
          const noop = <T>(result: T) => ({
            result,
            audit: { outcome: "noop" as const, safeDetails: { appointmentRef: appointmentId } }
          });
          if (!(await operatorHasCapabilityInTransaction(client, ctx, "appointments.manage")))
            return noop(null);
          const registered = await client.query<{ organization_id: string }>(
            "SELECT organization_id FROM nelyo_tenancy.synthetic_clinic_partner WHERE operator_tenant_id=$1 FOR SHARE",
            [tenant]
          );
          const scope = [
            ...new Set(
              [tenant, getCareTenant(), ...registered.rows.map((r) => r.organization_id)].filter(
                (v): v is string => v !== null
              )
            )
          ];
          const owned = await client.query<{ status: AppointmentStatus; organization_ref: string }>(
            "SELECT status,organization_ref FROM nelyo_appointment.appointment WHERE appointment_id=$1 AND organization_ref=ANY($2::uuid[]) FOR UPDATE",
            [appointmentId, scope]
          );
          if (!owned.rowCount) return noop(null);
          const status = owned.rows[0]!.status;
          const organization = owned.rows[0]!.organization_ref;
          if (
            (reason === "missed-visit-follow-up" && status !== "no-show") ||
            (reason !== "missed-visit-follow-up" && !validStatus(status))
          )
            return noop("conflict" as const);
          const existing = await client.query<{ exception_id: string; state: string }>(
            `SELECT x.exception_id,e.state FROM nelyo_foundation.synthetic_appointment_exception x
              JOIN nelyo_foundation.synthetic_operator_exception e ON e.id=x.exception_id AND e.tenant_id=x.tenant_id
              WHERE x.tenant_id=$1 AND x.appointment_ref=$2 AND x.reason_code=$3 AND x.appointment_organization_ref=$4`,
            [tenant, appointmentId, reason, organization]
          );
          if (existing.rowCount)
            return noop({
              exceptionId: existing.rows[0]!.exception_id,
              state: existing.rows[0]!.state
            });
          await client.query(
            "INSERT INTO nelyo_foundation.synthetic_operator_exception(id,tenant_id,kind) VALUES($1,$2,'booking-handoff')",
            [id, tenant]
          );
          await client.query(
            "INSERT INTO nelyo_foundation.synthetic_appointment_exception(exception_id,tenant_id,appointment_ref,reason_code,appointment_organization_ref) VALUES($1,$2,$3,$4,$5)",
            [id, tenant, appointmentId, reason, organization]
          );
          return {
            result: { exceptionId: id, state: "open" },
            audit: {
              outcome: "committed" as const,
              safeDetails: { appointmentRef: appointmentId, exceptionRef: id, reasonCode: reason }
            }
          };
        }
      });
      return result;
    }
  };
}
export type AppointmentOperationsService = ReturnType<typeof createAppointmentOperationsService>;
