import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand
} from "@nelyohealth/database";
import {
  reserveBenefit,
  aggregateBenefits,
  type Plan,
  type Member,
  type Allocation,
  type AllocationResult
} from "./enterprise-benefit-rules.js";
import { localUuid } from "./synthetic-identity-rules.js";
type Actor = {
  actor: string;
  tenant: string;
  active: boolean;
  role: "benefit-admin" | "finance-reviewer" | "program-admin" | "program-reviewer";
};
type Row = {
  plan_id: string;
  tenant_ref: string;
  budget_minor: number;
  member_cap_minor: number;
  active: boolean;
  sponsor_kind: "employer" | "ngo" | "government";
  scope_ref: string | null;
  scope_review_state: "pending" | "approved-fixture";
  submitted_by: string | null;
  reviewed_by: string | null;
};
type MemberRow = {
  plan_id: string;
  member_id: string;
  active: boolean;
  participation_approved: boolean;
};
type AllocationRow = {
  allocation_id: string;
  plan_id: string;
  member_id: string;
  service_ref: string;
  amount_minor: number;
  command_key: string;
  state: "reserved" | "released";
};
const boundary = { fundingSecured: false, clinicalAccess: false, livePayment: false } as const;
type ReleaseResult = { status: "released" | "replay" | "conflict" } & typeof boundary;
const toPlan = (row: Row): Plan => ({
  id: row.plan_id,
  tenant: row.tenant_ref,
  budgetMinor: row.budget_minor,
  memberCapMinor: row.member_cap_minor,
  active:
    row.active && (row.sponsor_kind === "employer" || row.scope_review_state === "approved-fixture")
});
const managerMatches = (row: Row, actor: Actor) =>
  row.sponsor_kind === "employer" ? actor.role === "benefit-admin" : actor.role === "program-admin";
