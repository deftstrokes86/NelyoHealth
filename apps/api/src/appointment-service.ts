import { localIntakeScope, intakeAllowsBooking } from "./local-synthetic/patient-intake-rules.js";
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  createDomainEventEnvelope,
  insertAppointment,
  insertAvailabilitySlot,
  listPatientAppointments,
  loadAppointment,
  loadAvailabilitySlot,
  loadConsentRecordByPatientOrg,
  requiresPatientIdentityReview,
  runTransactionalCommand,
  setAppointmentSchedule,
  setAppointmentStatus,
  transitionSlotStatusIf,
  type AppointmentStatus,
  type AuditSink,
  type CommandActor,
  type CommandAuditOutcome,
  type PersistedAppointment
} from "@nelyohealth/database";
import {
  composeResourceAccessDecision,
  type ResolvedAuthorizationInputs,
  type ResourceAccessRequest
} from "./resource-authorization.js";
import {
  decideCapabilityWorkspaceAndAudit,
  decideSelfAccessAndAuditFor,
  recordDeniedAccessAudit,
  resolveDecideAndAuditAccess,
  type CapabilityWriteAccessContext
} from "./access-audit.js";
import type { AuthorizationPolicyDecisionDraft } from "./authorization-policy.js";

/**
 * Appointment service (roadmap M5.2 — Appointments).
 *
 * The authoritative Appointment resource and the availability it is booked
 * against. Lifecycle commands (open-slot, book, reschedule, cancel, status
 * transition) run as transactional commands: the state change, the canonical
 * event, and the audit intent commit together or not at all (M3 pattern). Slot
 * booking is conflict-free — a slot is claimed with a conditional update guarded
 * on status = 'open', so two concurrent bookings cannot both win.
 *
 * Access governance follows the M5.1 decide-BEFORE-load discipline via the shared
 * resource-authorization composition (consent + ReBAC + break-glass). Reads
 * decide before loading the appointment; booking decides before writing. Each
 * dimension is read live, so a consent withdrawal / relationship revocation /
 * break-glass expiry propagates to the very next appointment decision.
 *
 * PHI discipline: reason_for_visit lives only in the access-controlled record;
 * events and audit details carry references and scheduling metadata only.
 */

/** The composed-authorization inputs a caller supplies for an appointment access. */
export type AppointmentAccessContext = Omit<
  ResourceAccessRequest,
  "requestedResource" | "requestedAction"
>;

/**
 * Patient-subject write context (M6.4): the subject patientId + organization are
 * taken from the loaded appointment, so the caller supplies only the actor /
 * workspace / purpose part.
 */
export type AppointmentWriteAccessContext = Omit<
  AppointmentAccessContext,
  "patientId" | "organizationId"
>;

export interface AppointmentSafeContext {
  requestId: string;
  correlationId: string;
  idempotencyKey: string;
  operationTag: string;
}

export interface AppointmentServiceDeps {
  pool: Pool;
  transaction: PgTransactionAdapter;
  outbox: PgOutboxStore<Record<string, unknown>>;
  auditSink: AuditSink<PoolClient>;
  externalCallPolicy: ExternalCallPolicy;
}

export function createPgAppointmentServiceDeps(pool: Pool): AppointmentServiceDeps {
  return {
    pool,
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
}

const ALLOWED_TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  requested: ["confirmed", "cancelled"],
  confirmed: ["checked-in", "cancelled", "no-show"],
  "checked-in": ["completed", "no-show"],
  completed: [],
  cancelled: [],
  "no-show": []
};

// ---------- Availability ----------

export interface OpenAvailabilitySlotInput {
  clinicianRef: string;
  organizationRef: string;
  startAt: string;
  endAt: string;
  access: CapabilityWriteAccessContext;
  actor: CommandActor;
  safeContext: AppointmentSafeContext;
  now?: () => Date;
}

export type OpenAvailabilitySlotOutcome =
  | { status: "opened"; slotId: string }
  | { status: "unavailable" }
  | { status: "denied"; decision: AuthorizationPolicyDecisionDraft };

/** Publish a bookable clinician window. ORG-INTERNAL (no patient subject): a
 * capability + workspace decision gates it. Emits AppointmentSlotOpened. */
