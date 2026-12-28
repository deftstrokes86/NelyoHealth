import { localIntakeScope, intakeAllowsBooking } from "./local-synthetic/patient-intake-rules.js";
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  createDomainEventEnvelope,
  findClinicianPortalAppointment,
  findPortalConsultation,
  insertConsultation,
  linkPortalConsultation,
  listClinicianPortalVisits,
  listPatientPortalVisits,
  listPortalSlots,
  loadConsentRecordByPatientOrg,
  markConsultationCompleted,
  markConsultationStarted,
  requiresPatientIdentityReview,
  runTransactionalCommand,
  setAppointmentStatus,
  signPortalVisitRelease,
  type CommandActor
} from "@nelyohealth/database";
import { bookAppointment, createPgAppointmentServiceDeps } from "./appointment-service.js";
import type { ActingContext } from "./acting-context-resolver.js";
import { resolveDecideAndAuditAccess } from "./access-audit.js";
import {
  createPgConsentServiceDeps,
  derivePersistedConsentStatus,
  grantConsent,
  withdrawConsent
} from "./consent-service.js";
import {
  createPgConsultationServiceDeps,
  type ConsultationSafeContext
} from "./consultation-service.js";

type Note = { privateNote: string; patientSummary: string; nextSteps: string };
type Outcome = "ok" | "missing" | "conflict";
// This rehearses a named single-tenant pilot on a disposable database only.
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function configuredCareTenant(
  env: NodeJS.ProcessEnv,
  dbConfig: Pick<Pool["options"], "host" | "database" | "ssl">
): string | null {
  if (
    env.NELYO_DEPLOYMENT_ENV === "local" &&
    env.NELYO_LOCAL_CARE_JOURNEY_TENANT &&
    UUID.test(env.NELYO_LOCAL_CARE_JOURNEY_TENANT) &&
    dbConfig.host === "127.0.0.1" &&
    dbConfig.database?.startsWith("nelyohealth_synthetic_") &&
    !dbConfig.ssl
  ) {
    return env.NELYO_LOCAL_CARE_JOURNEY_TENANT;
  }
  const tenant = env.NELYO_CLINICIAN_MFA_TENANT_ID;
  if (
    env.NELYO_DEPLOYMENT_ENV === "staging" &&
    env.RENDER === "true" &&
    !env.RENDER_EXTERNAL_HOSTNAME &&
    !env.RENDER_EXTERNAL_URL &&
    env.NELYO_RENDER_SYNTHETIC_STAGING === "1" &&
    env.NELYO_RENDER_REVIEW_APPROVED === "1" &&
    env.NELYO_RENDER_INTERNAL_DATASTORES === "1" &&
    env.NELYO_CLINICIAN_MFA_ENABLED === "1" &&
    tenant &&
    UUID.test(tenant) &&
    dbConfig.database === "nelyohealth_synthetic_render_review" &&
    /^dpg-[a-z0-9-]+$/.test(dbConfig.host ?? "")
  ) {
    return tenant;
  }
  return null;
}

