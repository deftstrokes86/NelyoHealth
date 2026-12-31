import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand,
  type CommandAuditOutcome
} from "@nelyohealth/database";
import type { ActingContext } from "../acting-context-resolver.js";
import { isPatient } from "./synthetic-identity-rules.js";
import {
  allocationState,
  localFamilyFundingScope,
  parseFamilyFundingCommand,
  type FamilyFundingCommand
} from "./family-funding-rules.js";

type Scope = NonNullable<ReturnType<typeof localFamilyFundingScope>>;
type Result = { reference: string; state: string } | "conflict" | "invalid" | null;
type Plan = {
  plan_id: string;
  sponsor_account_id: string;
  kind: "family" | "diaspora";
  budget_minor: string;
  auto_approve_up_to_minor: string;
  period_days: 30 | 365;
  expires_at: Date;
  active: boolean;
};
type Member = {
  member_id: string;
  plan_id: string;
  beneficiary_account_id: string;
  status: string;
};
type Allocation = {
  allocation_id: string;
  member_id: string;
  plan_id: string;
  payment_id: string;
  amount_minor: string;
  status: string;
};
const planColumns =
  "plan_id,sponsor_account_id,kind,budget_minor,auto_approve_up_to_minor,period_days,expires_at,(closed_at IS NULL AND expires_at>NOW()) AS active";
const memberColumns = "member_id,plan_id,beneficiary_account_id,status";
const allocationColumns = "allocation_id,member_id,plan_id,payment_id,amount_minor,status";
const live = ["pending-review", "approved-fixture"];

async function verifiedAdult(
  db: PoolClient,
  account: string,
  session?: { personId: string; sessionId: string }
) {
  const result = await db.query<{ person_id: string }>(
    `SELECT a.person_id FROM nelyo_identity.user_account a
      JOIN nelyo_identity.person p ON p.id=a.person_id
      WHERE a.id=$1 AND a.status='active' AND a.patient_self_service
      AND a.email_activated_at IS NOT NULL AND a.identity_verified_at IS NOT NULL
      AND a.login_email LIKE '%@example.invalid'
      AND p.date_of_birth<=CURRENT_DATE - INTERVAL '18 years'
      ${session ? "AND p.id=$2 AND EXISTS (SELECT 1 FROM nelyo_identity.session s WHERE s.id=$3 AND s.user_account_id=a.id AND s.status='active' AND s.expires_at>NOW() AND s.active_tenant_id IS NULL FOR SHARE)" : ""}
      FOR SHARE OF a,p`,
    session ? [account, session.personId, session.sessionId] : [account]
  );
  return result.rows[0]?.person_id ?? null;
}

async function ownActor(db: PoolClient, scope: Scope, ctx: ActingContext) {
  if (!isPatient(ctx) || ctx.identity.accountId === scope.reviewer) return false;
  const org = await db.query(
    "SELECT id FROM nelyo_tenancy.organization WHERE id=$1 AND status='active' FOR SHARE",
    [scope.tenant]
  );
  return Boolean(
    org.rowCount &&
    (await verifiedAdult(db, ctx.identity.accountId, {
      personId: ctx.identity.personId,
      sessionId: ctx.sessionId
    }))
  );
}

async function lockPlan(db: PoolClient, scope: Scope, planId: string, sponsor?: string) {
  return (
    (
      await db.query<Plan>(
        `SELECT ${planColumns} FROM nelyo_foundation.synthetic_family_plan WHERE tenant_id=$1 AND plan_id=$2 ${sponsor ? "AND sponsor_account_id=$3" : ""} FOR UPDATE`,
        sponsor ? [scope.tenant, planId, sponsor] : [scope.tenant, planId]
      )
    ).rows[0] ?? null
  );
}