export async function openAvailabilitySlot(
  deps: AppointmentServiceDeps,
  input: OpenAvailabilitySlotInput
): Promise<OpenAvailabilitySlotOutcome> {
  const nowIso = (input.now?.() ?? new Date()).toISOString();
  const slotId = randomUUID();

  const decision = await decideCapabilityWorkspaceAndAudit(deps.pool, {
    ...input.access,
    subjectRef: input.clinicianRef,
    organizationId: input.organizationRef,
    requestedResource: "availability-slot",
    requestedAction: "open-slot"
  });
  if (decision.status !== "allowed") {
    return { status: "denied", decision };
  }

  const { result } = await runTransactionalCommand({
    transaction: deps.transaction,
    outbox: deps.outbox,
    auditSink: deps.auditSink,
    externalCallPolicy: deps.externalCallPolicy,
    command: {
      name: "appointment.availability.open",
      aggregateId: slotId,
      action: "open-slot",
      actor: input.actor,
      safeContext: input.safeContext
    },
    work: async (
      ctx
    ): Promise<{ result: OpenAvailabilitySlotOutcome; audit: CommandAuditOutcome }> => {
      if (
        (await localCareMembershipRequired(deps, ctx.client, input.organizationRef)) &&
        !(await activeLocalClinician(ctx.client, input.organizationRef, input.clinicianRef))
      ) {
        return {
          result: { status: "unavailable" },
          audit: { outcome: "noop", safeDetails: { reasonCode: "inactive-clinician" } }
        };
      }
      await insertAvailabilitySlot(ctx.client, {
        slotId,
        clinicianRef: input.clinicianRef,
        organizationRef: input.organizationRef,
        startAt: input.startAt,
        endAt: input.endAt,
        createdAt: nowIso,
        updatedAt: nowIso
      });
      await ctx.enqueueDomainEvent(
        createDomainEventEnvelope({
          eventType: "AppointmentSlotOpened",
          aggregateId: slotId,
          safeContext: input.safeContext,
          payload: {
            slotRef: slotId,
            clinicianRef: input.clinicianRef,
            organizationRef: input.organizationRef,
            startAt: input.startAt,
            endAt: input.endAt
          }
        })
      );
      return {
        result: { status: "opened" as const, slotId },
        audit: {
          outcome: "committed",
          safeDetails: {
            slotRef: slotId,
            clinicianRef: input.clinicianRef,
            organizationRef: input.organizationRef
          }
        }
      };
    }
  });

  return result;
}

// ---------- Book (decide-before-write) ----------

export interface BookAppointmentInput {
  slotId: string;
  /** Server-only single-tenant pilot scope; never accept from a request. */
  bookingOrganizationRef?: string;
  appointmentType: string;
  /** Clinical; access-controlled; never travels in events or audit detail. */
  reasonForVisit?: string;
  access: AppointmentAccessContext;
  /**
   * Server-resolved data-subject identity of the actor (person ref), set by the
   * trust seam (ADR-0014). When it equals the booked patient, the booking is a
   * SELF act and routes to the self decision kind (consent inapplicable). Never a
   * client claim.
   */
  subjectPersonRef?: string;
  actor: CommandActor;
  safeContext: AppointmentSafeContext;
  now?: () => Date;
}

export type BookAppointmentOutcome =
  | { status: "booked"; appointmentId: string }
  | { status: "denied"; decision: AuthorizationPolicyDecisionDraft }
  | { status: "slot-not-found" }
  | { status: "slot-unavailable" }
  | { status: "identity-review-required" }
  | { status: "intake-review-required" };

/**
 * Book an appointment against an open slot. Authorization is decided BEFORE any
 * write; the slot is then claimed conflict-free and the appointment created in
 * one transaction. Emits AppointmentBooked iff the booking commits.
 */
