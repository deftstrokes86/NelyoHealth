import type { ClientBase, Pool } from "pg";
import type { ActingContext } from "../acting-context-resolver.js";
import { localOperatorMfaConfig } from "../clinician-mfa-service.js";

export const operatorCapabilities = [
  "dashboard.read",
  "exceptions.read",
  "exceptions.manage",
  "permissions.read",
  "permissions.manage",
  "clinicians.read",
  "clinicians.manage",
  "clinics.read",
  "clinics.manage",
  "patients.read",
  "patients.manage",
  "appointments.read",
  "appointments.manage",
  "finance.read",
  "finance.manage",
  "notifications.read",
  "notifications.manage"
] as const;
export type OperatorCapability = (typeof operatorCapabilities)[number];
export function isOperatorCapability(value: unknown): value is OperatorCapability {
  return typeof value === "string" && (operatorCapabilities as readonly string[]).includes(value);
}
export function operatorContextAllowed(pool: Pool, ctx: ActingContext): boolean {
  const config = localOperatorMfaConfig(pool);
  return Boolean(
    config &&
    ctx.sessionStatus === "active" &&
    ctx.authLevel === "elevated" &&
    ctx.activeTenantValid &&
    ctx.workspace === "organization" &&
    ctx.activeTenantId === config.tenantId &&
    ctx.persona.actorRoles.includes("platform-admin")
  );
}

/** The in-transaction check revalidates account, tenant, role and current
 * elevated session and locks the relevant grant to serialize against revocation.
 * Callers must already have checked localOperatorMfaConfig(pool). */
export async function operatorHasCapabilityInTransaction(
  client: ClientBase,
  ctx: ActingContext,
  capability: OperatorCapability
): Promise<boolean> {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.NELYO_LOCAL_OPERATOR_MFA !== "1" ||
    process.env.RENDER ||
    ctx.activeTenantId !== process.env.NELYO_LOCAL_OPERATOR_TENANT ||
    ctx.sessionStatus !== "active" ||
    ctx.authLevel !== "elevated" ||
    !ctx.activeTenantValid ||
    ctx.workspace !== "organization" ||
    !ctx.persona.actorRoles.includes("platform-admin") ||
    !isOperatorCapability(capability)
  )
    return false;
  const result = await client.query(
    `SELECT g.account_id FROM nelyo_foundation.synthetic_operator_capability g
      JOIN nelyo_identity.user_account a ON a.id=g.account_id
      JOIN nelyo_identity.session s ON s.user_account_id=a.id AND s.active_tenant_id=g.tenant_id
      JOIN nelyo_tenancy.organization o ON o.id=g.tenant_id
      JOIN nelyo_tenancy.organization_membership m ON m.person_id=a.person_id AND m.organization_id=o.id
      JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=o.id
      WHERE g.tenant_id=$1 AND g.account_id=$2 AND g.capability=$3 AND s.id=$4 AND
        a.status='active' AND o.status='active' AND m.status='active' AND r.status='active' AND
        r.role_code='platform-admin' AND r.facility_id IS NULL AND
        s.status='active' AND s.auth_level='elevated' AND s.expires_at>NOW()
      FOR SHARE OF g,a,s,o,m,r`,
    [ctx.activeTenantId, ctx.identity.accountId, capability, ctx.sessionId]
  );
  return (result.rowCount ?? 0) > 0;
}
export async function operatorHasCapability(
  pool: Pool,
  ctx: ActingContext,
  capability: OperatorCapability
): Promise<boolean> {
  if (!operatorContextAllowed(pool, ctx)) return false;
  const client = await pool.connect();
  try {
    return await operatorHasCapabilityInTransaction(client, ctx, capability);
  } finally {
    client.release();
  }
}
export async function operatorCapabilitiesFor(
  pool: Pool,
  ctx: ActingContext
): Promise<OperatorCapability[] | null> {
  if (!operatorContextAllowed(pool, ctx)) return null;
  const { rows } = await pool.query<{ capability: OperatorCapability }>(
    "SELECT capability FROM nelyo_foundation.synthetic_operator_capability WHERE tenant_id=$1 AND account_id=$2 ORDER BY capability",
    [ctx.activeTenantId, ctx.identity.accountId]
  );
  const valid: OperatorCapability[] = [];
  for (const row of rows)
    if (await operatorHasCapability(pool, ctx, row.capability)) valid.push(row.capability);
  return valid;
}
