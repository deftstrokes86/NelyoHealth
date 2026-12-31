import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand
} from "@nelyohealth/database";
import type { ActingContext } from "../acting-context-resolver.js";
import { localOperatorMfaConfig } from "../clinician-mfa-service.js";
import {
  operatorHasCapability,
  operatorHasCapabilityInTransaction
} from "./operator-capabilities.js";
import { localUuid } from "./synthetic-identity-rules.js";
import {
  exceptionReasons,
  nextExceptionStep,
  type ExceptionAction,
  type ExceptionState,
  type OwnerState
} from "./operator-exception-rules.js";
type OwnerRow = {
  id: string;
  kind: string;
  state: ExceptionState;
  version: number;
  owner_account_id: string | null;
  ownerAvailable: boolean;
  updatedAt: Date;
};
const ownerState = (row: OwnerRow, accountId: string): OwnerState =>
  row.owner_account_id === null
    ? "unassigned"
    : row.owner_account_id === accountId
      ? "mine"
      : row.ownerAvailable
        ? "assigned"
        : "unavailable";
const expose = (row: OwnerRow, accountId: string) => ({
  id: row.id,
  kind: row.kind,
  state: row.state,
  version: row.version,
  updatedAt: row.updatedAt,
  owner: ownerState(row, accountId)
});
// Ownership is eligible only while the account retains active membership, role and management grant.
// A signed-out owner remains eligible; the case must not be stolen by another operator.
const ownerEligibility = `EXISTS (
 SELECT 1 FROM nelyo_foundation.synthetic_operator_capability g
 JOIN nelyo_identity.user_account a ON a.id=g.account_id
 JOIN nelyo_tenancy.organization_membership m ON m.person_id=a.person_id AND m.organization_id=g.tenant_id
 JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=m.organization_id
 WHERE g.tenant_id=e.tenant_id AND g.account_id=e.owner_account_id AND g.capability='exceptions.manage'
   AND a.status='active' AND m.status='active' AND r.status='active' AND r.role_code='platform-admin'
   AND r.facility_id IS NULL AND a.login_email LIKE '%@example.invalid') AS "ownerAvailable"`;

export function createOperatorExceptionService(pool: Pool) {
  const config = localOperatorMfaConfig(pool);
  const tenant = config?.tenantId;
  const enabled = config !== null;
  const allowed = (ctx: ActingContext) =>
    Boolean(
      enabled &&
      ctx.sessionStatus === "active" &&
      ctx.authLevel === "elevated" &&
      ctx.activeTenantValid &&
      ctx.workspace === "organization" &&
      ctx.activeTenantId === tenant &&
      ctx.persona.actorRoles.includes("platform-admin")
    );
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  return {
    async queue(ctx: ActingContext) {
      if (!allowed(ctx) || !(await operatorHasCapability(pool, ctx, "exceptions.read")))
        return null;
      const { rows } = await pool.query<OwnerRow>(
        `SELECT e.id,e.kind,e.state,e.version,e.owner_account_id,e.updated_at AS "updatedAt",${ownerEligibility}
        FROM nelyo_foundation.synthetic_operator_exception e WHERE e.tenant_id=$1
        ORDER BY CASE state WHEN 'escalated' THEN 0 WHEN 'open' THEN 1 WHEN 'acknowledged' THEN 2 ELSE 3 END,updated_at DESC LIMIT 100`,
        [tenant]
      );
      return rows.map((row) => expose(row, ctx.identity.accountId));
    },
    async change(ctx: ActingContext, id: string, value: unknown) {
      if (
        !allowed(ctx) ||
        !localUuid.test(id) ||
        !(await operatorHasCapability(pool, ctx, "exceptions.manage"))
      )
        return null;
      const body = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
      if (
        Object.keys(body).some((k) => !["action", "reason", "version"].includes(k)) ||
        typeof body.action !== "string" ||
        !Object.hasOwn(exceptionReasons, body.action) ||
        !Number.isSafeInteger(body.version) ||
        Number(body.version) < 1 ||
        Number(body.version) >= 2147483647 ||
        typeof body.reason !== "string"
      )
        return "invalid" as const;
      const action = body.action as ExceptionAction;
      const reason = body.reason;
      if (exceptionReasons[action] !== reason) return "invalid" as const;
      const requestId = randomUUID();
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        ReturnType<typeof expose> | null | "conflict"
      >({
        ...deps,
        command: {
          name: "operations.synthetic-exception." + action,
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
            operationTag: "synthetic-exception-" + action
          }
        },
        work: async ({ client }) => {
          if (!(await operatorHasCapabilityInTransaction(client, ctx, "exceptions.manage")))
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "grant-revoked" } }
            };
          const existing = await client.query<OwnerRow>(
            `SELECT e.id,e.kind,e.state,e.version,e.owner_account_id,e.updated_at AS "updatedAt",${ownerEligibility}
            FROM nelyo_foundation.synthetic_operator_exception e WHERE e.id=$1 AND e.tenant_id=$2 FOR UPDATE OF e`,
            [id, tenant]
          );
          if (!existing.rowCount)
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "not-found" } }
            };
          const current = existing.rows[0]!;
          const step = nextExceptionStep(
            current.state,
            ownerState(current, ctx.identity.accountId),
            action
          );
          if (!step || current.version !== body.version)
            return {
              result: "conflict" as const,
              audit: {
                outcome: "noop",
                safeDetails: { reasonCode: "version-state-or-owner-conflict" }
              }
            };
          const owner = step.owner === "claim" ? ctx.identity.accountId : current.owner_account_id;
          const updated = await client.query<OwnerRow>(
            'UPDATE nelyo_foundation.synthetic_operator_exception SET state=$3,owner_account_id=$4,version=version+1,updated_at=NOW() WHERE id=$1 AND tenant_id=$2 AND version=$5 RETURNING id,kind,state,version,owner_account_id,updated_at AS "updatedAt",true AS "ownerAvailable"',
            [id, tenant, step.state, owner, body.version]
          );
          if (!updated.rowCount)
            return {
              result: "conflict" as const,
              audit: { outcome: "noop", safeDetails: { reasonCode: "version-or-state-conflict" } }
            };
          await client.query(
            "INSERT INTO nelyo_foundation.synthetic_operator_exception_history(exception_id,version,actor_account_id,action,reason) VALUES($1,$2,$3,$4,$5)",
            [id, updated.rows[0].version, ctx.identity.accountId, action, reason]
          );
          return {
            result: expose(updated.rows[0]!, ctx.identity.accountId),
            audit: {
              outcome: "committed",
              safeDetails: { reasonCode: reason, version: updated.rows[0].version }
            }
          };
        }
      });
      return result;
    }
  };
}
