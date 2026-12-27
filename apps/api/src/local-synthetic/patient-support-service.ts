import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand,
  syntheticAccount
} from "@nelyohealth/database";
import type { ActingContext } from "../acting-context-resolver.js";
import { localOperatorMfaConfig } from "../clinician-mfa-service.js";
import {
  operatorHasCapability,
  operatorHasCapabilityInTransaction
} from "./operator-capabilities.js";
import { isPatient, localReviewScope, localUuid } from "./synthetic-identity-rules.js";
import {
  nextSupportState,
  parseSupportAction,
  parseSupportRequest,
  type SupportKind,
  type SupportState
} from "./patient-support-rules.js";

type Scope = { operatorTenant: string; reviewTenant: string; reviewer: string };
type CaseRow = {
  id: string;
  account_id: string;
  person_id: string;
  kind: SupportKind;
  state: SupportState;
  version: number;
  identity_review_id: string | null;
  acknowledged_at: Date | null;
  updated_at: Date;
};
const columns =
  "id,account_id,person_id,kind,state,version,identity_review_id,acknowledged_at,updated_at";
const expose = (row: CaseRow) => ({
  id: row.id,
  kind: row.kind,
  state: row.state,
  version: row.version,
  patientAcknowledged: row.acknowledged_at !== null,
  updatedAt: row.updated_at,
  // A handoff is NOT a recovery authorization; no route changes authentication.
  recoveryResetAvailable: false
});

