import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand
} from "@nelyohealth/database";
import type { ActingContext } from "../acting-context-resolver.js";
import {
  isOperatorCapability,
  operatorCapabilitiesFor,
  operatorHasCapability,
  operatorHasCapabilityInTransaction
} from "./operator-capabilities.js";
import { localUuid } from "./synthetic-identity-rules.js";

export function createOperatorControlService(pool: Pool) {
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  return {
    async access(ctx: ActingContext) {
      const capabilities = await operatorCapabilitiesFor(pool, ctx);
      return capabilities?.length ? { capabilities, accountId: ctx.identity.accountId } : null;
    },
    async dashboard(ctx: ActingContext) {
      if (!(await operatorHasCapability(pool, ctx, "dashboard.read"))) return null;
      const tenant = ctx.activeTenantId;
      const aggregate = await pool.query<{ state: string; count: number }>(
        "SELECT state,count(*)::int AS count FROM nelyo_foundation.synthetic_operator_exception WHERE tenant_id=$1 GROUP BY state",
        [tenant]
      );
      const staff = await pool.query<{ count: number }>(
        `SELECT count(DISTINCT a.id)::int AS count FROM nelyo_identity.user_account a
        JOIN nelyo_tenancy.organization_membership m ON a.person_id=m.person_id
        JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=m.organization_id
        WHERE m.organization_id=$1 AND a.status='active' AND m.status='active' AND r.status='active' AND r.role_code='platform-admin'`,
        [tenant]
      );
      return {
        exceptionCounts: {
          open: 0,
          acknowledged: 0,
          escalated: 0,
          resolved: 0,
          ...Object.fromEntries(aggregate.rows.map((r) => [r.state, r.count]))
        },
        activeOperators: staff.rows[0]?.count ?? 0,
        scope: "synthetic-operations"
      };
    },
    async permissions(ctx: ActingContext) {
      if (!(await operatorHasCapability(pool, ctx, "permissions.read"))) return null;
      const { rows } = await pool.query(
        `SELECT a.id AS "accountId", p.display_name AS "displayName",
       COALESCE(array_agg(DISTINCT g.capability) FILTER (WHERE g.capability IS NOT NULL),'{}') AS capabilities
       FROM nelyo_identity.user_account a JOIN nelyo_identity.person p ON p.id=a.person_id
       JOIN nelyo_tenancy.organization_membership m ON m.person_id=a.person_id
       JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=m.organization_id
       LEFT JOIN nelyo_foundation.synthetic_operator_capability g ON g.account_id=a.id AND g.tenant_id=m.organization_id
       WHERE m.organization_id=$1 AND a.status='active' AND m.status='active' AND r.status='active'
        AND r.role_code='platform-admin' AND r.facility_id IS NULL AND a.login_email LIKE '%@example.invalid'
       GROUP BY a.id,p.display_name ORDER BY p.display_name,a.id LIMIT 100`,
        [ctx.activeTenantId]
      );
      return rows;
    },
    async changePermission(ctx: ActingContext, id: string, input: unknown) {
      if (
        !(await operatorHasCapability(pool, ctx, "permissions.manage")) ||
        !localUuid.test(id) ||
        id === ctx.identity.accountId
      )
        return null;
      const b = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
      if (
        Object.keys(b).some((k) => !["capability", "action"].includes(k)) ||
        !isOperatorCapability(b.capability) ||
        b.capability.startsWith("permissions.") ||
        (b.action !== "grant" && b.action !== "revoke")
      )
        return "invalid" as const;
      const capability = b.capability,
        action = b.action,
        requestId = randomUUID(),
        tenant = ctx.activeTenantId;
      const { result } = await runTransactionalCommand({
        ...deps,
        command: {
          name: "operations.synthetic-permission." + action,
          aggregateId: id,
          action,
          actor: {
            accountRef: ctx.identity.accountId,
            personaKind: "staff",
            actorRole: "platform-admin",
            tenantRef: tenant
          },
          safeContext: {
            requestId,
            correlationId: requestId,
            idempotencyKey: requestId,
            operationTag: "synthetic-permission-" + action
          }
        },
        work: async ({ client }) => {
          if (!(await operatorHasCapabilityInTransaction(client, ctx, "permissions.manage")))
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "grant-revoked" } }
            };
          const target = await client.query(
            `SELECT a.id FROM nelyo_identity.user_account a
            JOIN nelyo_tenancy.organization_membership m ON a.person_id=m.person_id
            JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=m.organization_id
            WHERE a.id=$1 AND m.organization_id=$2 AND a.status='active' AND m.status='active' AND r.status='active'
            AND r.role_code='platform-admin' AND r.facility_id IS NULL AND a.login_email LIKE '%@example.invalid' FOR UPDATE OF a`,
            [id, tenant]
          );
          if (!target.rowCount)
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "target-not-found" } }
            };
          const changed =
            action === "grant"
              ? await client.query(
                  "INSERT INTO nelyo_foundation.synthetic_operator_capability(tenant_id,account_id,capability) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
                  [tenant, id, capability]
                )
              : await client.query(
                  "DELETE FROM nelyo_foundation.synthetic_operator_capability WHERE tenant_id=$1 AND account_id=$2 AND capability=$3",
                  [tenant, id, capability]
                );
          return {
            result: { changed: (changed.rowCount ?? 0) > 0 },
            audit: { outcome: changed.rowCount ? "committed" : "noop", safeDetails: { capability } }
          };
        }
      });
      return result;
    }
  };
}