export function createPortalVisitService(pool: Pool) {
  const tenant = configuredCareTenant(process.env, pool.options);
  const deps = createPgConsultationServiceDeps(pool);
  const appointmentDeps = createPgAppointmentServiceDeps(pool);

  async function read<T>(action: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      return await action(client);
    } finally {
      client.release();
    }
  }
  const patient = (context: ActingContext) =>
    context.workspace === "personal" && context.persona.actorRole === "patient" && tenant
      ? { organizationRef: tenant, personRef: context.identity.personId }
      : null;
  const clinician = (context: ActingContext) =>
    context.workspace === "organization" &&
    context.persona.actorRoles.includes("clinician") &&
    (process.env.NELYO_CLINICIAN_MFA_ENABLED !== "1" || context.authLevel === "elevated") &&
    tenant &&
    context.activeTenantId === tenant
      ? { organizationRef: tenant, personRef: context.identity.personId }
      : null;

  return {
    async slots(context: ActingContext) {
      const scope = patient(context);
      if (!scope) return null;
      return read(async (client) => {
        if (await requiresPatientIdentityReview(client, context.identity.accountId))
          return "restricted" as const;
        if (process.env.NELYO_LOCAL_PATIENT_INTAKE === "1") {
          const intakeScope = localIntakeScope(process.env, pool.options);
          if (
            !intakeScope ||
            !(await intakeAllowsBooking(
              client,
              context.identity.accountId,
              context.identity.personId,
              intakeScope.tenant
            ))
          )
            return "intake-required" as const;
        }
        return listPortalSlots(client, scope.organizationRef);
      });
    },
    async book(context: ActingContext, slotId: string, safeContext: ConsultationSafeContext) {
      const scope = patient(context);
      if (!scope || !UUID.test(slotId)) return null;
      return bookAppointment(appointmentDeps, {
        slotId,
        appointmentType: "general",
        bookingOrganizationRef: scope.organizationRef,
        subjectPersonRef: scope.personRef,
        safeContext,
        actor: {
          accountRef: context.identity.accountId,
          personaKind: context.persona.kind,
          actorRole: "patient",
          tenantRef: null
        },
        access: {
          decisionRequestId: randomUUID(),
          actorId: context.identity.accountId,
          actorRole: "patient",
          actorType: "patient",
          patientId: scope.personRef,
          organizationId: scope.organizationRef,
          purpose: "care-delivery",
          requiresRelationship: false,
          relationshipType: "none",
          requestedConsentDomains: [],
          sessionStatus: context.sessionStatus,
          sameTenant: true,
          emergencyStatus: "none",
          activeEncounter: false,
          evaluatedAt: new Date().toISOString()
        }
      });
    },
    async patientConsent(
      context: ActingContext,
      action?: "grant" | "withdraw",
      safeContext?: ConsultationSafeContext
    ) {
      const scope = patient(context);
      // Local rehearsal only. Do not enable real consent collection or silently
      // create consent from registration, identity approval, or booking.
      if (
        !scope ||
        process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
        process.env.NELYO_LOCAL_SYNTHETIC_ID_REVIEW !== "1" ||
        process.env.RENDER ||
        (await read((client) => requiresPatientIdentityReview(client, context.identity.accountId)))
      ) {
        return null;
      }
      const record = await read((client) =>
        loadConsentRecordByPatientOrg(client, scope.personRef, scope.organizationRef)
      );
      const status = record ? derivePersistedConsentStatus(record) : "revoked";
      if (!action) return { granted: status === "granted" };
      if (!safeContext) return null;
      const actor: CommandActor = {
        accountRef: context.identity.accountId,
        personaKind: context.persona.kind,
        actorRole: "patient",
        tenantRef: null
      };
      const consentDeps = createPgConsentServiceDeps(pool);
      if (action === "grant" && status !== "granted") {
        await grantConsent(consentDeps, {
          patientRef: scope.personRef,
          organizationRef: scope.organizationRef,
          grantedDomains: [],
          effectiveDate: new Date().toISOString(),
          actor,
          safeContext
        });
      } else if (action === "withdraw" && status === "granted") {
        await withdrawConsent(consentDeps, {
          patientRef: scope.personRef,
          organizationRef: scope.organizationRef,
          revocationReason: "synthetic-patient-withdrawal",
          actor,
          safeContext
        });
      }
      const confirmed = await read((client) =>
        loadConsentRecordByPatientOrg(client, scope.personRef, scope.organizationRef)
      );
      return {
        granted: Boolean(confirmed && derivePersistedConsentStatus(confirmed) === "granted")
      };
    },
    async patientAppointments(context: ActingContext) {
      const scope = patient(context);
      return scope ? read((client) => listPatientPortalVisits(client, scope)) : null;
    },
    async clinicianAppointments(context: ActingContext) {
      const scope = clinician(context);
      return scope ? read((client) => listClinicianPortalVisits(client, scope)) : null;
    },
    async transition(
      context: ActingContext,
      appointmentId: string,
      operation: "start" | "complete",
      safeContext: ConsultationSafeContext,
      note?: Note
    ): Promise<Outcome> {
      const scope = clinician(context);
      if (!scope || !UUID.test(appointmentId)) return "missing";
      const match = { ...scope, appointmentId };
      const item = await read((client) => findClinicianPortalAppointment(client, match));
      if (!item) return "missing";
      for (const requestedAction of operation === "start"
        ? (["schedule", "conduct"] as const)
        : (["complete"] as const)) {
        const decision = await resolveDecideAndAuditAccess(pool, {
          decisionRequestId: randomUUID(),
          actorId: context.identity.accountId,
          actorRole: "clinician",
          actorType: "clinician",
          patientId: item.patient_ref,
          organizationId: scope.organizationRef,
          purpose: "care-delivery",
          requiresRelationship: false,
          relationshipType: "none",
          requestedConsentDomains: [],
          sessionStatus: context.sessionStatus,
          sameTenant: true,
          emergencyStatus: "none",
          activeEncounter: operation === "complete",
          evaluatedAt: new Date().toISOString(),
          requestedResource: "consultation",
          requestedAction
        });
        if (decision.status !== "allowed") return "missing";
      }
      const actor: CommandActor = {
        accountRef: context.identity.accountId,
        personaKind: context.persona.kind,
        actorRole: "clinician",
        tenantRef: scope.organizationRef
      };
      const { result } = await runTransactionalCommand({
        ...deps,
        command: {
          name: `consultation.portal-visit.${operation}`,
          aggregateId: appointmentId,
          action: operation,
          actor,
          safeContext
        },
        work: async (ctx) => {
          const locked = await findClinicianPortalAppointment(ctx.client, match, true);
          const denied = (result: "missing" | "conflict") => ({
            result,
            audit: { outcome: "noop" as const, safeDetails: { appointmentRef: appointmentId } }
          });
          if (!locked || locked.patient_ref !== item.patient_ref) return denied("missing");
          const linked = await findPortalConsultation(ctx.client, appointmentId);
          const now = new Date().toISOString();
          const refs = {
            appointmentRef: appointmentId,
            patientRef: locked.patient_ref,
            clinicianRef: scope.personRef,
            organizationRef: scope.organizationRef
          };
          if (operation === "start") {
            if (locked.status !== "confirmed" || linked) return denied("conflict");
            const consultationId = randomUUID();
            const scheduledStart = locked.scheduled_start.toISOString();
            await insertConsultation(ctx.client, {
              ...refs,
              consultationId,
              modality: "telemedicine",
              scheduledStart,
              createdAt: now,
              updatedAt: now
            });
            await linkPortalConsultation(ctx.client, appointmentId, consultationId);
            await markConsultationStarted(ctx.client, {
              consultationId,
              organizationRef: scope.organizationRef,
              startedAt: now,
              updatedAt: now
            });
            await setAppointmentStatus(ctx.client, {
              appointmentId,
              organizationRef: scope.organizationRef,
              status: "checked-in",
              updatedAt: now
            });
            await ctx.enqueueDomainEvent(
              createDomainEventEnvelope({
                eventType: "ConsultationScheduled",
                aggregateId: consultationId,
                safeContext,
                payload: {
                  ...refs,
                  consultationRef: consultationId,
                  modality: "telemedicine",
                  scheduledStart
                }
              })
            );
            await ctx.enqueueDomainEvent(
              createDomainEventEnvelope({
                eventType: "ConsultationStarted",
                aggregateId: consultationId,
                safeContext,
                payload: { ...refs, consultationRef: consultationId, startedAt: now }
              })
            );
          } else {
            if (locked.status !== "checked-in" || !linked || !note) return denied("conflict");
            const completed = await markConsultationCompleted(ctx.client, {
              consultationId: linked,
              organizationRef: scope.organizationRef,
              endedAt: now,
              clinicalNotes: note.privateNote,
              updatedAt: now
            });
            if (!completed) return denied("conflict");
            await signPortalVisitRelease(ctx.client, {
              consultationRef: linked,
              accountRef: actor.accountRef,
              signedAt: now,
              patientSummary: note.patientSummary,
              nextSteps: note.nextSteps
            });
            await setAppointmentStatus(ctx.client, {
              appointmentId,
              organizationRef: scope.organizationRef,
              status: "completed",
              updatedAt: now
            });
            await ctx.enqueueDomainEvent(
              createDomainEventEnvelope({
                eventType: "ConsultationCompleted",
                aggregateId: linked,
                safeContext,
                payload: { ...refs, consultationRef: linked, endedAt: now }
              })
            );
          }
          await ctx.enqueueDomainEvent(
            createDomainEventEnvelope({
              eventType: "AppointmentStatusChanged",
              aggregateId: appointmentId,
              safeContext,
              payload: {
                appointmentRef: appointmentId,
                patientRef: locked.patient_ref,
                fromStatus: locked.status,
                toStatus: operation === "start" ? "checked-in" : "completed"
              }
            })
          );
          return {
            result: "ok" as const,
            audit: { outcome: "committed" as const, safeDetails: { appointmentRef: appointmentId } }
          };
        }
      });
      return result;
    }
  };
}
export type PortalVisitService = ReturnType<typeof createPortalVisitService>;