export async function bookAppointment(
  deps: AppointmentServiceDeps,
  input: BookAppointmentInput
): Promise<BookAppointmentOutcome> {
  const nowIso = (input.now?.() ?? new Date()).toISOString();

  if (
    input.actor.actorRole === "patient" &&
    (await withClient(deps.pool, (client) =>
      requiresPatientIdentityReview(client, input.actor.accountRef)
    ))
  ) {
    return { status: "identity-review-required" };
  }
  const slot = await withClient(deps.pool, (client) => loadAvailabilitySlot(client, input.slotId));
  if (
    input.bookingOrganizationRef &&
    (!slot || slot.organizationRef !== input.bookingOrganizationRef)
  ) {
    return { status: "slot-not-found" };
  }
  if (input.bookingOrganizationRef && slot && Date.parse(slot.startAt) <= Date.parse(nowIso)) {
    return { status: "slot-unavailable" };
  }
  if (!slot || slot.status !== "open") {
    return slot ? { status: "slot-unavailable" } : { status: "slot-not-found" };
  }

  // Decide before writing. A patient booking their OWN appointment is self-access
  // (consent inapplicable); anyone else flows through the composed pipeline where
  // the patient subject governs consent / ReBAC / break-glass.
  const bookingSelf =
    input.subjectPersonRef != null && input.access.patientId === input.subjectPersonRef;
  const decision = bookingSelf
    ? await decideSelfAccessAndAuditFor(deps.pool, input.access, {
        subjectRef: input.access.patientId,
        requestedResource: "appointment",
        requestedAction: "book"
      })
    : await resolveDecideAndAuditAccess(deps.pool, {
        ...input.access,
        organizationId: slot.organizationRef,
        requestedResource: "appointment",
        requestedAction: "book"
      });
  if (decision.status !== "allowed") {
    return { status: "denied", decision };
  }

  const appointmentId = randomUUID();
  const { result } = await runTransactionalCommand({
    transaction: deps.transaction,
    outbox: deps.outbox,
    auditSink: deps.auditSink,
    externalCallPolicy: deps.externalCallPolicy,
    command: {
      name: "appointment.booking.book",
      aggregateId: appointmentId,
      action: "book",
      actor: input.actor,
      safeContext: input.safeContext
    },
    work: async (ctx): Promise<{ result: BookAppointmentOutcome; audit: CommandAuditOutcome }> => {
      if (process.env.NELYO_LOCAL_PATIENT_INTAKE === "1" && input.actor.actorRole === "patient") {
        const intakeScope = localIntakeScope(process.env, deps.pool.options);
        if (
          !intakeScope ||
          !input.subjectPersonRef ||
          input.subjectPersonRef !== input.access.patientId ||
          slot.organizationRef !== intakeScope.tenant ||
          !(await intakeAllowsBooking(
            ctx.client,
            input.actor.accountRef,
            input.subjectPersonRef,
            intakeScope.tenant,
            true
          ))
        )
          return {
            result: { status: "intake-review-required" },
            audit: { outcome: "noop", safeDetails: { reasonCode: "intake-review-required" } }
          };
      }
      if (
        (await localCareMembershipRequired(deps, ctx.client, slot.organizationRef)) &&
        !(await activeLocalClinician(ctx.client, slot.organizationRef, slot.clinicianRef))
      ) {
        return {
          result: { status: "slot-unavailable" as const },
          audit: {
            outcome: "noop",
            safeDetails: { slotRef: input.slotId, reasonCode: "inactive-clinician" }
          }
        };
      }
      const claimed = await transitionSlotStatusIf(ctx.client, {
        slotId: input.slotId,
        organizationRef: slot.organizationRef,
        expected: "open",
        next: "booked",
        updatedAt: nowIso
      });
      if (!claimed) {
        return {
          result: { status: "slot-unavailable" as const },
          audit: { outcome: "noop", safeDetails: { slotRef: input.slotId } }
        };
      }
      await insertAppointment(ctx.client, {
        appointmentId,
        patientRef: input.access.patientId,
        clinicianRef: slot.clinicianRef,
        organizationRef: slot.organizationRef,
        slotRef: input.slotId,
        scheduledStart: slot.startAt,
        scheduledEnd: slot.endAt,
        appointmentType: input.appointmentType,
        reasonForVisit: input.reasonForVisit,
        status: "confirmed",
        createdAt: nowIso,
        updatedAt: nowIso
      });
      await ctx.enqueueDomainEvent(
        createDomainEventEnvelope({
          eventType: "AppointmentBooked",
          aggregateId: appointmentId,
          safeContext: input.safeContext,
          payload: {
            appointmentRef: appointmentId,
            patientRef: input.access.patientId,
            clinicianRef: slot.clinicianRef,
            organizationRef: slot.organizationRef,
            slotRef: input.slotId,
            scheduledStart: slot.startAt,
            scheduledEnd: slot.endAt,
            appointmentType: input.appointmentType
          }
        })
      );
      return {
        result: { status: "booked" as const, appointmentId },
        audit: {
          outcome: "committed",
          safeDetails: {
            appointmentRef: appointmentId,
            patientRef: input.access.patientId,
            clinicianRef: slot.clinicianRef,
            organizationRef: slot.organizationRef
          }
        }
      };
    }
  });

  return result;
}

// ---------- Reschedule ----------

/** Optional server-derived local portal scope. Never take this from HTTP input. */
type PatientAppointmentScope = { organizationRef: string; patientRef: string };

// The isolated care-pilot tenant has real persisted membership and role
// fixtures. Retain the existing domain test harness for unrelated UUID-only
// fixtures; enforce active clinician state at each local pilot slot mutation.
async function localCareMembershipRequired(
  deps: AppointmentServiceDeps,
  client: PoolClient,
  organizationRef: string
): Promise<boolean> {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.RENDER ||
    deps.pool.options.host !== "127.0.0.1" ||
    deps.pool.options.ssl ||
    !/^nelyohealth_synthetic_[a-z0-9_]+$/.test(deps.pool.options.database ?? "")
  )
    return false;
  if (process.env.NELYO_LOCAL_CARE_JOURNEY_TENANT === organizationRef) return true;
  // The registered synthetic partner-clinic organizations also carry real
  // membership records. The general appointment command must not become a
  // bypass around a managed clinic's suspension. Unrelated UUID-only legacy
  // unit/integration fixtures intentionally retain their existing behavior.
  const result = await client.query(
    "SELECT organization_id FROM nelyo_tenancy.synthetic_clinic_partner WHERE organization_id=$1",
    [organizationRef]
  );
  return Boolean(result.rowCount);
}