async function memberPlan(
  db: PoolClient,
  scope: Scope,
  actor: string,
  memberId: string,
  permission: "beneficiary" | "either"
) {
  // Scope discovery to the actor before locking or reading the plan.
  const authorized = (
    await db.query<Member>(
      `SELECT m.* FROM nelyo_foundation.synthetic_family_member m JOIN nelyo_foundation.synthetic_family_plan p ON p.plan_id=m.plan_id
      WHERE p.tenant_id=$1 AND m.member_id=$2 AND (m.beneficiary_account_id=$3 ${permission === "either" ? "OR p.sponsor_account_id=$3" : ""})`,
      [scope.tenant, memberId, actor]
    )
  ).rows[0];
  if (!authorized) return null;
  const plan = await lockPlan(db, scope, authorized.plan_id);
  if (!plan) return null;
  const member = (
    await db.query<Member>(
      `SELECT ${memberColumns} FROM nelyo_foundation.synthetic_family_member WHERE member_id=$1 AND plan_id=$2 FOR UPDATE`,
      [memberId, plan.plan_id]
    )
  ).rows[0];
  return member ? { plan, member } : null;
}

async function reserved(db: PoolClient, planId: string) {
  const { rows } = await db.query<{ total: string }>(
    "SELECT COALESCE(SUM(amount_minor),0)::text AS total FROM nelyo_foundation.synthetic_family_allocation WHERE plan_id=$1 AND status IN ('pending-review','approved-fixture')",
    [planId]
  );
  return Number(rows[0]!.total);
}

async function cancelReservations(db: PoolClient, planId: string, memberId?: string) {
  await db.query(
    `UPDATE nelyo_foundation.synthetic_family_allocation SET status='withdrawn',updated_at=NOW()
      WHERE plan_id=$1 AND status IN ('pending-review','approved-fixture') ${memberId ? "AND member_id=$2" : ""}`,
    memberId ? [planId, memberId] : [planId]
  );
}

async function exactQuote(db: PoolClient, tenant: string, paymentId: string, person: string) {
  // Patient chooses an existing consultation quote; money and patient scope derive server-side.
  return (
    (
      await db.query<{ amount_minor: string }>(
        `SELECT f.amount_minor FROM nelyo_foundation.synthetic_finance_payment f
     JOIN nelyo_appointment.appointment a ON a.appointment_id=f.order_id AND a.organization_ref=f.tenant_id
     WHERE f.tenant_id=$1 AND f.payment_id=$2 AND a.patient_ref=$3 AND f.state='quoted'
       AND a.status IN ('confirmed','checked-in','completed') FOR UPDATE OF f FOR SHARE OF a`,
        [tenant, paymentId, person]
      )
    ).rows[0] ?? null
  );
}

