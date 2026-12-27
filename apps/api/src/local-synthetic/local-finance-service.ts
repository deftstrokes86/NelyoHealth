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
import { localOperatorMfaConfig } from "../clinician-mfa-service.js";
import { createPaymentDraft, type PaymentDraft } from "../payments.js";
import { transitionPaymentStatus } from "../payment-handlers.js";
import { createRefundDraft, type RefundDraft } from "../refunds.js";
import { transitionRefundStatus } from "../refund-handlers.js";
import {
  operatorHasCapability,
  operatorHasCapabilityInTransaction
} from "./operator-capabilities.js";
import { localUuid } from "./synthetic-identity-rules.js";

type Base = { idempotencyKey: string };
type Existing = Base & { paymentId: string; expectedVersion: number };
export type FinanceCommand =
  | (Base & { action: "quote"; appointmentId: string; amountMinor: number })
  | (Existing & { action: "payment-transition"; toStatus: PaymentDraft["status"] })
  | (Existing & { action: "request-refund"; amountMinor: number })
  | (Existing & { action: "refund-transition"; refundId: string; toStatus: RefundDraft["status"] })
  | (Existing & { action: "reconcile"; observedMinor: number })
  | (Existing & { action: "record-payout"; amountMinor: number })
  | (Existing & { action: "review-payout" });

const MAX = 1_000_000_000_000;
const numberIn = (x: unknown, min = 1, max = MAX): x is number =>
  typeof x === "number" && Number.isSafeInteger(x) && x >= min && x <= max;
const uuid = (x: unknown): x is string => typeof x === "string" && localUuid.test(x);
const paymentStates = ["initiated", "authorized", "settled", "failed"] as const;
const refundStates = [
  "eligibility-review",
  "approved",
  "processing",
  "completed",
  "failed"
] as const;

export function parseFinanceCommand(input: unknown): FinanceCommand | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const row = input as Record<string, unknown>;
  const hasOnly = (...keys: string[]) =>
    Object.keys(row).length === keys.length && Object.keys(row).every((key) => keys.includes(key));
  if (!uuid(row.idempotencyKey)) return null;
  const idempotencyKey = row.idempotencyKey.toLowerCase();
  const base = { idempotencyKey };
  if (
    row.action === "quote" &&
    hasOnly("action", "idempotencyKey", "appointmentId", "amountMinor") &&
    uuid(row.appointmentId) &&
    numberIn(row.amountMinor)
  )
    return {
      ...base,
      action: row.action,
      appointmentId: row.appointmentId.toLowerCase(),
      amountMinor: row.amountMinor
    };
  if (!uuid(row.paymentId) || !numberIn(row.expectedVersion, 1, 2_147_483_646)) return null;
  const existingKeys = ["action", "idempotencyKey", "paymentId", "expectedVersion"];
  const existing = {
    ...base,
    paymentId: row.paymentId.toLowerCase(),
    expectedVersion: row.expectedVersion
  };
  switch (row.action) {
    case "payment-transition":
      return hasOnly(...existingKeys, "toStatus") &&
        paymentStates.includes(row.toStatus as (typeof paymentStates)[number])
        ? { ...existing, action: row.action, toStatus: row.toStatus as PaymentDraft["status"] }
        : null;
    case "request-refund":
    case "record-payout":
      return hasOnly(...existingKeys, "amountMinor") && numberIn(row.amountMinor)
        ? { ...existing, action: row.action, amountMinor: row.amountMinor }
        : null;
    case "refund-transition":
      return hasOnly(...existingKeys, "refundId", "toStatus") &&
        uuid(row.refundId) &&
        refundStates.includes(row.toStatus as (typeof refundStates)[number])
        ? {
            ...existing,
            action: row.action,
            refundId: row.refundId.toLowerCase(),
            toStatus: row.toStatus as RefundDraft["status"]
          }
        : null;
    case "reconcile":
      return hasOnly(...existingKeys, "observedMinor") && numberIn(row.observedMinor, 0)
        ? { ...existing, action: row.action, observedMinor: row.observedMinor }
        : null;
    case "review-payout":
      return hasOnly(...existingKeys) ? { ...existing, action: row.action } : null;
    default:
      return null;
  }
}

