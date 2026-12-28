import type { PoolClient } from "pg";
export type LocalPrescriptionEncounter = {
  appointmentId: string;
  clinicianPersonId: string;
  sessionId: string;
};
export const syntheticSku = /^SYN-MED-[A-Z0-9-]{2,40}$/;
export function validSyntheticPrescription(
  sku: unknown,
  quantity: unknown,
  approved: unknown
): sku is string {
  return (
    typeof sku === "string" &&
    syntheticSku.test(sku) &&
    typeof quantity === "number" &&
    Number.isSafeInteger(quantity) &&
    quantity >= 1 &&
    quantity <= 1000 &&
    approved === true
  );
}
/** Actual assigned encounter, current consent, elevated clinician and verified
 * patient are rechecked and locked INSIDE the canonical prescription command. */
export async function lockLocalPrescriptionEncounter(
  db: PoolClient,
  input: {
    appointmentId: string;
    clinicianPersonId: string;
    sessionId: string;
    accountId: string;
    tenantId: string;
    patientId: string;
    consultationId: string;
    sku: string;
  }
) {
  const match = await db.query(
    `SELECT a.appointment_id FROM nelyo_appointment.appointment a
    JOIN nelyo_consultation.portal_visit pv ON pv.appointment_ref=a.appointment_id
    JOIN nelyo_consultation.consultation c ON c.consultation_id=pv.consultation_ref AND c.appointment_ref=a.appointment_id AND c.patient_ref=a.patient_ref AND c.clinician_ref=a.clinician_ref AND c.organization_ref=a.organization_ref
    JOIN nelyo_identity.user_account u ON u.person_id=a.clinician_ref
    JOIN nelyo_identity.session s ON s.user_account_id=u.id
    JOIN nelyo_identity.user_account p ON p.person_id=a.patient_ref
    JOIN nelyo_tenancy.organization o ON o.id=a.organization_ref
    JOIN nelyo_tenancy.organization_membership m ON m.person_id=u.person_id AND m.organization_id=o.id
    JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=o.id
    JOIN nelyo_consent.consent_record cr ON cr.patient_ref=a.patient_ref AND cr.organization_ref=a.organization_ref
    JOIN nelyo_consent.consent_version cv ON cv.consent_id=cr.consent_id AND cv.version=cr.current_version
    WHERE a.appointment_id=$1 AND a.clinician_ref=$2 AND s.id=$3 AND u.id=$4 AND a.organization_ref=$5 AND a.patient_ref=$6 AND c.consultation_id=$7
    AND a.status='checked-in' AND c.status='in-progress' AND u.status='active' AND u.login_email LIKE '%@example.invalid'
    AND p.status='active' AND p.patient_self_service AND p.identity_verified_at IS NOT NULL AND p.login_email LIKE '%@example.invalid'
    AND s.status='active' AND s.auth_level='elevated' AND s.active_tenant_id=o.id AND s.expires_at>NOW()
    AND o.status='active' AND m.status='active' AND r.status='active' AND r.role_code='clinician'
    AND cv.status='granted' AND cv.revoked_at IS NULL AND cv.effective_date<=NOW() AND (cv.expiry_date IS NULL OR cv.expiry_date>NOW())
    FOR UPDATE OF a,c FOR SHARE OF u,s,p,o,m,r,cr,cv`,
    [
      input.appointmentId,
      input.clinicianPersonId,
      input.sessionId,
      input.accountId,
      input.tenantId,
      input.patientId,
      input.consultationId
    ]
  );
  if ((match.rowCount ?? 0) < 1) return false;
  const duplicate = await db.query(
    "SELECT prescription_id FROM nelyo_prescription.prescription WHERE consultation_ref=$1 AND medication_code=$2 AND code_system='SYN-CATALOG'",
    [input.consultationId, input.sku]
  );
  return (duplicate.rowCount ?? 0) === 0;
}