async function activeLocalClinician(
  client: PoolClient,
  organizationRef: string,
  clinicianRef: string
): Promise<boolean> {
  // Lock membership, role and account so a concurrent suspension cannot reopen
  // or claim a slot after it has revoked these authorities.
  // Serialize against clinic suspension before acquiring account and staff
  // locks (clinic -> account -> membership -> role -> appointment/slot).
  const org = await client.query(
    "SELECT id FROM nelyo_tenancy.organization WHERE id=$1 AND status='active' FOR SHARE",
    [organizationRef]
  );
  if (!org.rowCount) return false;
  const account = await client.query(
    "SELECT id FROM nelyo_identity.user_account WHERE person_id=$1 AND status='active' FOR SHARE",
    [clinicianRef]
  );
  if (!account.rowCount) return false;
  const membership = await client.query<{ id: string }>(
    "SELECT id FROM nelyo_tenancy.organization_membership WHERE person_id=$1 AND organization_id=$2 AND status='active' FOR SHARE",
    [clinicianRef, organizationRef]
  );
  if (!membership.rowCount) return false;
  const role = await client.query(
    "SELECT id FROM nelyo_tenancy.role_assignment WHERE membership_id=$1 AND organization_id=$2 AND role_code='clinician' AND facility_id IS NULL AND status='active' FOR SHARE",
    [membership.rows[0]!.id, organizationRef]
  );
  return Boolean(role.rowCount);
}

function scopedPatientAppointment(
  appointment: PersistedAppointment,
  scope: PatientAppointmentScope | undefined
) {
  return (
    !scope ||
    (appointment.organizationRef === scope.organizationRef &&
      appointment.patientRef === scope.patientRef)
  );
}

export interface RescheduleAppointmentInput {
  localPatientScope?: PatientAppointmentScope;
  appointmentId: string;
  newSlotId: string;
  access: AppointmentWriteAccessContext;
  /** Server-resolved actor person ref; self when it equals the loaded appointment's patient. */
  subjectPersonRef?: string;
  actor: CommandActor;
  safeContext: AppointmentSafeContext;
  now?: () => Date;
}

export type RescheduleAppointmentOutcome =
  | { status: "rescheduled"; appointmentId: string }
  | { status: "denied"; decision: AuthorizationPolicyDecisionDraft }
  | { status: "not-found" }
  | { status: "slot-not-found" }
  | { status: "slot-unavailable" };

/** Move an appointment to a new open slot, freeing the old one. PATIENT-SUBJECT:
 * decide (full pipeline) before writing. Emits AppointmentRescheduled. */
