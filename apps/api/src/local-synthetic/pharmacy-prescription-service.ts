import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { ActingContext } from "../acting-context-resolver.js";
import { localReviewScope, localUuid } from "./synthetic-identity-rules.js";
import { createPgPrescriptionServiceDeps, prescribeMedication } from "../prescription-service.js";

import { validSyntheticPrescription } from "./pharmacy-prescription-rules.js";
export function createLocalPharmacyPrescriptionService(pool: Pool) {
  const scope =
    process.env.NELYO_LOCAL_PHARMACY === "1" ? localReviewScope(process.env, pool.options) : null;
  const deps = createPgPrescriptionServiceDeps(pool);
  return {
    async issue(ctx: ActingContext, appointmentId: string, raw: unknown) {
      if (
        !scope ||
        !localUuid.test(appointmentId) ||
        ctx.workspace !== "organization" ||
        !ctx.activeTenantValid ||
        ctx.activeTenantId !== scope.tenant ||
        ctx.authLevel !== "elevated" ||
        !ctx.persona.actorRoles.includes("clinician")
      )
        return null;
      const data =
        raw && typeof raw === "object" && !Array.isArray(raw)
          ? (raw as Record<string, unknown>)
          : {};
      if (
        Object.keys(data).length !== 3 ||
        !validSyntheticPrescription(data.sku, data.quantity, data.approved)
      )
        return "invalid" as const;
      const match = (
        await pool.query<{ patient_ref: string; consultation_id: string }>(
          `SELECT a.patient_ref,c.consultation_id FROM nelyo_appointment.appointment a
       JOIN nelyo_consultation.portal_visit pv ON pv.appointment_ref=a.appointment_id JOIN nelyo_consultation.consultation c ON c.consultation_id=pv.consultation_ref
       WHERE a.appointment_id=$1 AND a.organization_ref=$2 AND a.clinician_ref=$3 AND a.status='checked-in' AND c.status='in-progress'`,
          [appointmentId, scope.tenant, ctx.identity.personId]
        )
      ).rows[0];
      if (!match) return null;
      const key = randomUUID();
      const result = await prescribeMedication(deps, {
        consultationRef: match.consultation_id,
        medicationName: "SYN-Medicine " + data.sku.slice(8),
        medicationCode: data.sku,
        codeSystem: "SYN-CATALOG",
        dosageInstructions: "SYN-Demonstration only; no clinical dosing instruction",
        quantity: String(data.quantity),
        refillsAuthorized: 1,
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        access: {
          decisionRequestId: key,
          actorId: ctx.identity.accountId,
          actorRole: "clinician",
          actorType: "clinician",
          patientId: match.patient_ref,
          organizationId: scope.tenant,
          purpose: "care-delivery",
          requiresRelationship: false,
          relationshipType: "none",
          requestedConsentDomains: [],
          sessionStatus: ctx.sessionStatus,
          sameTenant: true,
          emergencyStatus: "none",
          activeEncounter: true,
          evaluatedAt: new Date().toISOString()
        },
        actor: {
          accountRef: ctx.identity.accountId,
          personaKind: "staff",
          actorRole: "clinician",
          tenantRef: scope.tenant
        },
        safeContext: {
          requestId: key,
          correlationId: key,
          idempotencyKey: key,
          operationTag: "local-pharmacy.issue"
        },
        localEncounter: {
          appointmentId,
          clinicianPersonId: ctx.identity.personId,
          sessionId: ctx.sessionId
        }
      });
      return result.status === "issued"
        ? { prescriptionId: result.prescriptionId }
        : result.status === "rejected"
          ? ("conflict" as const)
          : null;
    }
  };
}
