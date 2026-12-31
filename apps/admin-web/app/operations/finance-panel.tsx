"use client";
import { useEffect, useState, type FormEvent } from "react";

type PaymentState = "quoted" | "initiated" | "authorized" | "settled" | "failed";
type RefundState =
  | "requested"
  | "eligibility-review"
  | "approved"
  | "processing"
  | "completed"
  | "failed";
type Payment = {
  synthetic: true;
  paymentId: string;
  orderId: string;
  amountMinor: number;
  currency: "NGN";
  status: PaymentState;
  version: number;
  completedRefundMinor: number;
  reservedRefundMinor: number;
  netMinor: number;
  ledger: { capturedMinor: number; refundedMinor: number; netMinor: number; balanced: boolean };
  disputes: { amountMinor: number; reason: string; state: "review-required" }[];
  refunds: { refundId: string; amountMinor: number; status: RefundState }[];
  reconciliation: {
    expectedMinor: number;
    observedMinor: number;
    state: "matched" | "discrepancy";
    current: boolean;
  } | null;
  payoutTracking: {
    clinicianRef: string;
    amountMinor: number;
    state: "recorded-fixture" | "reviewed-fixture";
  } | null;
};
type Command = Record<string, unknown>;
const paymentNext: Record<PaymentState, readonly PaymentState[]> = {
  quoted: ["initiated", "failed"],
  initiated: ["authorized", "failed"],
  authorized: ["settled", "failed"],
  settled: [],
  failed: []
};
const refundNext: Record<RefundState, readonly RefundState[]> = {
  requested: ["eligibility-review", "failed"],
  "eligibility-review": ["approved", "failed"],
  approved: ["processing", "failed"],
  processing: ["completed", "failed"],
  completed: [],
  failed: []
};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const max = 1_000_000_000_000;
const validMinor = (value: string, minimum = 1) =>
  /^[0-9]+$/.test(value) &&
  Number.isSafeInteger(Number(value)) &&
  Number(value) >= minimum &&
  Number(value) <= max;
const money = (minor: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(minor / 100);

function AmountForm({
  label,
  button,
  disabled,
  zeroAllowed = false,
  onSubmit
}: {
  label: string;
  button: string;
  disabled: boolean;
  zeroAllowed?: boolean;
  onSubmit: (amountMinor: number) => void;
}) {
  const [amount, setAmount] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (validMinor(amount, zeroAllowed ? 0 : 1)) onSubmit(Number(amount));
      }}
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "end",
        gap: ".6rem",
        margin: ".8rem 0"
      }}
    >
      <label>
        {label} (kobo)
        <input
          type="number"
          required
          min={zeroAllowed ? 0 : 1}
          max={max}
          step={1}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          style={{ display: "block", width: "100%" }}
        />
      </label>
      <button
        type="submit"
        className="nh-button"
        disabled={disabled || !validMinor(amount, zeroAllowed ? 0 : 1)}
      >
        {button}
      </button>
    </form>
  );
}