export async function rescheduleAppointment(
  deps: AppointmentServiceDeps,
  input: RescheduleAppointmentInput
): Promise<RescheduleAppointmentOutcome> {
  const nowIso = (input.now?.() ?? new Date()).toISOString();
  const appointment = await withClient(deps.pool, (client) =>
    loadAppointment(client, input.appointmentId)
  );
  if (!appointment || !scopedPatientAppointment(appointment, input.localPatientScope)) {
    return { status: "not-found" };
  }

  const reschedulingSelf =
    input.subjectPersonRef != null && appointment.patientRef === input.subjectPersonRef;
  const decision = reschedulingSelf
    ? await decideSelfAccessAndAuditFor(deps.pool, input.access, {
        subjectRef: appointment.patientRef,
        requestedResource: "appointment",
        requestedAction: "reschedule"
      })
    : await resolveDecideAndAuditAccess(deps.pool, {
        ...input.access,
        patientId: appointment.patientRef,
        organizationId: appointment.organizationRef,
        requestedResource: "appointment",
        requestedAction: "reschedule"
      });
  if (decision.status !== "allowed") {
    return { status: "denied", decision };
  }

  const newSlot = await withClient(deps.pool, (client) =>
    loadAvailabilitySlot(client, input.newSlotId)
  );
  if (
    !newSlot ||
    (input.localPatientScope &&
      (newSlot.organizationRef !== input.localPatientScope.organizationRef ||
        newSlot.clinicianRef !== appointment.clinicianRef))
  ) {
    return { status: "slot-not-found" };
  }

  const { result } = await runTransactionalCommand({
    transaction: deps.transaction,
    outbox: deps.outbox,
    auditSink: deps.auditSink,
    externalCallPolicy: deps.externalCallPolicy,
    command: {
      name: "appointment.booking.reschedule",
      aggregateId: input.appointmentId,
      action: "reschedule",
      actor: input.actor,
      safeContext: input.safeContext
    },
    work: async (
      ctx
    ): Promise<{ result: RescheduleAppointmentOutcome; audit: CommandAuditOutcome }> => {
      if (
        (await localCareMembershipRequired(deps, ctx.client, appointment.organizationRef)) &&
        !(await activeLocalClinician(
          ctx.client,
          appointment.organizationRef,
          appointment.clinicianRef
        ))
      ) {
        return {
          result: { status: "slot-unavailable" },
          audit: {
            outcome: "noop",
            safeDetails: { appointmentRef: input.appointmentId, reasonCode: "inactive-clinician" }
          }
        };
      }
      const current = await loadAppointment(ctx.client, input.appointmentId, true);
      if (
        !current ||
        current.slotRef !== appointment.slotRef ||
        !scopedPatientAppointment(current, input.localPatientScope) ||
        (input.localPatientScope &&
          (Date.parse(current.scheduledStart) <= Date.parse(nowIso) ||
            Date.parse(newSlot.startAt) <= Date.parse(nowIso))) ||
        (current.status !== "requested" && current.status !== "confirmed") ||
        current.organizationRef !== newSlot.organizationRef ||
        current.clinicianRef !== newSlot.clinicianRef
      ) {
        return {
          result: { status: "slot-unavailable" },
          audit: { outcome: "noop", safeDetails: { appointmentRef: input.appointmentId } }
        };
      }
      const claimed = await transitionSlotStatusIf(ctx.client, {
        slotId: input.newSlotId,
        organizationRef: newSlot.organizationRef,
        expected: "open",
        next: "booked",
        updatedAt: nowIso
      });
      if (!claimed) {
        return {
          result: { status: "slot-unavailable" as const },
          audit: { outcome: "noop", safeDetails: { appointmentRef: input.appointmentId } }
        };
      }
      if (appointment.slotRef) {
        await transitionSlotStatusIf(ctx.client, {
          slotId: appointment.slotRef,
          organizationRef: appointment.organizationRef,
          expected: "booked",
          next: "open",
          updatedAt: nowIso
        });
      }
      await setAppointmentSchedule(ctx.client, {
        appointmentId: input.appointmentId,
        organizationRef: appointment.organizationRef,
        slotRef: input.newSlotId,
        scheduledStart: newSlot.startAt,
        scheduledEnd: newSlot.endAt,
        updatedAt: nowIso
      });
      await ctx.enqueueDomainEvent(
        createDomainEventEnvelope({
          eventType: "AppointmentRescheduled",
          aggregateId: input.appointmentId,
          safeContext: input.safeContext,
          payload: {
            appointmentRef: input.appointmentId,
            patientRef: appointment.patientRef,
            previousStart: appointment.scheduledStart,
            previousEnd: appointment.scheduledEnd,
            newStart: newSlot.startAt,
            newEnd: newSlot.endAt,
            newSlotRef: input.newSlotId
          }
        })
      );
      return {
        result: { status: "rescheduled" as const, appointmentId: input.appointmentId },
        audit: {
          outcome: "committed",
          safeDetails: {
            appointmentRef: input.appointmentId,
            patientRef: appointment.patientRef,
            newSlotRef: input.newSlotId
          }
        }
      };
    }
  });

  return result;
}

// ---------- Cancel ----------

export interface CancelAppointmentInput {
  localPatientScope?: PatientAppointmentScope;
  appointmentId: string;
  cancellationReasonCode: string;
  access: AppointmentWriteAccessContext;
  /** Server-resolved actor person ref; self when it equals the loaded appointment's patient. */
  subjectPersonRef?: string;
  actor: CommandActor;
  safeContext: AppointmentSafeContext;
  now?: () => Date;
}

export type CancelAppointmentOutcome =
  | { status: "cancelled"; appointmentId: string }
  | { status: "denied"; decision: AuthorizationPolicyDecisionDraft }
  | { status: "not-found" }
  | { status: "not-cancellable" };

/** Cancel an appointment and free its slot. PATIENT-SUBJECT: decide (full
 * pipeline) before writing. Emits AppointmentCancelled. */
