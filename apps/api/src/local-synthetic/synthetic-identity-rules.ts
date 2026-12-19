import type { ActingContext } from "../acting-context-resolver.js";

export const localUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export type IdentityState = "submitted" | "needs-information" | "approved";
export type IdentityDecision = "needs-information" | "approved";

export function localReviewScope(
  env: NodeJS.ProcessEnv,
  db: { host?: string; database?: string; ssl?: unknown }
) {
  const tenant = env.NELYO_LOCAL_CARE_JOURNEY_TENANT;
  const reviewer = env.NELYO_LOCAL_SYNTHETIC_ID_REVIEWER;
  return env.NELYO_DEPLOYMENT_ENV === "local" &&
    env.NELYO_LOCAL_SYNTHETIC_ID_REVIEW === "1" &&
    !env.RENDER && db.host === "127.0.0.1" && !db.ssl &&
    [undefined, "127.0.0.1", "::1"].includes(env.HOST) &&
    /^nelyohealth_synthetic_[a-z0-9_]+$/.test(db.database ?? "") &&
    tenant && reviewer && localUuid.test(tenant) && localUuid.test(reviewer)
    ? { tenant, reviewer } : null;
}

export function isPatient(ctx: ActingContext) {
  return ctx.sessionStatus === "active" && ctx.workspace === "personal" &&
    ctx.persona.actorRole === "patient";
}

export function isAssignedReviewer(ctx: ActingContext, scope: { tenant: string; reviewer: string }) {
  return ctx.sessionStatus === "active" && ctx.authLevel === "elevated" &&
    ctx.workspace === "organization" && ctx.activeTenantValid && ctx.activeTenantId === scope.tenant &&
    ctx.persona.actorRoles.includes("clinician") && ctx.identity.accountId === scope.reviewer;
}

export function validFixtureReference(x: unknown): x is string {
  return typeof x === "string" && x.length === 15 && /^SYN-ID-[A-Z0-9]{8}$/.test(x);
}

export function nextIdentityTransition(
  current: { state: IdentityState; version: number } | null,
  expected: number,
  action: "submit" | IdentityDecision
): { state: IdentityState; version: number } | null {
  if (!Number.isSafeInteger(expected) || expected < 0 || expected >= 2147483647 ||
      (current?.version ?? 0) !== expected) return null;
  if (action === "submit") {
    if (current && current.state !== "needs-information") return null;
    return { state: "submitted", version: expected + 1 };
  }
  if (action !== "approved" && action !== "needs-information") return null;
  return current?.state === "submitted" ? { state: action, version: expected + 1 } : null;
}