export function localFinanceScope(pool: Pool): string | null {
  const operator = localOperatorMfaConfig(pool);
  const env = process.env;
  const tenant = env.NELYO_LOCAL_FINANCE_TENANT;
  return operator &&
    env.NELYO_LOCAL_FINANCE === "1" &&
    uuid(tenant) &&
    tenant === env.NELYO_LOCAL_CARE_JOURNEY_TENANT &&
    tenant !== operator.tenantId
    ? tenant
    : null;
}

interface PaymentRow {
  payment_id: string;
  order_id: string;
  amount_minor: string;
  currency: "NGN";
  state: PaymentDraft["status"];
  authorized_at: Date | null;
  settled_at: Date | null;
  version: number;
}
interface RefundRow {
  refund_id: string;
  amount_minor: string;
  state: RefundDraft["status"];
  completed_at: Date | null;
}
interface ReconciliationRow {
  revision: number;
  expected_minor: string;
  observed_minor: string;
  state: "matched" | "discrepancy";
  recorded_at: Date;
}
interface PayoutRow {
  clinician_ref: string;
  amount_minor: string;
  state: "recorded-fixture" | "reviewed-fixture";
  recorded_at: Date;
  reviewed_at: Date | null;
}
export interface FinanceSnapshot {
  synthetic: true;
  paymentId: string;
  orderId: string;
  amountMinor: number;
  currency: "NGN";
  status: PaymentDraft["status"];
  authorizedAt: string | null;
  settledAt: string | null;
  version: number;
  completedRefundMinor: number;
  reservedRefundMinor: number;
  netMinor: number;
  refunds: Array<{
    refundId: string;
    amountMinor: number;
    status: RefundDraft["status"];
    completedAt: string | null;
  }>;
  reconciliation: {
    revision: number;
    expectedMinor: number;
    observedMinor: number;
    state: ReconciliationRow["state"];
    current: boolean;
    recordedAt: string;
  } | null;
  payoutTracking: {
    clinicianRef: string;
    amountMinor: number;
    state: PayoutRow["state"];
    recordedAt: string;
    reviewedAt: string | null;
  } | null;
}
type FinanceResult = FinanceSnapshot | null | "invalid" | "conflict";
const minorAsAmount = (minor: number) =>
  `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, "0")}`;
const iso = (date: Date | null) => date?.toISOString() ?? null;
const paymentColumns =
  "payment_id,order_id,amount_minor,currency,state,authorized_at,settled_at,version";
const refundColumns = "refund_id,amount_minor,state,completed_at";