export async function cancelAppointment(
  deps: AppointmentServiceDeps,
  input: CancelAppointmentInput
): Promise<CancelAppointmentOutcome> {
  const nowIso = (input.now?.() ?? new Date()).toISOString();
  const appointment = await withClient(deps.pool, (client) =>
    loadAppointment(client, input.appointmentId)
  );
  if (!appointment || !scopedPatientAppointment(appointment, input.localPatientScope)) {
    return { status: "not-found" };
  }

  const cancellingSelf =
    input.subjectPersonRef != null && appointment.patientRef === input.subjectPersonRef;
  const decision = cancellingSelf
    ? await decideSelfAccessAndAuditFor(deps.pool, input.access, {
        subjectRef: appointment.patientRef,
        requestedResource: "appointment",
        requestedAction: "cancel"
      })
    : await resolveDecideAndAuditAccess(deps.pool, {
        ...input.access,
        patientId: appointment.patientRef,
        organizationId: appointment.organizationRef,
        requestedResource: "appointment",
        requestedAction: "cancel"
      });
  if (decision.status !== "allowed") {
    return { status: "denied", decision };
  }
  if (!ALLOWED_TRANSITIONS[appointment.status].includes("cancelled")) {
    return { status: "not-cancellable" };
  }

  const { result } = await runTransactionalCommand({
    transaction: deps.transaction,
    outbox: deps.outbox,
    auditSink: deps.auditSink,
    externalCallPolicy: deps.externalCallPolicy,
    command: {
      name: "appointment.booking.cancel",
      aggregateId: input.appointmentId,
      action: "cancel",
      actor: input.actor,
      safeContext: input.safeContext
    },
    work: async (
      ctx
    ): Promise<{ result: CancelAppointmentOutcome; audit: CommandAuditOutcome }> => {
      const canReopen =
        !(await localCareMembershipRequired(deps, ctx.client, appointment.organizationRef)) ||
        (await activeLocalClinician(
          ctx.client,
          appointment.organizationRef,
          appointment.clinicianRef
        ));
      const current = await loadAppointment(ctx.client, input.appointmentId, true);
      if (
        !current ||
        current.slotRef !== appointment.slotRef ||
        !scopedPatientAppointment(current, input.localPatientScope) ||
        (input.localPatientScope && Date.parse(current.scheduledStart) <= Date.parse(nowIso)) ||
        !ALLOWED_TRANSITIONS[current.status].includes("cancelled")
      ) {
        return {
          result: { status: "not-cancellable" as const },
          audit: { outcome: "noop" as const, safeDetails: { appointmentRef: input.appointmentId } }
        };
      }
      await setAppointmentStatus(ctx.client, {
        appointmentId: input.appointmentId,
        organizationRef: appointment.organizationRef,
        status: "cancelled",
        cancellationReasonCode: input.cancellationReasonCode,
        updatedAt: nowIso
      });
      if (appointment.slotRef) {
        await transitionSlotStatusIf(ctx.client, {
          slotId: appointment.slotRef,
          organizationRef: appointment.organizationRef,
          expected: "booked",
          next: canReopen ? "open" : "closed",
          updatedAt: nowIso
        });
      }
      await ctx.enqueueDomainEvent(
        createDomainEventEnvelope({
          eventType: "AppointmentCancelled",
          aggregateId: input.appointmentId,
          safeContext: input.safeContext,
          payload: {
            appointmentRef: input.appointmentId,
            patientRef: appointment.patientRef,
            organizationRef: appointment.organizationRef,
            cancellationReasonCode: input.cancellationReasonCode
          }
        })
      );
      return {
        result: { status: "cancelled" as const, appointmentId: input.appointmentId },
        audit: {
          outcome: "committed",
          safeDetails: {
            appointmentRef: input.appointmentId,
            cancellationReasonCode: input.cancellationReasonCode
          }
        }
      };
    }
  });

  return result;
}

// ---------- Status transition ----------

export interface TransitionAppointmentStatusInput {
  /** A no-show is only available to the assigned clinician after the scheduled end.
   * The caller must derive this scope from validated elevated session identity. */
  assignedNoShowScope?: { organizationRef: string; clinicianRef: string };
  appointmentId: string;
  toStatus: AppointmentStatus;
  access: AppointmentWriteAccessContext;
  actor: CommandActor;
  safeContext: AppointmentSafeContext;
  now?: () => Date;
}

export type TransitionAppointmentStatusOutcome =
  | { status: "transitioned"; appointmentId: string; toStatus: AppointmentStatus }
  | { status: "denied"; decision: AuthorizationPolicyDecisionDraft }
  | { status: "not-found" }
  | { status: "invalid-transition"; fromStatus: AppointmentStatus }
  | { status: "state-owned-by-dedicated-command"; toStatus: AppointmentStatus };

/**
 * States reachable ONLY through their dedicated command (ADR-0012 multi-path
 * gate-equivalence): 'cancelled' is owned by cancelAppointment, so the generic
 * transition must not be a weaker path to it.
 */
const DEDICATED_COMMAND_STATES: readonly AppointmentStatus[] = ["cancelled"];

