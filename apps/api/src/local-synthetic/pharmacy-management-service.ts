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
import { localReviewScope, localUuid } from "./synthetic-identity-rules.js";

type StaffAction = "assign" | "remove-branch" | "offboard";
export function createPharmacyManagementService(pool: Pool, env = process.env) {
  const scope = env.NELYO_LOCAL_PHARMACY === "1" ? localReviewScope(env, pool.options) : null;
  const tenant = env.NELYO_LOCAL_PHARMACY_TENANT;
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  async function owner(db: PoolClient, ctx: ActingContext) {
    if (
      !scope ||
      !tenant ||
      !localUuid.test(tenant) ||
      tenant === scope.tenant ||
      ctx.workspace !== "organization" ||
      ctx.activeTenantId !== tenant ||
      !ctx.activeTenantValid ||
      ctx.authLevel !== "elevated" ||
      !ctx.persona.actorRoles.includes("organization-admin")
    )
      return false;
    const result = await db.query(
      `SELECT o.id FROM nelyo_tenancy.organization o JOIN nelyo_tenancy.organization_membership m ON m.organization_id=o.id JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=o.id
      JOIN nelyo_identity.user_account a ON a.person_id=m.person_id JOIN nelyo_identity.session s ON s.user_account_id=a.id
      WHERE o.id=$1 AND o.organization_type='pharmacy' AND o.status='active' AND m.status='active' AND r.role_code='organization-admin' AND r.status='active' AND r.facility_id IS NULL
      AND a.id=$2 AND a.status='active' AND a.login_email LIKE '%@example.invalid' AND s.id=$3 AND s.active_tenant_id=o.id AND s.status='active' AND s.auth_level='elevated' AND s.expires_at>NOW() FOR SHARE OF o,m,r,a,s`,
      [tenant, ctx.identity.accountId, ctx.sessionId]
    );
    return (result.rowCount ?? 0) > 0;
  }
  async function tx<T>(ctx: ActingContext, action: string, work: (db: PoolClient) => Promise<T>) {
    if (!scope || !tenant) return null;
    const xid = randomUUID();
    const { result } = await runTransactionalCommand({
      ...deps,
      command: {
        name: "local-pharmacy.management." + action,
        action,
        aggregateId: xid,
        actor: {
          accountRef: ctx.identity.accountId,
          personaKind: "staff",
          actorRole: "organization-admin",
          tenantRef: ctx.activeTenantId
        },
        safeContext: {
          requestId: xid,
          correlationId: xid,
          idempotencyKey: xid,
          operationTag: "pharmacy-management"
        }
      },
      work: async ({ client }) => {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [
          "synthetic-pharmacy:" + scope.tenant
        ]);
        if (!(await owner(client, ctx))) return { result: null, audit: { outcome: "denied" } };
        const value = await work(client);
        return {
          result: value,
          audit: {
            outcome:
              value === null
                ? "denied"
                : value === "conflict" || value === "invalid"
                  ? "noop"
                  : "committed"
          }
        };
      }
    });
    return result;
  }
  async function invalidate(db: PoolClient, accountId: string, offboard: boolean) {
    await db.query(
      "UPDATE nelyo_identity.session SET status='revoked',revoked_at=NOW(),updated_at=NOW() WHERE user_account_id=$1 AND active_tenant_id=$2 AND status='active'",
      [accountId, tenant]
    );
    await db.query(
      "UPDATE nelyo_identity.clinician_mfa_challenge SET consumed_at=NOW() WHERE user_account_id=$1 AND tenant_id=$2 AND consumed_at IS NULL",
      [accountId, tenant]
    );
    if (offboard)
      await db.query(
        "UPDATE nelyo_identity.clinician_totp SET revoked_at=NOW() WHERE user_account_id=$1 AND tenant_id=$2 AND revoked_at IS NULL",
        [accountId, tenant]
      );
  }
  async function unassign(
    db: PoolClient,
    accountId: string,
    actorId: string,
    branchId: string | null
  ) {
    const result = await db.query(
      `WITH changed AS (
       UPDATE nelyo_marketplace.synthetic_pharmacy_order o SET assigned_pharmacist_id=NULL,version=o.version+1,updated_at=NOW()
       FROM nelyo_marketplace.synthetic_stock_hold h JOIN nelyo_marketplace.synthetic_inventory i ON i.inventory_id=h.inventory_id JOIN nelyo_marketplace.synthetic_pharmacy_branch b ON b.branch_id=i.branch_id
       WHERE o.hold_id=h.hold_id AND b.pharmacy_org_id=$1 AND o.assigned_pharmacist_id=$2 AND ($3::uuid IS NULL OR b.branch_id=$3)
       AND o.state IN ('submitted','clarification','accepted','fixture-paid','dispensed','handed-off')
       RETURNING o.order_id,o.version,o.state)
       INSERT INTO nelyo_marketplace.synthetic_pharmacy_order_history(order_id,version,state,actor_account_id) SELECT order_id,version,state,$4 FROM changed`,
      [tenant, accountId, branchId, actorId]
    );
    return result.rowCount ?? 0;
  }
  return {
    async dashboard(ctx: ActingContext) {
      return tx(ctx, "dashboard", async (db) => {
        const branches = (
          await db.query(
            `SELECT b.branch_id AS id,b.provider_display_name AS name,f.display_name AS "branchLabel",b.verified,f.status,
          COALESCE((SELECT sum(on_hand)::int FROM nelyo_marketplace.synthetic_inventory i WHERE i.branch_id=b.branch_id),0) AS "onHand",
          COALESCE((SELECT sum(reserved)::int FROM nelyo_marketplace.synthetic_inventory i WHERE i.branch_id=b.branch_id),0) AS reserved,
          (SELECT count(*)::int FROM nelyo_marketplace.synthetic_pharmacy_order o JOIN nelyo_marketplace.synthetic_stock_hold h ON h.hold_id=o.hold_id JOIN nelyo_marketplace.synthetic_inventory i ON i.inventory_id=h.inventory_id WHERE i.branch_id=b.branch_id AND o.state IN ('submitted','clarification','accepted','fixture-paid','dispensed','handed-off') AND o.assigned_pharmacist_id IS NULL) AS "unassignedOrders"
           FROM nelyo_marketplace.synthetic_pharmacy_branch b JOIN nelyo_tenancy.facility f ON f.id=b.branch_id WHERE b.pharmacy_org_id=$1 AND b.care_tenant_id=$2 ORDER BY b.provider_display_name,b.branch_id`,
            [tenant, scope!.tenant]
          )
        ).rows;
        const staff = (
          await db.query(
            `SELECT a.id,a.login_email AS email,c.status AS credential,c.staff_kind AS "staffKind",COALESCE(m.status,'not-assigned') AS employment,
         COALESCE((SELECT jsonb_agg(r.facility_id) FROM nelyo_tenancy.role_assignment r WHERE r.membership_id=m.id AND r.organization_id=$1 AND r.role_code=c.staff_kind AND r.status='active' AND r.facility_id IS NOT NULL),'[]'::jsonb) AS branches,
         EXISTS(SELECT 1 FROM nelyo_identity.clinician_totp t WHERE t.user_account_id=a.id AND t.tenant_id=$1 AND t.revoked_at IS NULL) AS "mfaReady"
         FROM nelyo_marketplace.synthetic_pharmacy_staff_credential c JOIN nelyo_identity.user_account a ON a.id=c.account_id LEFT JOIN nelyo_tenancy.organization_membership m ON m.person_id=a.person_id AND m.organization_id=c.pharmacy_org_id
         WHERE c.pharmacy_org_id=$1 ORDER BY a.login_email`,
            [tenant]
          )
        ).rows;
        return { branches, staff };
      });
    },
    async staff(ctx: ActingContext, accountId: string, action: StaffAction, branchId?: string) {
      if (
        !localUuid.test(accountId) ||
        accountId === ctx.identity.accountId ||
        (branchId && !localUuid.test(branchId))
      )
        return "invalid";
      return tx(ctx, "staff-" + action, async (db) => {
        const a = (
          await db.query<{
            person_id: string;
            status: string;
            credential: string;
            staff_kind: string;
          }>(
            `SELECT a.person_id,a.status,c.status AS credential,c.staff_kind FROM nelyo_identity.user_account a JOIN nelyo_marketplace.synthetic_pharmacy_staff_credential c ON c.account_id=a.id WHERE a.id=$1 AND c.pharmacy_org_id=$2 AND a.login_email LIKE '%@example.invalid' FOR UPDATE OF a,c`,
            [accountId, tenant]
          )
        ).rows[0];
        if (!a) return null;
        const m = (
          await db.query<{ id: string; status: string }>(
            "SELECT id,status FROM nelyo_tenancy.organization_membership WHERE organization_id=$1 AND person_id=$2 FOR UPDATE",
            [tenant, a.person_id]
          )
        ).rows[0];
        if (
          m &&
          (
            await db.query(
              "SELECT 1 FROM nelyo_tenancy.role_assignment WHERE membership_id=$1 AND organization_id=$2 AND status='active' AND role_code<>$3",
              [m.id, tenant, a.staff_kind]
            )
          ).rowCount
        )
          return null;
        if (action !== "offboard") {
          if (!branchId) return "invalid";
          const b = await db.query(
            "SELECT b.branch_id FROM nelyo_marketplace.synthetic_pharmacy_branch b JOIN nelyo_tenancy.facility f ON f.id=b.branch_id WHERE b.branch_id=$1 AND b.pharmacy_org_id=$2 AND b.care_tenant_id=$3 AND b.verified AND f.status='active' FOR SHARE OF b,f",
            [branchId, tenant, scope!.tenant]
          );
          if (b.rowCount !== 1) return null;
        }
        let rerouted = 0;
        if (action === "assign") {
          const ready = await db.query(
            "SELECT 1 FROM nelyo_identity.clinician_totp WHERE user_account_id=$1 AND tenant_id=$2 AND revoked_at IS NULL FOR SHARE",
            [accountId, tenant]
          );
          if (
            a.status !== "active" ||
            a.credential !== "verified-fixture" ||
            ready.rowCount !== 1 ||
            m?.status === "offboarded" ||
            m?.status === "suspended"
          )
            return "conflict";
          const membership =
            m?.id ??
            (
              await db.query<{ id: string }>(
                "INSERT INTO nelyo_tenancy.organization_membership(organization_id,person_id,status) VALUES($1,$2,'active') RETURNING id",
                [tenant, a.person_id]
              )
            ).rows[0]!.id;
          if (m?.status === "invited")
            await db.query(
              "UPDATE nelyo_tenancy.organization_membership SET status='active',updated_at=NOW() WHERE id=$1",
              [membership]
            );
          const already = await db.query(
            "SELECT 1 FROM nelyo_tenancy.role_assignment WHERE membership_id=$1 AND organization_id=$2 AND role_code=$4 AND status='active' AND (facility_id=$3 OR facility_id IS NULL)",
            [membership, tenant, branchId, a.staff_kind]
          );
          if (already.rowCount) return "conflict";
          await db.query(
            "INSERT INTO nelyo_tenancy.role_assignment(organization_id,facility_id,membership_id,role_code,status) VALUES($1,$2,$3,$4,'active')",
            [tenant, branchId, membership, a.staff_kind]
          );
          await invalidate(db, accountId, false);
        } else if (action === "remove-branch") {
          if (!m || m.status !== "active") return "conflict";
          const revoked = await db.query(
            "UPDATE nelyo_tenancy.role_assignment SET status='revoked',updated_at=NOW() WHERE membership_id=$1 AND organization_id=$2 AND facility_id=$3 AND role_code=$4 AND status='active'",
            [m.id, tenant, branchId, a.staff_kind]
          );
          if (!revoked.rowCount) return "conflict";
          await invalidate(db, accountId, false);
          rerouted = await unassign(db, accountId, ctx.identity.accountId, branchId!);
        } else if (action === "offboard") {
          if (!m || m.status !== "active" || branchId) return "conflict";
          await db.query(
            "UPDATE nelyo_tenancy.role_assignment SET status='revoked',updated_at=NOW() WHERE membership_id=$1 AND organization_id=$2 AND status='active'",
            [m.id, tenant]
          );
          await db.query(
            "UPDATE nelyo_tenancy.organization_membership SET status='offboarded',updated_at=NOW() WHERE id=$1",
            [m.id]
          );
          await invalidate(db, accountId, true);
          rerouted = await unassign(db, accountId, ctx.identity.accountId, null);
        } else return "invalid";
        await db.query(
          "INSERT INTO nelyo_marketplace.synthetic_pharmacy_staff_event(pharmacy_org_id,account_id,actor_account_id,branch_id,action) VALUES($1,$2,$3,$4,$5)",
          [tenant, accountId, ctx.identity.accountId, branchId ?? null, action]
        );
        return { action, rerouted };
      });
    },
    async requestBranch(ctx: ActingContext, name: string, latitude: number, longitude: number) {
      if (
        !/^SYN-[A-Za-z0-9 -]{2,60}$/.test(name) ||
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 ||
        Math.abs(longitude) > 180
      )
        return "invalid";
      return tx(ctx, "branch-request", async (db) => {
        const branch = (
          await db.query<{ id: string }>(
            "INSERT INTO nelyo_tenancy.facility(organization_id,display_name) VALUES($1,$2) RETURNING id",
            [tenant, name]
          )
        ).rows[0]!;
        await db.query(
          "INSERT INTO nelyo_marketplace.synthetic_pharmacy_branch(branch_id,pharmacy_org_id,care_tenant_id,provider_display_name,position,verified,pickup_enabled,delivery_enabled) VALUES($1,$2,$3,$4,ST_SetSRID(ST_MakePoint($5,$6),4326)::geography,false,false,false)",
          [branch.id, tenant, scope!.tenant, name, longitude, latitude]
        );
        return { id: branch.id, verified: false };
      });
    }
  };
}