async function mutate(
  db: PoolClient,
  scope: Scope,
  actor: string,
  person: string,
  command: FamilyFundingCommand
): Promise<Result> {
  switch (command.action) {
    case "create": {
      const row = (
        await db.query<{ plan_id: string }>(
          `INSERT INTO nelyo_foundation.synthetic_family_plan(tenant_id,sponsor_account_id,kind,budget_minor,auto_approve_up_to_minor,period_days,expires_at)
         VALUES($1,$2,$3,$4,$5,$6,NOW()+($6::integer*INTERVAL '1 day')) RETURNING plan_id`,
          [
            scope.tenant,
            actor,
            command.kind,
            command.budgetMinor,
            command.autoApproveUpToMinor,
            command.periodDays
          ]
        )
      ).rows[0]!;
      return { reference: row.plan_id, state: "active" };
    }
    case "invite":
    case "close": {
      const plan = await lockPlan(db, scope, command.planId, actor);
      if (!plan) return null;
      if (!plan.active) return "conflict";
      if (command.action === "close") {
        await db.query(
          "UPDATE nelyo_foundation.synthetic_family_plan SET closed_at=NOW() WHERE plan_id=$1",
          [plan.plan_id]
        );
        await db.query(
          "UPDATE nelyo_foundation.synthetic_family_member SET status='revoked',ended_at=NOW() WHERE plan_id=$1 AND status IN ('invited','accepted')",
          [plan.plan_id]
        );
        await cancelReservations(db, plan.plan_id);
        return { reference: plan.plan_id, state: "closed" };
      }
      if (
        command.beneficiaryAccountId === actor ||
        command.beneficiaryAccountId === scope.reviewer ||
        !(await verifiedAdult(db, command.beneficiaryAccountId))
      )
        return null;
      const member = (
        await db.query<{ member_id: string }>(
          `INSERT INTO nelyo_foundation.synthetic_family_member(plan_id,beneficiary_account_id,status)
         VALUES($1,$2,'invited') ON CONFLICT DO NOTHING RETURNING member_id`,
          [plan.plan_id, command.beneficiaryAccountId]
        )
      ).rows[0];
      return member ? { reference: member.member_id, state: "invited" } : "conflict";
    }
    case "respond":
    case "revoke":
    case "request": {
      const pair = await memberPlan(
        db,
        scope,
        actor,
        command.memberId,
        command.action === "revoke" ? "either" : "beneficiary"
      );
      if (!pair) return null;
      const { plan, member } = pair;
      if (command.action === "revoke") {
        if (!["invited", "accepted"].includes(member.status)) return "conflict";
        await db.query(
          "UPDATE nelyo_foundation.synthetic_family_member SET status='revoked',ended_at=NOW() WHERE member_id=$1",
          [member.member_id]
        );
        await cancelReservations(db, plan.plan_id, member.member_id);
        return { reference: member.member_id, state: "revoked" };
      }
      if (!plan.active || !(await verifiedAdult(db, plan.sponsor_account_id))) return "conflict";
      if (command.action === "respond") {
        if (member.status !== "invited") return "conflict";
        const state = command.accept ? "accepted" : "declined";
        await db.query(
          `UPDATE nelyo_foundation.synthetic_family_member SET status=$2,
          funding_only_accepted_at=CASE WHEN $2='accepted' THEN NOW() ELSE NULL END,
          ended_at=CASE WHEN $2='declined' THEN NOW() ELSE NULL END WHERE member_id=$1`,
          [member.member_id, state]
        );
        return { reference: member.member_id, state };
      }
      if (member.status !== "accepted") return "conflict";
      const quote = await exactQuote(db, scope.tenant, command.paymentId, person);
      if (!quote) return null;
      const amount = Number(quote.amount_minor);
      const state = allocationState(
        amount,
        await reserved(db, plan.plan_id),
        Number(plan.auto_approve_up_to_minor),
        Number(plan.budget_minor)
      );
      if (!state) return "conflict";
      const request = (
        await db.query<{ allocation_id: string }>(
          `INSERT INTO nelyo_foundation.synthetic_family_allocation(plan_id,member_id,payment_id,amount_minor,status)
         VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING allocation_id`,
          [plan.plan_id, member.member_id, command.paymentId, amount, state]
        )
      ).rows[0];
      return request ? { reference: request.allocation_id, state } : "conflict";
    }
    case "decide":
    case "withdraw": {
      const match = (
        await db.query<Allocation>(
          `SELECT a.* FROM nelyo_foundation.synthetic_family_allocation a
         JOIN nelyo_foundation.synthetic_family_plan p ON p.plan_id=a.plan_id
         JOIN nelyo_foundation.synthetic_family_member m ON m.member_id=a.member_id
         WHERE p.tenant_id=$1 AND a.allocation_id=$2 AND (p.sponsor_account_id=$3 ${command.action === "withdraw" ? "OR m.beneficiary_account_id=$3" : ""})`,
          [scope.tenant, command.requestId, actor]
        )
      ).rows[0];
      if (!match) return null;
      const plan = await lockPlan(db, scope, match.plan_id);
      if (!plan) return null;
      const member = (
        await db.query<Member>(
          `SELECT ${memberColumns} FROM nelyo_foundation.synthetic_family_member WHERE member_id=$1 FOR UPDATE`,
          [match.member_id]
        )
      ).rows[0]!;
      const request = (
        await db.query<Allocation>(
          `SELECT ${allocationColumns} FROM nelyo_foundation.synthetic_family_allocation WHERE allocation_id=$1 FOR UPDATE`,
          [match.allocation_id]
        )
      ).rows[0]!;
      if (
        !live.includes(request.status) ||
        (command.action === "decide" && request.status !== "pending-review")
      )
        return "conflict";
      if (command.action === "decide") {
        if (!plan.active || member.status !== "accepted") return "conflict";
        if (command.approve) {
          const beneficiary = await verifiedAdult(db, member.beneficiary_account_id);
          const quote =
            beneficiary && (await exactQuote(db, scope.tenant, request.payment_id, beneficiary));
          if (!quote || quote.amount_minor !== request.amount_minor) return "conflict";
        }
      }
      const state =
        command.action === "withdraw"
          ? "withdrawn"
          : command.approve
            ? "approved-fixture"
            : "rejected";
      await db.query(
        "UPDATE nelyo_foundation.synthetic_family_allocation SET status=$2,updated_at=NOW() WHERE allocation_id=$1",
        [request.allocation_id, state]
      );
      return { reference: request.allocation_id, state };
    }
  }
}

