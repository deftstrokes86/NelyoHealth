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
import { isAssignedReviewer, localReviewScope, localUuid } from "./synthetic-identity-rules.js";
import { validDiscoveryPoint } from "./pharmacy-inventory-service.js";
import { validFixtureTest } from "./diagnostics-rules.js";
const uuid = (v: unknown): v is string => typeof v === "string" && localUuid.test(v);
const label = (v: unknown): v is string =>
  typeof v === "string" && /^SYN-[A-Za-z0-9 -]{1,60}$/.test(v);
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
export function createDiagnosticManagementService(pool: Pool, env = process.env) {
  const scope = env.NELYO_LOCAL_DIAGNOSTICS === "1" ? localReviewScope(env, pool.options) : null;
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  async function role(db: PoolClient, ctx: ActingContext, roleCode: string) {
    if (
      !scope ||
      ctx.sessionStatus !== "active" ||
      ctx.workspace !== "organization" ||
      ctx.authLevel !== "elevated" ||
      !ctx.activeTenantValid ||
      !ctx.persona.actorRoles.includes(roleCode)
    )
      return false;
    return (
      (
        await db.query(
          `SELECT 1 FROM nelyo_identity.user_account a JOIN nelyo_identity.session s ON s.user_account_id=a.id
   JOIN nelyo_tenancy.organization_membership m ON m.person_id=a.person_id AND m.organization_id=$3
   JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=m.organization_id
   JOIN nelyo_tenancy.organization o ON o.id=m.organization_id
   WHERE a.id=$1 AND a.person_id=$2 AND a.status='active' AND a.login_email LIKE '%@example.invalid' AND s.id=$4 AND s.status='active' AND s.active_tenant_id=$3 AND s.auth_level='elevated' AND s.expires_at>NOW() AND m.status='active' AND r.status='active' AND r.role_code=$5 AND o.status='active' AND ($5<>'organization-admin' OR (o.organization_type='laboratory' AND r.facility_id IS NULL)) FOR SHARE OF a,s,m,r,o`,
          [
            ctx.identity.accountId,
            ctx.identity.personId,
            ctx.activeTenantId,
            ctx.sessionId,
            roleCode
          ]
        )
      ).rowCount! > 0
    );
  }
  async function tx<T>(
    ctx: ActingContext,
    action: string,
    work: (db: PoolClient, reviewer: boolean) => Promise<T | null | "invalid" | "conflict">
  ) {
    if (!scope) return null;
    const id = randomUUID(),
      safeContext = {
        requestId: id,
        correlationId: id,
        idempotencyKey: id,
        operationTag: "local-diagnostics.management." + action
      };
    const { result } = await runTransactionalCommand({
      ...deps,
      command: {
        name: "local-diagnostics.management." + action,
        aggregateId: id,
        action,
        actor: {
          accountRef: ctx.identity.accountId,
          personaKind: "staff",
          actorRole: ctx.persona.actorRole,
          tenantRef: ctx.activeTenantId
        },
        safeContext
      },
      work: async (command) => {
        await command.client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [
          "synthetic-diagnostics:" + scope.tenant
        ]);
        const review =
          isAssignedReviewer(ctx, scope) && (await role(command.client, ctx, "clinician"));
        const allowed = review || (await role(command.client, ctx, "organization-admin"));
        const answer = allowed ? await work(command.client, review) : null;
        return {
          result: answer,
          audit: {
            outcome:
              answer === null
                ? "denied"
                : answer === "invalid" || answer === "conflict"
                  ? "noop"
                  : "committed"
          }
        };
      }
    });
    return result;
  }
  return {
    dashboard: (ctx: ActingContext) =>
      tx(ctx, "dashboard", async (db, review) => {
        const branches = (
          await db.query(
            `SELECT b.branch_id,b.provider_display_name,b.verified,b.lab_org_id FROM nelyo_marketplace.synthetic_lab_branch b WHERE b.care_tenant_id=$1 AND ($2 OR b.lab_org_id=$3) ORDER BY b.provider_display_name`,
            [scope!.tenant, review, ctx.activeTenantId]
          )
        ).rows;
        const ids = branches.map((b) => b.branch_id);
        const roster = (
          await db.query(
            "SELECT branch_id,account_id,verified,qualified_reviewer FROM nelyo_marketplace.synthetic_lab_staff WHERE branch_id=ANY($1::uuid[])",
            [ids]
          )
        ).rows;
        const slots = (
          await db.query(
            "SELECT slot_id,branch_id,test_code,starts_at,price_minor,enabled FROM nelyo_marketplace.synthetic_lab_slot WHERE branch_id=ANY($1::uuid[]) ORDER BY starts_at LIMIT 100",
            [ids]
          )
        ).rows;
        const catalog = (
          await db.query(
            "SELECT code,display_name,self_request_allowed,enabled FROM nelyo_marketplace.synthetic_lab_catalog ORDER BY code"
          )
        ).rows;
        const facilities = review
          ? []
          : (
              await db.query(
                "SELECT id,display_name FROM nelyo_tenancy.facility WHERE organization_id=$1 AND status='active'",
                [ctx.activeTenantId]
              )
            ).rows;
        return {
          reviewer: review,
          branches,
          roster,
          slots,
          catalog,
          facilities,
          syntheticOnly: true
        };
      }),
    command: (ctx: ActingContext, raw: unknown) =>
      tx(ctx, "command", async (db, review) => {
        const b = object(raw);
        if (typeof b.action !== "string") return "invalid";
        if (b.action === "catalog") {
          if (!review) return null;
          if (
            Object.keys(b).length !== 5 ||
            !validFixtureTest(b.code, false, false) ||
            !label(b.displayName) ||
            typeof b.selfRequestAllowed !== "boolean" ||
            typeof b.enabled !== "boolean"
          )
            return "invalid";
          await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_lab_catalog(code,display_name,self_request_allowed,enabled) VALUES($1,$2,$3,$4) ON CONFLICT(code) DO UPDATE SET display_name=EXCLUDED.display_name,self_request_allowed=EXCLUDED.self_request_allowed,enabled=EXCLUDED.enabled",
            [b.code, b.displayName, b.selfRequestAllowed, b.enabled]
          );
          return { saved: true };
        }
        if (!uuid(b.branchId)) return "invalid";
        if (b.action === "branch-request") {
          if (review) return null;
          if (
            Object.keys(b).length !== 5 ||
            !label(b.displayName) ||
            !validDiscoveryPoint(b.latitude, b.longitude)
          )
            return "invalid";
          if (
            !(
              await db.query(
                "SELECT 1 FROM nelyo_tenancy.facility WHERE id=$1 AND organization_id=$2 AND status='active' FOR SHARE",
                [b.branchId, ctx.activeTenantId]
              )
            ).rowCount
          )
            return null;
          const result = await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_lab_branch(branch_id,lab_org_id,care_tenant_id,provider_display_name,position) VALUES($1,$2,$3,$4,ST_SetSRID(ST_MakePoint($5,$6),4326)::geography) ON CONFLICT(branch_id) DO NOTHING",
            [b.branchId, ctx.activeTenantId, scope!.tenant, b.displayName, b.longitude, b.latitude]
          );
          return result.rowCount === 1 ? { saved: true } : "conflict";
        }
        const branch = (
          await db.query<{ lab_org_id: string; verified: boolean }>(
            "SELECT lab_org_id,verified FROM nelyo_marketplace.synthetic_lab_branch WHERE branch_id=$1 AND care_tenant_id=$2 AND ($3 OR lab_org_id=$4) FOR UPDATE",
            [b.branchId, scope!.tenant, review, ctx.activeTenantId]
          )
        ).rows[0];
        if (!branch) return null;
        if (b.action === "branch-review") {
          if (!review) return null;
          if (Object.keys(b).length !== 3 || typeof b.verified !== "boolean") return "invalid";
          await db.query(
            "UPDATE nelyo_marketplace.synthetic_lab_branch SET verified=$2 WHERE branch_id=$1",
            [b.branchId, b.verified]
          );
          return { saved: true };
        }
        if (b.action === "staff-request") {
          if (review) return null;
          if (Object.keys(b).length !== 3 || !uuid(b.accountId)) return "invalid";
          if (
            !(
              await db.query(
                `SELECT 1 FROM nelyo_identity.user_account a JOIN nelyo_tenancy.organization_membership m ON m.person_id=a.person_id AND m.organization_id=$2 JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=$2 WHERE a.id=$1 AND a.status='active' AND a.login_email LIKE '%@example.invalid' AND m.status='active' AND r.status='active' AND r.role_code='lab-technician' AND (r.facility_id IS NULL OR r.facility_id=$3)`,
                [b.accountId, branch.lab_org_id, b.branchId]
              )
            ).rowCount
          )
            return null;
          const result = await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_lab_staff(branch_id,account_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
            [b.branchId, b.accountId]
          );
          return result.rowCount === 1 ? { saved: true } : "conflict";
        }
        if (b.action === "staff-review") {
          if (!review) return null;
          if (
            Object.keys(b).length !== 5 ||
            !uuid(b.accountId) ||
            typeof b.verified !== "boolean" ||
            typeof b.qualifiedReviewer !== "boolean" ||
            (!b.verified && b.qualifiedReviewer)
          )
            return "invalid";
          const r = await db.query(
            "UPDATE nelyo_marketplace.synthetic_lab_staff SET verified=$3,qualified_reviewer=$4 WHERE branch_id=$1 AND account_id=$2",
            [b.branchId, b.accountId, b.verified, b.qualifiedReviewer]
          );
          return r.rowCount === 1 ? { saved: true } : null;
        }
        if (b.action === "slot") {
          if (review) return null;
          if (
            Object.keys(b).length !== 6 ||
            !validFixtureTest(b.testCode, false, false) ||
            typeof b.startsAt !== "string" ||
            !Number.isFinite(Date.parse(b.startsAt)) ||
            Date.parse(b.startsAt) <= Date.now() ||
            typeof b.priceMinor !== "number" ||
            !Number.isSafeInteger(b.priceMinor) ||
            b.priceMinor < 1 ||
            b.priceMinor > 100000000 ||
            typeof b.enabled !== "boolean"
          )
            return "invalid";
          if (!branch.verified) return "conflict";
          if (
            !(
              await db.query(
                "SELECT 1 FROM nelyo_marketplace.synthetic_lab_catalog WHERE code=$1 AND enabled",
                [b.testCode]
              )
            ).rowCount
          )
            return "invalid";
          const r = await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_lab_slot(branch_id,test_code,starts_at,price_minor,enabled) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
            [b.branchId, b.testCode, b.startsAt, b.priceMinor, b.enabled]
          );
          return r.rowCount === 1 ? { saved: true } : "conflict";
        }
        return "invalid";
      })
  };
}