async function refundsFor(client: PoolClient, payment: PaymentRow) {
  const { rows } = await client.query<RefundRow>(
    "SELECT " +
      refundColumns +
      " FROM nelyo_foundation.synthetic_finance_refund WHERE payment_id=$1 ORDER BY refund_id",
    [payment.payment_id]
  );
  return rows;
}
function totals(payment: PaymentRow, refunds: RefundRow[]) {
  const completed = refunds
    .filter((r) => r.state === "completed")
    .reduce((n, r) => n + Number(r.amount_minor), 0);
  const reserved = refunds
    .filter((r) => r.state !== "failed")
    .reduce((n, r) => n + Number(r.amount_minor), 0);
  return {
    completed,
    reserved,
    net: payment.state === "settled" ? Number(payment.amount_minor) - completed : 0
  };
}
async function payoutFor(client: PoolClient, id: string) {
  return (
    await client.query<PayoutRow>(
      "SELECT clinician_ref,amount_minor,state,recorded_at,reviewed_at FROM nelyo_foundation.synthetic_finance_payout_tracking WHERE payment_id=$1",
      [id]
    )
  ).rows[0];
}
async function reconciliationFor(client: PoolClient, id: string) {
  return (
    await client.query<ReconciliationRow>(
      "SELECT revision,expected_minor,observed_minor,state,recorded_at FROM nelyo_foundation.synthetic_finance_reconciliation WHERE payment_id=$1",
      [id]
    )
  ).rows[0];
}
async function snapshot(client: PoolClient, p: PaymentRow): Promise<FinanceSnapshot> {
  const refunds = await refundsFor(client, p);
  const t = totals(p, refunds);
  const r = await reconciliationFor(client, p.payment_id);
  const payout = await payoutFor(client, p.payment_id);
  // Reconciliation remains current after payout tracking changes, but never after
  // payment/refund changes (those invalidate the stored observation explicitly).
  return {
    synthetic: true,
    paymentId: p.payment_id,
    orderId: p.order_id,
    amountMinor: Number(p.amount_minor),
    currency: p.currency,
    status: p.state,
    authorizedAt: iso(p.authorized_at),
    settledAt: iso(p.settled_at),
    version: p.version,
    completedRefundMinor: t.completed,
    reservedRefundMinor: t.reserved,
    netMinor: t.net,
    refunds: refunds.map((row) => ({
      refundId: row.refund_id,
      amountMinor: Number(row.amount_minor),
      status: row.state,
      completedAt: iso(row.completed_at)
    })),
    reconciliation: r
      ? {
          revision: r.revision,
          expectedMinor: Number(r.expected_minor),
          observedMinor: Number(r.observed_minor),
          state: r.state,
          current: r.revision === p.version,
          recordedAt: r.recorded_at.toISOString()
        }
      : null,
    payoutTracking: payout
      ? {
          clinicianRef: payout.clinician_ref,
          amountMinor: Number(payout.amount_minor),
          state: payout.state,
          recordedAt: payout.recorded_at.toISOString(),
          reviewedAt: iso(payout.reviewed_at)
        }
      : null
  };
}
async function bump(client: PoolClient, p: PaymentRow) {
  return (
    await client.query<PaymentRow>(
      "UPDATE nelyo_foundation.synthetic_finance_payment SET version=version+1,updated_at=NOW() WHERE payment_id=$1 RETURNING " +
        paymentColumns,
      [p.payment_id]
    )
  ).rows[0]!;
}
async function mutate(
  client: PoolClient,
  tenant: string,
  actor: string,
  command: FinanceCommand
): Promise<FinanceResult> {
  if (command.action === "quote") {
    const appointment = await client.query(
      "SELECT appointment_id FROM nelyo_appointment.appointment WHERE appointment_id=$1 AND organization_ref=$2 AND status IN ('confirmed','checked-in','completed') FOR UPDATE",
      [command.appointmentId, tenant]
    );
    if (!appointment.rowCount) return null;
    const draft = createPaymentDraft({
      paymentId: randomUUID(),
      orderId: command.appointmentId,
      amount: minorAsAmount(command.amountMinor),
      currency: "NGN",
      status: "quoted",
      authorizedAt: null,
      settledAt: null
    });
    const inserted = await client.query<PaymentRow>(
      "INSERT INTO nelyo_foundation.synthetic_finance_payment(payment_id,tenant_id,order_id,amount_minor,currency,state) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (tenant_id,order_id) DO NOTHING RETURNING " +
        paymentColumns,
      [draft.paymentId, tenant, draft.orderId, command.amountMinor, draft.currency, draft.status]
    );
    return inserted.rows[0] ? snapshot(client, inserted.rows[0]) : "conflict";
  }
  // Lock the parent payment before any dependent transactions (refunds, payout,
  // reconciliation), so the amount and version invariant remains atomic.
  const p = (
    await client.query<PaymentRow>(
      "SELECT " +
        paymentColumns +
        " FROM nelyo_foundation.synthetic_finance_payment WHERE payment_id=$1 AND tenant_id=$2 FOR UPDATE",
      [command.paymentId, tenant]
    )
  ).rows[0];
  if (!p) return null;
  if (p.version !== command.expectedVersion || p.version >= 2_147_483_647) return "conflict";
  if (command.action === "payment-transition") {
    const previous = createPaymentDraft({
      paymentId: p.payment_id,
      orderId: p.order_id,
      status: p.state,
      amount: minorAsAmount(Number(p.amount_minor)),
      currency: p.currency,
      authorizedAt: iso(p.authorized_at),
      settledAt: iso(p.settled_at)
    });
    let next: PaymentDraft;
    try {
      next = transitionPaymentStatus({
        payment: previous,
        toStatus: command.toStatus,
        transitionedAt: new Date().toISOString()
      });
    } catch {
      return "conflict";
    }
    const updated = (
      await client.query<PaymentRow>(
        "UPDATE nelyo_foundation.synthetic_finance_payment SET state=$2,authorized_at=$3,settled_at=$4,version=version+1,updated_at=NOW() WHERE payment_id=$1 RETURNING " +
          paymentColumns,
        [p.payment_id, next.status, next.authorizedAt, next.settledAt]
      )
    ).rows[0]!;
    return snapshot(client, updated);
  }
  if (p.state !== "settled") return "conflict";
  const refunds = await refundsFor(client, p);
  const t = totals(p, refunds);
  const payout = await payoutFor(client, p.payment_id);
  if (command.action === "request-refund") {
    if (payout || t.reserved + command.amountMinor > Number(p.amount_minor)) return "conflict";
    const draft = createRefundDraft({
      refundId: randomUUID(),
      paymentId: p.payment_id,
      orderId: p.order_id,
      status: "requested",
      amount: minorAsAmount(command.amountMinor),
      currency: p.currency,
      completedAt: null
    });
    await client.query(
      "INSERT INTO nelyo_foundation.synthetic_finance_refund(refund_id,payment_id,amount_minor,state) VALUES($1,$2,$3,$4)",
      [draft.refundId, p.payment_id, command.amountMinor, draft.status]
    );
    return snapshot(client, await bump(client, p));
  }
  if (command.action === "refund-transition") {
    if (payout) return "conflict";
    const refund = refunds.find((r) => r.refund_id === command.refundId);
    if (!refund) return null;
    const previous = createRefundDraft({
      refundId: refund.refund_id,
      paymentId: p.payment_id,
      orderId: p.order_id,
      status: refund.state,
      amount: minorAsAmount(Number(refund.amount_minor)),
      currency: p.currency,
      completedAt: iso(refund.completed_at)
    });
    let next: RefundDraft;
    try {
      next = transitionRefundStatus({
        refund: previous,
        toStatus: command.toStatus,
        transitionedAt: new Date().toISOString()
      });
    } catch {
      return "conflict";
    }
    await client.query(
      "UPDATE nelyo_foundation.synthetic_finance_refund SET state=$2,completed_at=$3,updated_at=NOW() WHERE refund_id=$1",
      [refund.refund_id, next.status, next.completedAt]
    );
    return snapshot(client, await bump(client, p));
  }
  if (command.action === "reconcile") {
    if (payout) return "conflict";
    const updated = await bump(client, p);
    await client.query(
      "INSERT INTO nelyo_foundation.synthetic_finance_reconciliation(payment_id,revision,expected_minor,observed_minor,state,actor_account_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(payment_id) DO UPDATE SET revision=EXCLUDED.revision,expected_minor=EXCLUDED.expected_minor,observed_minor=EXCLUDED.observed_minor,state=EXCLUDED.state,actor_account_id=EXCLUDED.actor_account_id,recorded_at=NOW()",
      [
        p.payment_id,
        updated.version,
        t.net,
        command.observedMinor,
        t.net === command.observedMinor ? "matched" : "discrepancy",
        actor
      ]
    );
    return snapshot(client, updated);
  }
  const r = await reconciliationFor(client, p.payment_id);
  if (
    !r ||
    r.state !== "matched" ||
    r.revision !== p.version ||
    Number(r.expected_minor) !== t.net ||
    t.reserved !== t.completed
  )
    return "conflict";
  if (command.action === "record-payout") {
    if (payout || command.amountMinor > t.net) return "conflict";
    const appointment = (
      await client.query<{ clinician_ref: string }>(
        "SELECT clinician_ref FROM nelyo_appointment.appointment WHERE appointment_id=$1 AND organization_ref=$2 AND status='completed' FOR SHARE",
        [p.order_id, tenant]
      )
    ).rows[0];
    if (!appointment) return "conflict";
    // Merely a fixture tracking record. No bank information or actual transfer.
    await client.query(
      "INSERT INTO nelyo_foundation.synthetic_finance_payout_tracking(payment_id,clinician_ref,amount_minor,state,recorded_by) VALUES($1,$2,$3,'recorded-fixture',$4)",
      [p.payment_id, appointment.clinician_ref, command.amountMinor, actor]
    );
  } else {
    if (!payout || payout.state !== "recorded-fixture") return "conflict";
    const result = await client.query(
      "UPDATE nelyo_foundation.synthetic_finance_payout_tracking SET state='reviewed-fixture',reviewed_by=$2,reviewed_at=NOW() WHERE payment_id=$1 AND state='recorded-fixture' AND recorded_by<>$2",
      [p.payment_id, actor]
    );
    // Different authorized operator must review the fixture record.
    if (!result.rowCount) return "conflict";
  }
  const updated = await bump(client, p);
  await client.query(
    "UPDATE nelyo_foundation.synthetic_finance_reconciliation SET revision=$2 WHERE payment_id=$1",
    [p.payment_id, updated.version]
  );
  return snapshot(client, updated);
}