export function createPatientSupportService(pool: Pool) {
  const ops = localOperatorMfaConfig(pool);
  const review = localReviewScope(process.env, pool.options);
  const scope: Scope | null =
    process.env.NELYO_LOCAL_PATIENT_SUPPORT === "1" &&
    ops &&
    review &&
    ops.tenantId !== review.tenant
      ? { operatorTenant: ops.tenantId, reviewTenant: review.tenant, reviewer: review.reviewer }
      : null;

  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  const validIds = (ctx: ActingContext) =>
    [ctx.identity.accountId, ctx.identity.personId, ctx.sessionId].every((id) =>
      localUuid.test(id)
    );
  const patientAllowed = (ctx: ActingContext) =>
    Boolean(scope && validIds(ctx) && isPatient(ctx) && ctx.identity.accountId !== scope.reviewer);
  const operatorAllowed = async (ctx: ActingContext, manage: boolean) =>
    Boolean(
      scope &&
      validIds(ctx) &&
      ctx.identity.accountId !== scope.reviewer &&
      ctx.sessionStatus === "active" &&
      ctx.authLevel === "elevated" &&
      ctx.activeTenantValid &&
      ctx.workspace === "organization" &&
      ctx.activeTenantId === scope.operatorTenant &&
      ctx.persona.actorRoles.includes("platform-admin") &&
      (await operatorHasCapability(pool, ctx, manage ? "patients.manage" : "patients.read"))
    );

  async function patientCurrent(client: PoolClient, ctx: ActingContext, lock = false) {
    if (!patientAllowed(ctx)) return false;
    if (!(await syntheticAccount(client, ctx.identity.accountId, ctx.identity.personId, lock)))
      return false;
    const session = await client.query(
      `SELECT id FROM nelyo_identity.session
       WHERE id=$1 AND user_account_id=$2 AND active_tenant_id IS NULL AND status='active'
         AND expires_at>NOW() AND auth_level=$3 ${lock ? "FOR UPDATE" : ""}`,
      [ctx.sessionId, ctx.identity.accountId, ctx.authLevel]
    );
    return session.rowCount === 1;
  }

  async function staffCurrent(
    client: PoolClient,
    scoped: Scope,
    ctx: ActingContext,
    manage: boolean
  ) {
    if (ctx.activeTenantId !== scoped.operatorTenant) return false;
    if (
      !(await operatorHasCapabilityInTransaction(
        client,
        ctx,
        manage ? "patients.manage" : "patients.read"
      ))
    )
      return false;
    const actor = await client.query(
      "SELECT id FROM nelyo_identity.user_account WHERE id=$1 AND person_id=$2 AND status='active' AND login_email LIKE '%@example.invalid' FOR SHARE",
      [ctx.identity.accountId, ctx.identity.personId]
    );
    return actor.rowCount === 1;
  }

  async function verifiedReview(client: PoolClient, scoped: Scope, row: CaseRow, operator: string) {
    // Verify the independent, existing reviewer event, not an operator-supplied assertion.
    if (scoped.reviewer === operator || scoped.reviewer === row.account_id) return null;
    const proof = await client.query<{ review_id: string }>(
      `SELECT i.review_id FROM nelyo_identity.synthetic_id_review i
       JOIN nelyo_identity.synthetic_id_review_history h ON h.review_id=i.review_id AND h.version=i.version
       JOIN nelyo_identity.user_account a ON a.id=i.account_id AND a.person_id=i.person_id
       WHERE i.tenant_id=$1 AND i.reviewer_id=$2 AND i.account_id=$3 AND i.person_id=$4
         AND i.state='approved' AND h.state='approved' AND h.actor_id=i.reviewer_id
         AND a.identity_verified_at IS NOT NULL
       FOR SHARE OF i,h`,
      [scoped.reviewTenant, scoped.reviewer, row.account_id, row.person_id]
    );
    return proof.rows[0]?.review_id ?? null;
  }

  async function activeFactor(client: PoolClient, account: string) {
    const { rows } = await client.query<{ active: boolean }>(
      "SELECT EXISTS(SELECT 1 FROM nelyo_identity.patient_totp WHERE user_account_id=$1 AND revoked_at IS NULL) AS active",
      [account]
    );
    return rows[0]?.active === true;
  }

  async function readCases(ctx: ActingContext, actor: "patient" | "operator") {
    if (
      !scope ||
      (actor === "patient" ? !patientAllowed(ctx) : !(await operatorAllowed(ctx, false)))
    )
      return null;
    const scoped = scope;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const allowed =
        actor === "patient"
          ? await patientCurrent(client, ctx)
          : await staffCurrent(client, scoped, ctx, false);
      if (!allowed) {
        await client.query("ROLLBACK");
        return null;
      }
      const result = await client.query<CaseRow>(
        `SELECT ${columns} FROM nelyo_foundation.synthetic_patient_support_case
          WHERE operator_tenant_id=$1 AND review_tenant_id=$2
          ${actor === "patient" ? "AND account_id=$3 AND person_id=$4" : "AND account_id<>$3 AND person_id<>$4"}
          ORDER BY updated_at DESC,id LIMIT 100`,
        [scoped.operatorTenant, scoped.reviewTenant, ctx.identity.accountId, ctx.identity.personId]
      );
      await client.query("COMMIT");
      return result.rows.map(expose);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  const safeCommand = (
    scoped: Scope,
    ctx: ActingContext,
    id: string,
    action: string,
    actor: "patient" | "operator"
  ) => {
    const requestId = randomUUID();
    return {
      name: "operations.synthetic-patient-support." + action,
      aggregateId: id,
      action,
      actor: {
        accountRef: ctx.identity.accountId,
        personaKind: actor === "operator" ? "staff" : "personal",
        actorRole: actor === "operator" ? "platform-admin" : "patient",
        tenantRef: actor === "operator" ? scoped.operatorTenant : null
      },
      safeContext: {
        requestId,
        correlationId: requestId,
        idempotencyKey: requestId,
        operationTag: "synthetic-support-" + action
      }
    };
  };

  return {
    patientCases: (ctx: ActingContext) => readCases(ctx, "patient"),
    operatorCases: (ctx: ActingContext) => readCases(ctx, "operator"),
    async request(ctx: ActingContext, value: unknown) {
      if (!scope || !patientAllowed(ctx)) return null;
      const kind = parseSupportRequest(value);
      if (!kind) return "invalid" as const;
      const scoped = scope;
      const id = randomUUID();
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        ReturnType<typeof expose> | null | "conflict"
      >({
        ...deps,
        command: safeCommand(scoped, ctx, id, "request", "patient"),
        work: async ({ client }) => {
          if (!(await patientCurrent(client, ctx, true))) {
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "ineligible" } }
            };
          }
          if (
            kind === "lost-authenticator" &&
            !(await activeFactor(client, ctx.identity.accountId))
          ) {
            return {
              result: "conflict" as const,
              audit: { outcome: "noop", safeDetails: { reasonCode: "factor-not-active" } }
            };
          }
          const created = await client.query<CaseRow>(
            `INSERT INTO nelyo_foundation.synthetic_patient_support_case
              (id,operator_tenant_id,review_tenant_id,account_id,person_id,kind)
             VALUES($1,$2,$3,$4,$5,$6)
             ON CONFLICT (operator_tenant_id,review_tenant_id,account_id,kind)
               WHERE state NOT IN ('closed','cancelled') DO NOTHING RETURNING ${columns}`,
            [
              id,
              scoped.operatorTenant,
              scoped.reviewTenant,
              ctx.identity.accountId,
              ctx.identity.personId,
              kind
            ]
          );
          const row = created.rows[0];
          if (!row)
            return {
              result: "conflict" as const,
              audit: { outcome: "noop", safeDetails: { reasonCode: "active-case-exists" } }
            };
          await client.query(
            "INSERT INTO nelyo_foundation.synthetic_patient_support_history(case_id,version,actor_account_id,action,to_state) VALUES($1,1,$2,'request','open')",
            [id, ctx.identity.accountId]
          );
          return {
            result: expose(row),
            audit: { outcome: "committed", safeDetails: { version: row.version } }
          };
        }
      });
      return result;
    },
    async change(ctx: ActingContext, id: string, value: unknown, actor: "patient" | "operator") {
      if (
        !scope ||
        !localUuid.test(id) ||
        (actor === "patient" ? !patientAllowed(ctx) : !(await operatorAllowed(ctx, true)))
      )
        return null;
      const scoped = scope;
      const body = parseSupportAction(value, actor);
      if (!body) return "invalid" as const;
      const { action, version } = body;
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        ReturnType<typeof expose> | null | "conflict"
      >({
        ...deps,
        command: safeCommand(scoped, ctx, id, action, actor),
        work: async ({ client }) => {
          const noop = (reasonCode: string, result: null | "conflict" = null) => ({
            result,
            audit: { outcome: "noop", safeDetails: { reasonCode } }
          });
          if (actor === "patient") {
            if (!(await patientCurrent(client, ctx, true))) return noop("ineligible");
          } else {
            if (!(await staffCurrent(client, scoped, ctx, true))) return noop("ineligible");
            // Lock the target account before the case to share lock ordering with patients.
            const target = await client.query<{ account_id: string; person_id: string }>(
              `SELECT account_id,person_id FROM nelyo_foundation.synthetic_patient_support_case
                WHERE id=$1 AND operator_tenant_id=$2 AND review_tenant_id=$3
                  AND account_id<>$4 AND person_id<>$5`,
              [
                id,
                scoped.operatorTenant,
                scoped.reviewTenant,
                ctx.identity.accountId,
                ctx.identity.personId
              ]
            );
            const owner = target.rows[0];
            if (
              !owner ||
              !(await syntheticAccount(client, owner.account_id, owner.person_id, true))
            )
              return noop("not-found");
          }
          const existing = await client.query<CaseRow>(
            `SELECT ${columns} FROM nelyo_foundation.synthetic_patient_support_case
              WHERE id=$1 AND operator_tenant_id=$2 AND review_tenant_id=$3
              ${actor === "patient" ? "AND account_id=$4 AND person_id=$5" : "AND account_id<>$4 AND person_id<>$5"}
              FOR UPDATE`,
            [
              id,
              scoped.operatorTenant,
              scoped.reviewTenant,
              ctx.identity.accountId,
              ctx.identity.personId
            ]
          );
          const row = existing.rows[0];
          if (!row) return noop("not-found");
          const next = nextSupportState(row.state, action, actor);
          if (!next || row.version !== version)
            return noop("version-or-state-conflict", "conflict");
          let reviewId = row.identity_review_id;
          if (row.kind === "lost-authenticator" && action === "route") {
            reviewId = await verifiedReview(client, scoped, row, ctx.identity.accountId);
            if (!reviewId || !(await activeFactor(client, row.account_id)))
              return noop("independent-review-required", "conflict");
          }
          if (row.kind === "lost-authenticator" && action === "acknowledge") {
            if (
              ctx.authLevel !== "elevated" ||
              !reviewId ||
              (await verifiedReview(client, scoped, row, ctx.identity.accountId)) !== reviewId ||
              !(await activeFactor(client, row.account_id))
            )
              return noop("verified-patient-participation-required", "conflict");
          }
          const updated = await client.query<CaseRow>(
            `UPDATE nelyo_foundation.synthetic_patient_support_case
              SET state=$4,version=version+1,updated_at=NOW(),identity_review_id=$6,
                acknowledged_at=CASE WHEN $4='handoff-ready' THEN NOW() ELSE acknowledged_at END
              WHERE id=$1 AND operator_tenant_id=$2 AND review_tenant_id=$3 AND version=$5
              RETURNING ${columns}`,
            [id, scoped.operatorTenant, scoped.reviewTenant, next, version, reviewId]
          );
          const changed = updated.rows[0];
          if (!changed) return noop("version-or-state-conflict", "conflict");
          await client.query(
            `INSERT INTO nelyo_foundation.synthetic_patient_support_history
              (case_id,version,actor_account_id,action,from_state,to_state) VALUES($1,$2,$3,$4,$5,$6)`,
            [id, changed.version, ctx.identity.accountId, action, row.state, next]
          );
          return {
            result: expose(changed),
            audit: { outcome: "committed", safeDetails: { version: changed.version } }
          };
        }
      });
      return result;
    }
  };
}
