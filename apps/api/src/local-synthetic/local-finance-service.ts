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
  | (Existing & {
      action: "capture-fixture";
      eventId: string;
      orderId: string;
      amountMinor: number;
      currency: "NGN";
    })
  | (Existing & {
      action: "record-dispute";
      orderId: string;
      eventId: string;
      amountMinor: number;
      reason: "processor-dispute" | "suspected-duplicate";
    })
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
    case "capture-fixture":
      return hasOnly(...existingKeys, "orderId", "eventId", "amountMinor", "currency") &&
        uuid(row.orderId) &&
        uuid(row.eventId) &&
        numberIn(row.amountMinor) &&
        row.currency === "NGN"
        ? {
            ...existing,
            action: row.action,
            orderId: row.orderId.toLowerCase(),
            eventId: row.eventId.toLowerCase(),
            amountMinor: row.amountMinor,
            currency: row.currency
          }
        : null;
    case "record-dispute":
      return hasOnly(...existingKeys, "orderId", "eventId", "amountMinor", "reason") &&
        uuid(row.orderId) &&
        uuid(row.eventId) &&
        numberIn(row.amountMinor) &&
        (row.reason === "processor-dispute" || row.reason === "suspected-duplicate")
        ? {
            ...existing,
            action: row.action,
            orderId: row.orderId.toLowerCase(),
            eventId: row.eventId.toLowerCase(),
            amountMinor: row.amountMinor,
            reason: row.reason
          }
        : null;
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
  ledger: { capturedMinor: number; refundedMinor: number; netMinor: number; balanced: boolean };
  disputes: Array<{
    amountMinor: number;
    state: "review-required";
    reason: "processor-dispute" | "suspected-duplicate";
    recordedAt: string;
  }>;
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
// Read the recorded balance from the double-entry journal, not payment status.
async function ledgerFor(client: PoolClient, payment: PaymentRow, refunds: RefundRow[]) {
  const { rows } = await client.query<{
    captured: string;
    refunded: string;
    debit: string;
    credit: string;
    net: string;
  }>(
    `SELECT
      COALESCE(SUM(amount_minor) FILTER (WHERE kind='capture' AND side='debit'),0)::text AS captured,
      COALESCE(SUM(amount_minor) FILTER (WHERE kind='refund' AND side='debit'),0)::text AS refunded,
      COALESCE(SUM(amount_minor) FILTER (WHERE side='debit'),0)::text AS debit,
      COALESCE(SUM(amount_minor) FILTER (WHERE side='credit'),0)::text AS credit,
      COALESCE(SUM(CASE WHEN side='debit' THEN amount_minor ELSE -amount_minor END) FILTER (WHERE account='payment-clearing'),0)::text AS net
      FROM nelyo_foundation.synthetic_finance_ledger_entry WHERE payment_id=$1`,
    [payment.payment_id]
  );
  const row = rows[0]!;
  const capturedMinor = Number(row.captured),
    refundedMinor = Number(row.refunded),
    netMinor = Number(row.net);
  const expected = totals(payment, refunds);
  return {
    capturedMinor,
    refundedMinor,
    netMinor,
    balanced:
      row.debit === row.credit &&
      capturedMinor === (payment.state === "settled" ? Number(payment.amount_minor) : 0) &&
      refundedMinor === expected.completed &&
      netMinor === expected.net &&
      netMinor >= 0
  };
}
async function postPair(
  client: PoolClient,
  payment: PaymentRow,
  kind: "capture" | "refund",
  eventId: string,
  sourceRef: string,
  amountMinor: number
) {
  const result = await client.query(
    "INSERT INTO nelyo_foundation.synthetic_finance_journal(event_id,payment_id,kind,source_ref,amount_minor) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
    [eventId, payment.payment_id, kind, sourceRef, amountMinor]
  );
  return result.rowCount === 1;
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
type DisputeRow = {
  amount_minor: string;
  state: "review-required";
  reason: "processor-dispute" | "suspected-duplicate";
  recorded_at: Date;
};
async function disputesFor(client: PoolClient, paymentId: string) {
  return (
    await client.query<DisputeRow>(
      "SELECT amount_minor,state,reason,recorded_at FROM nelyo_foundation.synthetic_finance_dispute WHERE payment_id=$1 ORDER BY recorded_at,event_id",
      [paymentId]
    )
  ).rows;
}
async function snapshot(client: PoolClient, p: PaymentRow): Promise<FinanceSnapshot> {
  const refunds = await refundsFor(client, p);
  const t = totals(p, refunds);
  const ledger = await ledgerFor(client, p, refunds);
  const r = await reconciliationFor(client, p.payment_id);
  const payout = await payoutFor(client, p.payment_id);
  const disputes = await disputesFor(client, p.payment_id);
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
    netMinor: ledger.netMinor,
    ledger,
    disputes: disputes.map((row) => ({
      amountMinor: Number(row.amount_minor),
      state: row.state,
      reason: row.reason,
      recordedAt: row.recorded_at.toISOString()
    })),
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
          current: r.revision === p.version && disputes.length === 0,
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
  command: FinanceCommand,
  replayState: { replayed: boolean }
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
  if (command.action === "capture-fixture" || command.action === "record-dispute")
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('synthetic-finance-event'),hashtext($1))",
      [command.eventId]
    );
  if (command.action === "record-dispute") {
    if (
      (
        await client.query(
          "SELECT event_id FROM nelyo_foundation.synthetic_finance_capture_receipt WHERE event_id=$1",
          [command.eventId]
        )
      ).rowCount
    )
      return "conflict";
    const existing = (
      await client.query<{
        payment_id: string;
        order_id: string;
        amount_minor: string;
        reason: string;
      }>(
        "SELECT payment_id,order_id,amount_minor,reason FROM nelyo_foundation.synthetic_finance_dispute WHERE event_id=$1",
        [command.eventId]
      )
    ).rows[0];
    if (existing) {
      if (
        existing.payment_id === p.payment_id &&
        existing.order_id === command.orderId &&
        Number(existing.amount_minor) === command.amountMinor &&
        existing.reason === command.reason
      ) {
        replayState.replayed = true;
        return snapshot(client, p);
      }
      return "conflict";
    }
    // A reported discrepancy is not a chargeback/refund or a ledger posting.
    if (
      p.state !== "settled" ||
      p.version !== command.expectedVersion ||
      p.version >= 2147483647 ||
      p.order_id !== command.orderId ||
      command.amountMinor > Number(p.amount_minor)
    )
      return "conflict";
    await client.query(
      "INSERT INTO nelyo_foundation.synthetic_finance_dispute(event_id,payment_id,order_id,amount_minor,reason,recorded_by) VALUES($1,$2,$3,$4,$5,$6)",
      [command.eventId, p.payment_id, p.order_id, command.amountMinor, command.reason, actor]
    );
    return snapshot(client, await bump(client, p));
  }
  if (command.action === "capture-fixture") {
    if (
      (
        await client.query(
          "SELECT event_id FROM nelyo_foundation.synthetic_finance_dispute WHERE event_id=$1",
          [command.eventId]
        )
      ).rowCount
    )
      return "conflict";
    const receipt = await client.query(
      `INSERT INTO nelyo_foundation.synthetic_finance_capture_receipt(event_id,payment_id,order_id,amount_minor,currency)
       VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
      [command.eventId, p.payment_id, command.orderId, command.amountMinor, command.currency]
    );
    if (!receipt.rowCount) {
      // One event may be retried independently of the caller's command key or version.
      const replay = (
        await client.query<{
          payment_id: string;
          order_id: string;
          amount_minor: string;
          currency: string;
          accepted: boolean;
        }>(
          "SELECT payment_id,order_id,amount_minor,currency,accepted FROM nelyo_foundation.synthetic_finance_capture_receipt WHERE event_id=$1",
          [command.eventId]
        )
      ).rows[0]!;
      if (
        replay.accepted &&
        replay.payment_id === p.payment_id &&
        replay.order_id === command.orderId &&
        Number(replay.amount_minor) === command.amountMinor &&
        replay.currency === command.currency
      ) {
        replayState.replayed = true;
        return snapshot(client, p);
      }
      return "conflict";
    }
    if (
      command.orderId !== p.order_id ||
      command.amountMinor !== Number(p.amount_minor) ||
      command.currency !== p.currency
    )
      return "conflict";
  }
  if (p.version !== command.expectedVersion || p.version >= 2_147_483_647) return "conflict";
  if (command.action === "payment-transition" && command.toStatus === "settled") return "conflict";
  if (command.action === "payment-transition" || command.action === "capture-fixture") {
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
        toStatus: command.action === "capture-fixture" ? "settled" : command.toStatus,
        transitionedAt: new Date().toISOString()
      });
    } catch {
      return "conflict";
    }
    if (next.status === "settled") {
      const appointment = await client.query(
        "SELECT appointment_id FROM nelyo_appointment.appointment WHERE appointment_id=$1 AND organization_ref=$2 AND status IN ('confirmed','checked-in','completed') FOR SHARE",
        [p.order_id, tenant]
      );
      if (!appointment.rowCount) return "conflict";
      // This is an exact single-source receipt rehearsal, never a sponsor allocation or wallet debit.
      // Active family reservations need separate source-specific capture policy and must not be interpreted as paid.
      const family = await client.query(
        "SELECT allocation_id FROM nelyo_foundation.synthetic_family_allocation WHERE payment_id=$1 AND status IN ('pending-review','approved-fixture')",
        [p.payment_id]
      );
      if (family.rowCount) return "conflict";
      if (
        !(await postPair(
          client,
          p,
          "capture",
          command.action === "capture-fixture" ? command.eventId : p.payment_id,
          p.payment_id,
          Number(p.amount_minor)
        ))
      )
        return "conflict";
    }
    const updated = (
      await client.query<PaymentRow>(
        "UPDATE nelyo_foundation.synthetic_finance_payment SET state=$2,authorized_at=$3,settled_at=$4,version=version+1,updated_at=NOW() WHERE payment_id=$1 RETURNING " +
          paymentColumns,
        [p.payment_id, next.status, next.authorizedAt, next.settledAt]
      )
    ).rows[0]!;
    if (command.action === "capture-fixture") {
      await client.query(
        "UPDATE nelyo_foundation.synthetic_finance_capture_receipt SET accepted=true WHERE event_id=$1",
        [command.eventId]
      );
    }
    return snapshot(client, updated);
  }
  if (p.state !== "settled") return "conflict";
  const refunds = await refundsFor(client, p);
  const t = totals(p, refunds);
  const ledger = await ledgerFor(client, p, refunds);
  if (!ledger.balanced) return "conflict";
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
    if (
      next.status === "completed" &&
      !(await postPair(
        client,
        p,
        "refund",
        refund.refund_id,
        refund.refund_id,
        Number(refund.amount_minor)
      ))
    )
      return "conflict";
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
        ledger.netMinor,
        command.observedMinor,
        ledger.netMinor === command.observedMinor ? "matched" : "discrepancy",
        actor
      ]
    );
    return snapshot(client, updated);
  }
  if ((await disputesFor(client, p.payment_id)).length) return "conflict";
  const r = await reconciliationFor(client, p.payment_id);
  if (
    !r ||
    r.state !== "matched" ||
    r.revision !== p.version ||
    Number(r.expected_minor) !== ledger.netMinor ||
    t.reserved !== t.completed
  )
    return "conflict";
  if (command.action === "record-payout") {
    if (payout || command.amountMinor > ledger.netMinor) return "conflict";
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
          const replayState = { replayed: false };
          const value = await mutate(client, tenant, actor, command, replayState);
          await client.query(
            "UPDATE nelyo_foundation.synthetic_finance_command SET result=$3::jsonb WHERE tenant_id=$1 AND idempotency_key=$2",
            [tenant, command.idempotencyKey, JSON.stringify({ value })]
          );
          return {
            result: value,
            audit: {
              outcome:
                value && typeof value === "object" && !replayState.replayed ? "committed" : "noop",
              safeDetails: {
                reasonCode:
                  value === null
                    ? "not-found"
                    : typeof value === "string"
                      ? value
                      : replayState.replayed
                        ? "fixture-event-replay"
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