export function createLocalFinanceService(pool: Pool) {
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  return {
    async list(ctx: ActingContext): Promise<FinanceSnapshot[] | null> {
      const tenant = localFinanceScope(pool);
      if (!tenant || !(await operatorHasCapability(pool, ctx, "finance.read"))) return null;
      const client = await pool.connect();
      try {
        await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
        if (!(await operatorHasCapabilityInTransaction(client, ctx, "finance.read"))) {
          await client.query("ROLLBACK");
          return null;
        }
        const { rows } = await client.query<PaymentRow>(
          "SELECT " +
            paymentColumns +
            " FROM nelyo_foundation.synthetic_finance_payment WHERE tenant_id=$1 ORDER BY updated_at DESC,payment_id LIMIT 100",
          [tenant]
        );
        const result: FinanceSnapshot[] = [];
        for (const payment of rows) result.push(await snapshot(client, payment));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    async execute(ctx: ActingContext, body: unknown): Promise<FinanceResult> {
      const tenant = localFinanceScope(pool);
      if (!tenant || !(await operatorHasCapability(pool, ctx, "finance.manage"))) return null;
      const command = parseFinanceCommand(body);
      if (!command) return "invalid";
      const actor = ctx.identity.accountId;
      const fingerprint = createHash("sha256").update(JSON.stringify(command)).digest("hex");
      const requestId = randomUUID();
      const { result } = await runTransactionalCommand({
        ...deps,
        command: {
          name: "finance.synthetic." + command.action,
          aggregateId: "appointmentId" in command ? command.appointmentId : command.paymentId,
          action: command.action,
          actor: {
            accountRef: actor,
            personaKind: "staff",
            actorRole: "platform-admin",
            tenantRef: ctx.activeTenantId
          },
          safeContext: {
            requestId,
            correlationId: requestId,
            idempotencyKey: command.idempotencyKey,
            operationTag: "synthetic-finance-" + command.action
          }
        },
        work: async ({
          client
        }): Promise<{ result: FinanceResult; audit: CommandAuditOutcome }> => {
          if (!(await operatorHasCapabilityInTransaction(client, ctx, "finance.manage"))) {
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "permission-denied" } }
            };
          }
          const inserted = await client.query(
            "INSERT INTO nelyo_foundation.synthetic_finance_command(tenant_id,idempotency_key,actor_account_id,fingerprint) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
            [tenant, command.idempotencyKey, actor, fingerprint]
          );
          if (!inserted.rowCount) {
            const original = (
              await client.query<{
                actor_account_id: string;
                fingerprint: string;
                result: { value: FinanceResult };
              }>(
                "SELECT actor_account_id,fingerprint,result FROM nelyo_foundation.synthetic_finance_command WHERE tenant_id=$1 AND idempotency_key=$2",
                [tenant, command.idempotencyKey]
              )
            ).rows[0]!;
            if (original.actor_account_id !== actor || original.fingerprint !== fingerprint)
              return {
                result: "conflict",
                audit: { outcome: "noop", safeDetails: { reasonCode: "idempotency-mismatch" } }
              };
            return {
              result: original.result.value,
              audit: { outcome: "noop", safeDetails: { reasonCode: "idempotent-replay" } }
            };
          }
          const value = await mutate(client, tenant, actor, command);
          await client.query(
            "UPDATE nelyo_foundation.synthetic_finance_command SET result=$3::jsonb WHERE tenant_id=$1 AND idempotency_key=$2",
            [tenant, command.idempotencyKey, JSON.stringify({ value })]
          );
          return {
            result: value,
            audit: {
              outcome: value && typeof value === "object" ? "committed" : "noop",
              safeDetails: {
                reasonCode:
                  value === null
                    ? "not-found"
                    : typeof value === "string"
                      ? value
                      : "fixture-state-recorded",
                targetTenantRef: tenant
              }
            }
          };
        }
      });
      return result;
    }
  };
}