/** Advance an appointment's status through the validated lifecycle. Emits AppointmentStatusChanged. */
export async function transitionAppointmentStatus(
  deps: AppointmentServiceDeps,
  input: TransitionAppointmentStatusInput
): Promise<TransitionAppointmentStatusOutcome> {
  const nowIso = (input.now?.() ?? new Date()).toISOString();
  const appointment = await withClient(deps.pool, (client) =>
    loadAppointment(client, input.appointmentId)
  );
  if (
    !appointment ||
    (input.assignedNoShowScope &&
      (appointment.organizationRef !== input.assignedNoShowScope.organizationRef ||
        appointment.clinicianRef !== input.assignedNoShowScope.clinicianRef))
  ) {
    return { status: "not-found" };
  }

  // Authz FIRST (ADR-0012): an unauthorized actor gets a uniform 'denied'
  // regardless of the requested toStatus, so transition-validity rejections below
  // can never leak state-machine shape to actors with no standing.
  const decision = await resolveDecideAndAuditAccess(deps.pool, {
    ...input.access,
    patientId: appointment.patientRef,
    organizationId: appointment.organizationRef,
    requestedResource: "appointment",
    requestedAction: "transition-status"
  });
  if (decision.status !== "allowed") {
    return { status: "denied", decision };
  }

  // Post-authz validity: only authorized actors reach here. Each non-allow leaves
  // an audit row with an HONEST category (not "denied" — these are validity
  // rejections, not authorization denials).
  const validityRequest = {
    ...input.access,
    patientId: appointment.patientRef,
    requestedResource: "appointment",
    requestedAction: "transition-status"
  };
  // Multi-path gate-equivalence: 'cancelled' is owned by cancelAppointment.
  if (DEDICATED_COMMAND_STATES.includes(input.toStatus)) {
    await recordDeniedAccessAudit(deps.pool, validityRequest, {
      outcome: "state-owned-by-dedicated-command",
      reasonCode: "state-owned-by-dedicated-command"
    });
    return { status: "state-owned-by-dedicated-command", toStatus: input.toStatus };
  }
  if (
    !ALLOWED_TRANSITIONS[appointment.status].includes(input.toStatus) ||
    (input.toStatus === "no-show" &&
      (!input.assignedNoShowScope ||
        input.actor.actorRole !== "clinician" ||
        input.actor.tenantRef !== input.assignedNoShowScope.organizationRef ||
        appointment.status !== "confirmed" ||
        Date.parse(appointment.scheduledEnd) > Date.parse(nowIso)))
  ) {
    await recordDeniedAccessAudit(deps.pool, validityRequest, {
      outcome: "rejected-invalid-transition",
      reasonCode: "invalid-state-transition"
    });
    return { status: "invalid-transition", fromStatus: appointment.status };
  }
  const fromStatus = appointment.status;

  const { result } = await runTransactionalCommand({
    transaction: deps.transaction,
    outbox: deps.outbox,
    auditSink: deps.auditSink,
    externalCallPolicy: deps.externalCallPolicy,
    command: {
      name: "appointment.booking.transition-status",
      aggregateId: input.appointmentId,
      action: "transition-status",
      actor: input.actor,
      safeContext: input.safeContext
    },
    work: async (
      ctx
    ): Promise<{ result: TransitionAppointmentStatusOutcome; audit: CommandAuditOutcome }> => {
      // Re-evaluate the precise state under a row lock. Otherwise overlapping
      // start/cancel/no-show commands could overwrite a committed encounter state.
      const activeClinician =
        input.toStatus !== "no-show" ||
        !(await localCareMembershipRequired(deps, ctx.client, appointment.organizationRef)) ||
        (await activeLocalClinician(
          ctx.client,
          appointment.organizationRef,
          appointment.clinicianRef
        ));
      const current = await loadAppointment(ctx.client, input.appointmentId, true);
      const conflict = (status: AppointmentStatus) => ({
        result: { status: "invalid-transition" as const, fromStatus: status },
        audit: { outcome: "noop" as const, safeDetails: { appointmentRef: input.appointmentId } }
      });
      const unavailable = () => ({
        result: { status: "not-found" as const },
        audit: { outcome: "noop" as const, safeDetails: { appointmentRef: input.appointmentId } }
      });
      if (
        !activeClinician ||
        !current ||
        current.organizationRef !== appointment.organizationRef ||
        current.patientRef !== appointment.patientRef ||
        current.clinicianRef !== appointment.clinicianRef
      )
        return unavailable();
      if (
        current.status !== fromStatus ||
        current.slotRef !== appointment.slotRef ||
        current.scheduledStart !== appointment.scheduledStart ||
        current.scheduledEnd !== appointment.scheduledEnd
      )
        return conflict(current.status);
      if (input.toStatus === "no-show") {
        if (current.status !== "confirmed" || Date.parse(current.scheduledEnd) > Date.parse(nowIso))
          return conflict(current.status);
        // No active or prior consultation can be overwritten by no-show, even
        // if a stale schedule still says confirmed.
        const linked = await ctx.client.query(
          "SELECT 1 FROM nelyo_consultation.consultation WHERE appointment_ref=$1 LIMIT 1",
          [input.appointmentId]
        );
        if (linked.rowCount) return conflict(current.status);
        // Serialize the final consent check with grant/withdrawal. The full
        // policy decision above already checked consent, role, relationship and scope.
        await ctx.client.query(
          "SELECT consent_id FROM nelyo_consent.consent_record WHERE patient_ref=$1 AND organization_ref=$2 FOR UPDATE",
          [current.patientRef, current.organizationRef]
        );
        const consent = await loadConsentRecordByPatientOrg(
          ctx.client,
          current.patientRef,
          current.organizationRef
        );
        const version = consent?.versions.find((v) => v.version === consent.currentVersion);
        if (
          !version ||
          version.status !== "granted" ||
          Date.parse(version.effectiveDate) > Date.parse(nowIso) ||
          (version.expiryDate && Date.parse(version.expiryDate) <= Date.parse(nowIso))
        )
          return unavailable();
      }
      await setAppointmentStatus(ctx.client, {
        appointmentId: input.appointmentId,
        organizationRef: appointment.organizationRef,
        status: input.toStatus,
        updatedAt: nowIso
      });
      await ctx.enqueueDomainEvent(
        createDomainEventEnvelope({
          eventType: "AppointmentStatusChanged",
          aggregateId: input.appointmentId,
          safeContext: input.safeContext,
          payload: {
            appointmentRef: input.appointmentId,
            patientRef: appointment.patientRef,
            fromStatus,
            toStatus: input.toStatus
          }
        })
      );
      return {
        result: {
          status: "transitioned" as const,
          appointmentId: input.appointmentId,
          toStatus: input.toStatus
        },
        audit: {
          outcome: "committed",
          safeDetails: {
            appointmentRef: input.appointmentId,
            patientRef: appointment.patientRef,
            fromStatus,
            toStatus: input.toStatus
          }
        }
      };
    }
  });

  return result;
}