const toAllocation = (row: AllocationRow): Allocation => ({
  planId: row.plan_id,
  memberId: row.member_id,
  serviceRef: row.service_ref,
  amountMinor: row.amount_minor,
  key: row.command_key,
  state: row.state
});
/** Dormant internal fictional benefit allocation rehearsal, not an externally accessible HR service. */
export function createEnterpriseBenefitRehearsal(pool: Pool, env: NodeJS.ProcessEnv = process.env) {
  const enabled = () =>
    env.NELYO_LOCAL_ENTERPRISE_BENEFIT_REHEARSAL === "1" &&
    env.NELYO_DEPLOYMENT_ENV === "local" &&
    !env.RENDER &&
    pool.options.host === "127.0.0.1" &&
    !pool.options.ssl &&
    /^nelyohealth_synthetic_[a-z0-9_]+$/.test(pool.options.database ?? "");
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  const valid = (actor: Actor, planId: string) =>
    enabled() &&
    actor.active &&
    [actor.actor, actor.tenant, planId].every((x) => localUuid.test(x));
  async function loadPlan(db: PoolClient, planId: string, tenant: string, lock = false) {
    return (
      await db.query<Row>(
        "SELECT * FROM nelyo_foundation.synthetic_benefit_plan WHERE plan_id=$1 AND tenant_ref=$2" +
          (lock ? " FOR UPDATE" : ""),
        [planId, tenant]
      )
    ).rows[0];
  }
  async function allocations(db: PoolClient, planId: string, tenant: string) {
    return (
      await db.query<AllocationRow>(
        "SELECT a.* FROM nelyo_foundation.synthetic_benefit_allocation a JOIN nelyo_foundation.synthetic_benefit_plan p ON p.plan_id=a.plan_id WHERE a.plan_id=$1 AND p.tenant_ref=$2",
        [planId, tenant]
      )
    ).rows;
  }
  function descriptor(actor: Actor, planId: string, action: string, key: string) {
    const requestId = randomUUID();
    return {
      name: "benefits.synthetic-enterprise." + action,
      aggregateId: planId,
      action,
      actor: {
        accountRef: actor.actor,
        personaKind: "staff" as const,
        actorRole: actor.role,
        tenantRef: actor.tenant
      },
      safeContext: {
        requestId,
        correlationId: requestId,
        idempotencyKey: key,
        operationTag: "synthetic-benefit-" + action
      }
    };
  }
  return {
    async reserve(
      actor: Actor,
      planId: string,
      memberId: string,
      serviceRef: string,
      amountMinor: number,
      key: string
    ): Promise<AllocationResult | null> {
      if (
        !valid(actor, planId) ||
        !["benefit-admin", "program-admin"].includes(actor.role) ||
        ![memberId, serviceRef, key].every((x) => localUuid.test(x))
      )
        return null;
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        AllocationResult | null
      >({
        ...deps,
        command: descriptor(actor, planId, "reserve", key),
        work: async ({ client }) => {
          const row = await loadPlan(client, planId, actor.tenant, true);
          if (!row || !managerMatches(row, actor))
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "not-found" } }
            };
          const member = (
            await client.query<MemberRow>(
              "SELECT * FROM nelyo_foundation.synthetic_benefit_member WHERE plan_id=$1 AND member_id=$2 FOR SHARE",
              [planId, memberId]
            )
          ).rows[0];
          if (!member)
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "not-found" } }
            };
          const m: Member = {
            planId: member.plan_id,
            id: member.member_id,
            active: member.active,
            participationApproved: member.participation_approved
          };
          const next = reserveBenefit(
            toPlan(row),
            m,
            (await allocations(client, planId, actor.tenant)).map(toAllocation),
            serviceRef,
            amountMinor,
            key
          );
          if (next.status !== "reserved")
            return {
              result: next,
              audit: { outcome: "noop", safeDetails: { reasonCode: next.status } }
            };
          await client.query(
            "INSERT INTO nelyo_foundation.synthetic_benefit_allocation(allocation_id,plan_id,member_id,service_ref,amount_minor,command_key) VALUES($1,$2,$3,$4,$5,$6)",
            [randomUUID(), planId, memberId, serviceRef, amountMinor, key]
          );
          return {
            result: next,
            audit: { outcome: "committed", safeDetails: { state: "reserved" } }
          };
        }
      });
      return result;
    },
    async release(
      actor: Actor,
      planId: string,
      memberId: string,
      serviceRef: string
    ): Promise<ReleaseResult | null> {
      if (
        !valid(actor, planId) ||
        !["benefit-admin", "program-admin"].includes(actor.role) ||
        ![memberId, serviceRef].every((x) => localUuid.test(x))
      )
        return null;
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        ReleaseResult | null
      >({
        ...deps,
        command: descriptor(actor, planId, "release", randomUUID()),
        work: async ({ client }) => {
          const plan = await loadPlan(client, planId, actor.tenant, true);
          if (!plan || !managerMatches(plan, actor))
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "not-found" } }
            };
          const row = (
            await client.query<AllocationRow>(
              "SELECT * FROM nelyo_foundation.synthetic_benefit_allocation WHERE plan_id=$1 AND member_id=$2 AND service_ref=$3 FOR UPDATE",
              [planId, memberId, serviceRef]
            )
          ).rows[0];
          if (!row)
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "not-found" } }
            };
          if (row.state === "released")
            return {
              result: { status: "replay", ...boundary },
              audit: { outcome: "noop", safeDetails: { reasonCode: "replay" } }
            };
          const updated = await client.query(
            "UPDATE nelyo_foundation.synthetic_benefit_allocation SET state='released',released_at=NOW() WHERE allocation_id=$1 AND plan_id=$2 AND member_id=$3 AND state='reserved'",
            [row.allocation_id, planId, memberId]
          );
          if (updated.rowCount !== 1) throw Error("fixture-benefit-version-conflict");
          return {
            result: { status: "released", ...boundary },
            audit: { outcome: "committed", safeDetails: { state: "released" } }
          };
        }
      });
      return result;
    },
    async reviewProgramScope(
      actor: Actor,
      planId: string,
      scopeRef: string
    ): Promise<({ status: "approved-fixture" | "conflict" } & typeof boundary) | null> {
      if (!valid(actor, planId) || actor.role !== "program-reviewer" || !localUuid.test(scopeRef))
        return null;
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        ({ status: "approved-fixture" | "conflict" } & typeof boundary) | null
      >({
        ...deps,
        command: descriptor(actor, planId, "review-program-scope", randomUUID()),
        work: async ({ client }) => {
          const row = await loadPlan(client, planId, actor.tenant, true);
          if (!row || row.sponsor_kind === "employer" || row.scope_ref !== scopeRef)
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "not-found" } }
            };
          if (
            !row.active ||
            row.scope_review_state !== "pending" ||
            row.submitted_by === actor.actor
          )
            return {
              result: { status: "conflict", ...boundary },
              audit: {
                outcome: "noop",
                safeDetails: { reasonCode: "independent-scope-review-required" }
              }
            };
          const updated = await client.query(
            "UPDATE nelyo_foundation.synthetic_benefit_plan SET scope_review_state='approved-fixture',reviewed_by=$3 WHERE plan_id=$1 AND tenant_ref=$2 AND scope_ref=$4 AND scope_review_state='pending'",
            [planId, actor.tenant, actor.actor, scopeRef]
          );
          if (updated.rowCount !== 1) throw Error("fixture-program-review-conflict");
          return {
            result: { status: "approved-fixture", ...boundary },
            audit: {
              outcome: "committed",
              safeDetails: { scopeState: "approved-fixture", sponsorKind: row.sponsor_kind }
            }
          };
        }
      });
      return result;
    },
    async summary(actor: Actor, planId: string) {
      if (
        !valid(actor, planId) ||
        !["benefit-admin", "finance-reviewer", "program-admin"].includes(actor.role)
      )
        return null;
      const client = await pool.connect();
      try {
        const row = await loadPlan(client, planId, actor.tenant);
        if (!row || (actor.role !== "finance-reviewer" && !managerMatches(row, actor))) return null;
        return aggregateBenefits(
          toPlan(row),
          (await allocations(client, planId, actor.tenant)).map(toAllocation)
        );
      } finally {
        client.release();
      }
    }
  };
}