export function createLocalFamilyFundingService(pool: Pool) {
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  return {
    async list(ctx: ActingContext) {
      const scope = localFamilyFundingScope(process.env, pool.options);
      if (!scope) return null;
      const db = await pool.connect();
      try {
        await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
        if (!(await ownActor(db, scope, ctx))) {
          await db.query("ROLLBACK");
          return null;
        }
        const actor = ctx.identity.accountId;
        const plans = (
          await db.query<Plan>(
            `SELECT ${planColumns} FROM nelyo_foundation.synthetic_family_plan p
          WHERE p.tenant_id=$1 AND (p.sponsor_account_id=$2 OR EXISTS(SELECT 1 FROM nelyo_foundation.synthetic_family_member m WHERE m.plan_id=p.plan_id AND m.beneficiary_account_id=$2))
          ORDER BY created_at DESC,plan_id LIMIT 100`,
            [scope.tenant, actor]
          )
        ).rows;
        const visible = [];
        for (const p of plans) {
          const sponsor = p.sponsor_account_id === actor;
          const active = p.active && Boolean(await verifiedAdult(db, p.sponsor_account_id));
          const members = (
            await db.query<Member>(
              `SELECT ${memberColumns} FROM nelyo_foundation.synthetic_family_member WHERE plan_id=$1 AND ($2 OR beneficiary_account_id=$3) ORDER BY invited_at DESC,member_id LIMIT 100`,
              [p.plan_id, sponsor, actor]
            )
          ).rows;
          const requests = (
            await db.query<Allocation & { quote_current: boolean }>(
              `SELECT a.*, (f.state='quoted' AND ap.status IN ('confirmed','checked-in','completed')) AS quote_current
             FROM nelyo_foundation.synthetic_family_allocation a
             JOIN nelyo_foundation.synthetic_family_member m ON m.member_id=a.member_id
             JOIN nelyo_foundation.synthetic_finance_payment f ON f.payment_id=a.payment_id
             JOIN nelyo_appointment.appointment ap ON ap.appointment_id=f.order_id
             WHERE a.plan_id=$1 AND ($2 OR m.beneficiary_account_id=$3) ORDER BY a.created_at DESC,a.allocation_id LIMIT 100`,
              [p.plan_id, sponsor, actor]
            )
          ).rows;
          visible.push({
            id: p.plan_id,
            kind: p.kind,
            role: sponsor ? "sponsor" : "beneficiary",
            active,
            budgetMinor: Number(p.budget_minor),
            autoApproveUpToMinor: Number(p.auto_approve_up_to_minor),
            periodDays: p.period_days,
            expiresAt: p.expires_at.toISOString(),
            availableMinor: sponsor
              ? Math.max(0, Number(p.budget_minor) - (await reserved(db, p.plan_id)))
              : null,
            members: members.map((m) => ({
              id: m.member_id,
              status: active
                ? m.status
                : ["invited", "accepted"].includes(m.status)
                  ? "inactive"
                  : m.status,
              canRevoke: ["invited", "accepted"].includes(m.status),
              // A beneficiary sees only their own membership; sponsor sees only the reference they supplied.
              ...(sponsor ? { beneficiaryAccountRef: m.beneficiary_account_id } : {})
            })),
            requests: requests.map((r) => ({
              id: r.allocation_id,
              memberId: r.member_id,
              amountMinor: Number(r.amount_minor),
              canWithdraw: live.includes(r.status),
              status:
                live.includes(r.status) && (!active || !r.quote_current) ? "unavailable" : r.status
            }))
          });
        }
        const quotes = (
          await db.query<{ payment_id: string; amount_minor: string }>(
            `SELECT f.payment_id,f.amount_minor FROM nelyo_foundation.synthetic_finance_payment f
           JOIN nelyo_appointment.appointment a ON a.appointment_id=f.order_id AND a.organization_ref=f.tenant_id
           WHERE f.tenant_id=$1 AND a.patient_ref=$2 AND f.state='quoted' AND a.status IN ('confirmed','checked-in','completed')
           ORDER BY f.updated_at DESC,f.payment_id LIMIT 50`,
            [scope.tenant, ctx.identity.personId]
          )
        ).rows;
        await db.query("COMMIT");
        return {
          synthetic: true,
          currency: "NGN",
          accountRef: actor,
          financialOnly: true,
          plans: visible,
          quotes: quotes.map((q) => ({ id: q.payment_id, amountMinor: Number(q.amount_minor) }))
        };
      } catch (e) {
        await db.query("ROLLBACK");
        throw e;
      } finally {
        db.release();
      }
    },
    async execute(ctx: ActingContext, body: unknown): Promise<Result> {
      const scope = localFamilyFundingScope(process.env, pool.options);
      if (!scope || !isPatient(ctx)) return null;
      const command = parseFamilyFundingCommand(body);
      if (!command) return "invalid";
      const actor = ctx.identity.accountId;
      const fingerprint = createHash("sha256").update(JSON.stringify(command)).digest("hex");
      const requestId = randomUUID();
      const { result } = await runTransactionalCommand({
        ...deps,
        command: {
          name: "family-funding.synthetic." + command.action,
          aggregateId:
            "planId" in command
              ? command.planId
              : "memberId" in command
                ? command.memberId
                : "requestId" in command
                  ? command.requestId
                  : command.idempotencyKey,
          action: command.action,
          actor: {
            accountRef: actor,
            personaKind: "personal",
            actorRole: "patient",
            tenantRef: null
          },
          safeContext: {
            requestId,
            correlationId: requestId,
            idempotencyKey: command.idempotencyKey,
            operationTag: "synthetic-family-funding-" + command.action
          }
        },
        work: async ({ client }): Promise<{ result: Result; audit: CommandAuditOutcome }> => {
          if (!(await ownActor(client, scope, ctx)))
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "actor-unavailable" } }
            };
          const inserted = await client.query(
            `INSERT INTO nelyo_foundation.synthetic_family_command(tenant_id,actor_account_id,idempotency_key,fingerprint)
            VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
            [scope.tenant, actor, command.idempotencyKey, fingerprint]
          );
          if (!inserted.rowCount) {
            const previous = (
              await client.query<{ fingerprint: string; result: { value: Result } }>(
                "SELECT fingerprint,result FROM nelyo_foundation.synthetic_family_command WHERE tenant_id=$1 AND actor_account_id=$2 AND idempotency_key=$3",
                [scope.tenant, actor, command.idempotencyKey]
              )
            ).rows[0]!;
            return {
              result: previous.fingerprint === fingerprint ? previous.result.value : "conflict",
              audit: {
                outcome: "noop",
                safeDetails: { reasonCode: "idempotent-replay-or-conflict" }
              }
            };
          }
          const value = await mutate(client, scope, actor, ctx.identity.personId, command);
          await client.query(
            "UPDATE nelyo_foundation.synthetic_family_command SET result=$4::jsonb WHERE tenant_id=$1 AND actor_account_id=$2 AND idempotency_key=$3",
            [scope.tenant, actor, command.idempotencyKey, JSON.stringify({ value })]
          );
          return {
            result: value,
            audit: {
              outcome: value && typeof value === "object" ? "committed" : "noop",
              safeDetails: {
                reasonCode:
                  value && typeof value === "object"
                    ? "fixture-state-recorded"
                    : "unavailable-or-conflict"
              }
            }
          };
        }
      });
      return result;
    }
  };
}