// ---------- Read (decide-before-load) ----------

export type ReadAppointmentOutcome =
  | {
      status: "allowed";
      appointment: PersistedAppointment;
      decision: AuthorizationPolicyDecisionDraft;
    }
  | { status: "denied"; decision: AuthorizationPolicyDecisionDraft }
  | { status: "not-found"; decision: AuthorizationPolicyDecisionDraft };

/**
 * Read an appointment through the full pipeline. The decision is made BEFORE the
 * appointment is loaded, so a denied decision never leaks the reason for visit.
 * The appointment is returned only if it belongs to the authorized patient.
 */
export async function readAppointment(
  deps: Pick<AppointmentServiceDeps, "pool">,
  input: { appointmentId: string; access: AppointmentAccessContext; subjectPersonRef?: string }
): Promise<ReadAppointmentOutcome> {
  const readingSelf =
    input.subjectPersonRef != null && input.access.patientId === input.subjectPersonRef;
  const decision = readingSelf
    ? await decideSelfAccessAndAuditFor(deps.pool, input.access, {
        subjectRef: input.access.patientId,
        requestedResource: "appointment",
        requestedAction: "read"
      })
    : await resolveDecideAndAuditAccess(deps.pool, {
        ...input.access,
        requestedResource: "appointment",
        requestedAction: "read"
      });
  if (decision.status !== "allowed") {
    return { status: "denied", decision };
  }
  const appointment = await withClient(deps.pool, (client) =>
    loadAppointment(client, input.appointmentId)
  );
  if (!appointment || appointment.patientRef !== input.access.patientId) {
    return { status: "not-found", decision };
  }
  return { status: "allowed", appointment, decision };
}

export type ListMyAppointmentsOutcome =
  | {
      status: "allowed";
      appointments: PersistedAppointment[];
      decision: AuthorizationPolicyDecisionDraft;
    }
  | { status: "denied"; decision: AuthorizationPolicyDecisionDraft };

/**
 * List the authenticated data subject's OWN appointments (roadmap M7.1). Inherently
 * self-scoped — the caller reads their own record — so it decides with the self kind
 * (consent inapplicable, ADR-0014). `access.patientId` MUST be the caller's own
 * server-resolved person ref (the `/api/me/appointments` route supplies it).
 */
export async function listMyAppointments(
  deps: Pick<AppointmentServiceDeps, "pool">,
  input: {
    access: AppointmentAccessContext;
    limit?: number;
    before?: { scheduledStart: string; appointmentId: string };
  }
): Promise<ListMyAppointmentsOutcome> {
  const decision = await decideSelfAccessAndAuditFor(deps.pool, input.access, {
    subjectRef: input.access.patientId,
    requestedResource: "appointment",
    requestedAction: "read"
  });
  if (decision.status !== "allowed") {
    return { status: "denied", decision };
  }
  const appointments = await withClient(deps.pool, (client) =>
    listPatientAppointments(client, {
      patientRef: input.access.patientId,
      limit: input.limit,
      before: input.before
    })
  );
  return { status: "allowed", appointments, decision };
}

/** Pure composition entry point for unit tests (no database). */
export function decideAppointmentAccessFrom(
  access: AppointmentAccessContext,
  requestedAction: string,
  resolved: ResolvedAuthorizationInputs
): AuthorizationPolicyDecisionDraft {
  return composeResourceAccessDecision(
    { ...access, requestedResource: "appointment", requestedAction },
    resolved
  );
}

async function withClient<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}
