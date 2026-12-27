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
import { localOperatorMfaConfig } from "../clinician-mfa-service.js";
import {
  operatorHasCapability,
  operatorHasCapabilityInTransaction
} from "./operator-capabilities.js";
import { localUuid } from "./synthetic-identity-rules.js";

const actions = {
  acknowledge: { from: "open", to: "acknowledged", reasons: ["investigation-started"] },
  resolve: {
    from: "acknowledged",
    to: "resolved",
    reasons: ["fixture-verified", "escalated-to-owner"]
  }
} as const;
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
      const { rows } = await pool.query(
        "SELECT id,kind,state,version,updated_at AS \"updatedAt\" FROM nelyo_foundation.synthetic_operator_exception WHERE tenant_id=$1 ORDER BY CASE state WHEN 'open' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END,updated_at DESC LIMIT 100",
        [tenant]
      );
      return rows;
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
        (body.action !== "acknowledge" && body.action !== "resolve") ||
        !Number.isSafeInteger(body.version) ||
        Number(body.version) < 1 ||
        Number(body.version) >= 2147483647 ||
        typeof body.reason !== "string"
      )
        return "invalid" as const;
      const action = body.action,
        reason = body.reason,
        step = actions[action];
      if (!(step.reasons as readonly string[]).includes(reason)) return "invalid" as const;
      const requestId = randomUUID();
      const { result } = await runTransactionalCommand({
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
          const existing = await client.query(
            "SELECT id FROM nelyo_foundation.synthetic_operator_exception WHERE id=$1 AND tenant_id=$2 FOR UPDATE",
            [id, tenant]
          );
          if (!existing.rowCount)
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "not-found" } }
            };
          const updated = await client.query(
            'UPDATE nelyo_foundation.synthetic_operator_exception SET state=$3,version=version+1,updated_at=NOW() WHERE id=$1 AND tenant_id=$2 AND version=$4 AND state=$5 RETURNING id,kind,state,version,updated_at AS "updatedAt"',
            [id, tenant, step.to, body.version, step.from]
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
            result: updated.rows[0],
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