function FinanceCard({
  payment: p,
  canManage,
  busy,
  submit
}: {
  payment: Payment;
  canManage: boolean;
  busy: boolean;
  submit: (command: Command) => void;
}) {
  const change = (command: Command) =>
    submit({ paymentId: p.paymentId, expectedVersion: p.version, ...command });
  return (
    <article
      aria-label={`Synthetic payment for ${p.orderId}`}
      style={{
        border: "1px solid #ccd5dd",
        padding: "1rem",
        borderRadius: 10,
        margin: "1rem 0",
        overflowWrap: "anywhere"
      }}
    >
      <h3>
        {money(p.amountMinor)} · {p.status}
      </h3>
      <p>
        Appointment reference: <code>{p.orderId}</code>
        <br />
        Finance revision: {p.version}
      </p>
      <dl
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
          gap: ".7rem"
        }}
      >
        <div>
          <dt>Completed refund</dt>
          <dd>{money(p.completedRefundMinor)}</dd>
        </div>
        <div>
          <dt>Refund reserve</dt>
          <dd>{money(p.reservedRefundMinor)}</dd>
        </div>
        <div>
          <dt>Journal balance (synthetic)</dt>
          <dd>{money(p.ledger.netMinor)}</dd>
        </div>
      </dl>
      <p role="status">
        {p.ledger.balanced
          ? "Balanced double-entry journal"
          : "Ledger mismatch — finance review required"}{" "}
        · Captured {money(p.ledger.capturedMinor)} · Returned {money(p.ledger.refundedMinor)}
      </p>
      {canManage &&
        paymentNext[p.status].map((status) => (
          <button
            type="button"
            className="nh-button"
            key={status}
            disabled={busy}
            style={{ marginRight: ".5rem", marginBottom: ".5rem" }}
            onClick={() =>
              change(
                status === "settled"
                  ? {
                      action: "capture-fixture",
                      eventId: crypto.randomUUID(),
                      orderId: p.orderId,
                      amountMinor: p.amountMinor,
                      currency: p.currency
                    }
                  : { action: "payment-transition", toStatus: status }
              )
            }
          >
            Record fixture {status}
          </button>
        ))}
      {p.status === "settled" && (
        <>
          <h4>Refund tracking</h4>
          {p.refunds.length === 0 && <p>No synthetic refund requests.</p>}
          {p.refunds.map((refund) => (
            <div key={refund.refundId} style={{ padding: ".5rem 0" }}>
              <p>
                {money(refund.amountMinor)} · {refund.status}
              </p>
              {canManage &&
                !p.payoutTracking &&
                refundNext[refund.status].map((status) => (
                  <button
                    key={status}
                    type="button"
                    className="nh-button"
                    disabled={busy}
                    style={{ marginRight: ".4rem" }}
                    onClick={() =>
                      change({
                        action: "refund-transition",
                        refundId: refund.refundId,
                        toStatus: status
                      })
                    }
                  >
                    Fixture refund {status}
                  </button>
                ))}
            </div>
          ))}
          {canManage && !p.payoutTracking && p.reservedRefundMinor < p.amountMinor && (
            <AmountForm
              label="Synthetic refund amount"
              button="Record fixture refund request"
              disabled={busy || !p.ledger.balanced}
              onSubmit={(amountMinor) => change({ action: "request-refund", amountMinor })}
            />
          )}
          <h4>Reconciliation</h4>
          {p.reconciliation ? (
            <p>
              {p.reconciliation.current ? p.reconciliation.state : "Stale observation"} · Expected{" "}
              {money(p.reconciliation.expectedMinor)} · Observed{" "}
              {money(p.reconciliation.observedMinor)}
            </p>
          ) : (
            <p>No synthetic observation recorded.</p>
          )}
          {canManage && !p.payoutTracking && (
            <AmountForm
              label="Synthetic observed net"
              button="Compare fixture balances"
              disabled={busy}
              zeroAllowed
              onSubmit={(observedMinor) => change({ action: "reconcile", observedMinor })}
            />
          )}
          <h4>Disputes and suspected duplicate receipts</h4>
          {p.disputes?.length ? (
            <div role="status">
              <strong>Settlement held for independent review.</strong>
              {p.disputes.map((item, i) => (
                <p key={i}>
                  {money(item.amountMinor)} · {item.reason} · {item.state}. No ledger posting or
                  money moved.
                </p>
              ))}
            </div>
          ) : (
            <p>No fixture dispute hold.</p>
          )}
          {canManage && (
            <AmountForm
              label="Reported fictional dispute amount"
              button="Record dispute hold only"
              disabled={busy}
              onSubmit={(amountMinor) =>
                change({
                  action: "record-dispute",
                  eventId: crypto.randomUUID(),
                  orderId: p.orderId,
                  amountMinor,
                  reason: "processor-dispute"
                })
              }
            />
          )}
          <h4>Clinician payout tracking only</h4>
          {p.payoutTracking ? (
            <>
              <p>
                {money(p.payoutTracking.amountMinor)} · {p.payoutTracking.state}. No money
                transferred.
              </p>
              <p>
                Clinician reference: <code>{p.payoutTracking.clinicianRef}</code>
              </p>
              {canManage &&
                !p.disputes?.length &&
                p.payoutTracking.state === "recorded-fixture" && (
                  <button
                    type="button"
                    className="nh-button"
                    disabled={busy}
                    onClick={() => change({ action: "review-payout" })}
                  >
                    Review fixture record (second operator)
                  </button>
                )}
            </>
          ) : (
            <p>
              No payout fixture. Requires completed visit, current matched reconciliation, and no
              pending refund.
            </p>
          )}
          {canManage &&
            !p.payoutTracking &&
            !p.disputes?.length &&
            p.ledger.balanced &&
            p.reconciliation?.current &&
            p.reconciliation.state === "matched" &&
            p.netMinor > 0 &&
            p.reservedRefundMinor === p.completedRefundMinor && (
              <AmountForm
                label="Synthetic clinician tracking amount"
                button="Record tracking only"
                disabled={busy}
                onSubmit={(amountMinor) => change({ action: "record-payout", amountMinor })}
              />
            )}
        </>
      )}
    </article>
  );
}

