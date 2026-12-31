import type { ClientBase, Pool } from "pg";
import { localReviewScope } from "./synthetic-identity-rules.js";
/** Enabled only on loopback disposable local synthetic databases. A set flag
 * with incomplete config must fail closed rather than relax booking controls. */
export function localIntakeScope(
  env: NodeJS.ProcessEnv,
  db: Pick<Pool["options"], "host" | "database" | "ssl">
) {
  if (env.NELYO_LOCAL_PATIENT_INTAKE !== "1") return null;
  return localReviewScope(env, db);
}
export const intakeReasons = [
  "general-concern",
  "follow-up",
  "medication-question",
  "other"
] as const;
export const intakeUrgencies = ["routine", "urgent", "emergency-or-unsure"] as const;
export const communicationOptions = ["video-capable", "audio-or-text-needed", "unsure"] as const;
export type IntakeState =
  | "pending-review"
  | "urgent-review"
  | "emergency-guidance"
  | "cleared-for-rehearsal"
  | "in-person-guidance"
  | "withdrawn";
export function submissionState(urgency: (typeof intakeUrgencies)[number]): IntakeState {
  // Routing uses the patient's own fictional choice, not a clinical algorithm.
  return urgency === "emergency-or-unsure"
    ? "emergency-guidance"
    : urgency === "urgent"
      ? "urgent-review"
      : "pending-review";
}
export function reviewState(
  current: IntakeState,
  urgency: string,
  action: string
): IntakeState | null {
  if (current !== "pending-review" && current !== "urgent-review") return null;
  if (action === "require-in-person") return "in-person-guidance";
  if (action === "clear-routine-fixture" && current === "pending-review" && urgency === "routine")
    return "cleared-for-rehearsal";
  return null;
}
/** A high-concern fixture cannot self-downgrade into routine booking. */
export function canResubmit(previousUrgency: string | undefined, nextUrgency: string): boolean {
  if (previousUrgency === "emergency-or-unsure") return nextUrgency === "emergency-or-unsure";
  if (previousUrgency === "urgent")
    return nextUrgency === "urgent" || nextUrgency === "emergency-or-unsure";
  return !previousUrgency || previousUrgency === "routine";
}
export async function intakeAllowsBooking(
  client: ClientBase,
  account: string,
  person: string,
  tenant: string,
  lock = false
): Promise<boolean> {
  const result = await client.query(
    `SELECT i.intake_id FROM nelyo_patient.synthetic_intake i
     JOIN nelyo_patient.patient_profile p ON p.patient_id=i.profile_id
     JOIN nelyo_identity.user_account a ON a.id=i.account_id AND a.person_id=i.person_id
     WHERE i.tenant_id=$1 AND i.account_id=$2 AND i.person_id=$3 AND p.person_ref=i.person_id AND p.organization_ref=i.tenant_id
       AND p.status='active' AND a.status='active' AND a.patient_self_service AND a.identity_verified_at IS NOT NULL
       AND a.login_email LIKE '%@example.invalid' AND i.state='cleared-for-rehearsal' AND i.share_authorized
       AND EXISTS(SELECT 1 FROM nelyo_identity.user_account reviewer JOIN nelyo_tenancy.organization_membership m ON m.person_id=reviewer.person_id AND m.organization_id=i.tenant_id JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=m.organization_id JOIN nelyo_tenancy.organization o ON o.id=m.organization_id
         WHERE reviewer.id=i.reviewer_id AND reviewer.status='active' AND m.status='active' AND r.status='active' AND r.role_code IN('clinician','doctor') AND o.status='active')
     ${lock ? "FOR SHARE OF i,p,a" : ""}`,
    [tenant, account, person]
  );
  return (result.rowCount ?? 0) === 1;
}
