/** Governance-only fixture boundary; not a model connector or clinical assistant. */
export type AssistanceAuthority = {
  actor: string;
  tenant: string;
  subject: string;
  role: "patient" | "clinician" | "operator" | "operator-reviewer";
  active: boolean;
  scopeVerified: boolean;
  consentCurrent: boolean;
  profile: "off" | "assistive";
};
const boundary = {
  mayInvokeExternalModel: false,
  mayExecute: false,
  mayWriteClinicalRecord: false,
  maySendExternally: false
} as const;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const valid = (x: unknown): x is string => typeof x === "string" && uuid.test(x);
function common(a: AssistanceAuthority, env: NodeJS.ProcessEnv) {
  return (
    env.NELYO_DEPLOYMENT_ENV === "local" &&
    env.NELYO_LOCAL_AI_GOVERNANCE_REHEARSAL === "1" &&
    !env.RENDER &&
    a.active &&
    a.scopeVerified &&
    a.consentCurrent &&
    a.profile === "assistive" &&
    [a.actor, a.tenant, a.subject].every(valid)
  );
}
function denied(reason: string) {
  return { status: "denied" as const, reason, ...boundary };
}
function exactRecord(value: unknown, keys: string[]): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  return Object.keys(row).length === keys.length && Object.keys(row).every((k) => keys.includes(k))
    ? row
    : null;
}
export function assessFixtureAssistance(
  value: unknown,
  a: AssistanceAuthority,
  env: NodeJS.ProcessEnv
) {
  if (!common(a, env)) return denied("fixture-scope-unavailable");
  const row = exactRecord(value, [
    "task",
    "tenantRef",
    "subjectRef",
    "sourceRef",
    "purpose",
    "dataClass"
  ]);
  if (
    !row ||
    row.tenantRef !== a.tenant ||
    row.subjectRef !== a.subject ||
    !valid(row.sourceRef) ||
    row.purpose !== "administrative-support" ||
    row.dataClass !== "nonclinical-fixture"
  )
    return denied("request-outside-approved-fixture-shape");
  if (row.task === "administrative-summary-draft" && a.role === "operator")
    return {
      status: "review-required" as const,
      reason: "independent-fixture-review-required",
      ...boundary
    };
  if (
    ["patient", "clinician", "operator", "operator-reviewer"].includes(a.role) &&
    (row.task === "navigation-help" || row.task === "appointment-status-help")
  )
    return {
      status: "fixture-permitted" as const,
      reason: "fixed-nonclinical-fixture",
      ...boundary
    };
  return denied("task-not-authorized");
}
export function reviewFixtureDraft(value: unknown, a: AssistanceAuthority, env: NodeJS.ProcessEnv) {
  if (!common(a, env) || a.role !== "operator-reviewer") return denied("reviewer-unavailable");
  const row = exactRecord(value, ["draftId", "authorRef", "tenantRef", "subjectRef", "task"]);
  if (
    !row ||
    !valid(row.draftId) ||
    !valid(row.authorRef) ||
    row.authorRef === a.actor ||
    row.tenantRef !== a.tenant ||
    row.subjectRef !== a.subject ||
    row.task !== "administrative-summary-draft"
  )
    return denied("independent-exact-review-required");
  return { status: "reviewed-fixture" as const, reason: "review-is-not-execution", ...boundary };
}