export function FinancePanel({ canManage }: { canManage: boolean }) {
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<Command | null>(null);
  const [appointmentId, setAppointmentId] = useState("");
  const [amount, setAmount] = useState("");
  async function refresh() {
    try {
      const response = await fetch("/api/operator?view=finance", { cache: "no-store" });
      if (!response.ok) {
        setPayments(null);
        setError("Synthetic finance is unavailable or your access has changed.");
        return;
      }
      const payload = await response.json();
      if (
        !Array.isArray(payload.data) ||
        payload.data.some((row: Payment) => row.synthetic !== true)
      ) {
        setPayments(null);
        setError("This view accepts local synthetic records only.");
        return;
      }
      setPayments(payload.data);
    } catch {
      setPayments(null);
      setError("Unable to load the local synthetic ledger.");
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  async function execute(command: Command) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/operator", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "module-action", module: "finance", command })
      });
      if (!response.ok) {
        if (response.status >= 500) {
          setRetry(command);
          setError("Result is unknown. Retry the same command without creating a duplicate.");
        } else {
          setRetry(null);
          setError(
            response.status === 409
              ? "Fixture command conflicted with the current state or revision. Refresh and verify the requirements."
              : "Fixture command was not accepted. Check your access and inputs."
          );
          await refresh();
        }
      } else {
        setRetry(null);
        await refresh();
      }
    } catch {
      setRetry(command);
      setError("Result is unknown. Retry the same command without creating a duplicate.");
    } finally {
      setBusy(false);
    }
  }
  const submit = (command: Command) => {
    if (!canManage || busy || retry) return;
    void execute({ ...command, idempotencyKey: crypto.randomUUID() });
  };
  const quote = (e: FormEvent) => {
    e.preventDefault();
    if (uuid.test(appointmentId) && validMinor(amount))
      submit({ action: "quote", appointmentId, amountMinor: Number(amount) });
  };
  return (
    <section aria-labelledby="local-finance-heading">
      <h2 id="local-finance-heading">Synthetic finance rehearsal</h2>
      <p>
        <strong>Fixture data only.</strong> No real charges, processor reconciliation, refund, bank
        details or actual clinician payouts. Amounts represent NGN demonstration values entered in
        whole kobo (100 kobo = ₦1).
      </p>
      <button
        type="button"
        className="nh-button"
        disabled={busy}
        onClick={() => {
          setError("");
          void refresh();
        }}
      >
        Refresh fixture ledger
      </button>
      {error && <p role="alert">{error}</p>}
      {retry && canManage && (
        <button
          type="button"
          className="nh-button"
          disabled={busy}
          onClick={() => void execute(retry)}
        >
          Retry identical fixture command
        </button>
      )}
      {payments && canManage && (
        <form
          onSubmit={quote}
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
            gap: ".7rem",
            alignItems: "end",
            margin: "1rem 0"
          }}
        >
          <label>
            Existing synthetic appointment UUID
            <input
              value={appointmentId}
              required
              onChange={(e) => setAppointmentId(e.target.value.trim())}
              placeholder="Appointment reference"
              style={{ display: "block", width: "100%" }}
            />
          </label>
          <label>
            Quote fixture amount (kobo)
            <input
              type="number"
              value={amount}
              required
              min={1}
              max={max}
              step={1}
              onChange={(e) => setAmount(e.target.value)}
              style={{ display: "block", width: "100%" }}
            />
          </label>
          <button
            type="submit"
            className="nh-button"
            disabled={busy || !!retry || !uuid.test(appointmentId) || !validMinor(amount)}
          >
            Record fixture quote
          </button>
        </form>
      )}
      {payments?.length === 0 && <p>No synthetic finance records yet.</p>}
      {payments?.map((p) => (
        <FinanceCard
          key={p.paymentId}
          payment={p}
          canManage={canManage}
          busy={busy || !!retry}
          submit={submit}
        />
      ))}
    </section>
  );
}
