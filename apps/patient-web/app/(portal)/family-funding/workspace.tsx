"use client";
import { useEffect, useState } from "react";

type Member = { id: string; status: string; canRevoke: boolean; beneficiaryAccountRef?: string };
type Request = {
  id: string;
  memberId: string;
  status: string;
  amountMinor: number;
  canWithdraw?: boolean;
};
type Plan = {
  id: string;
  kind: "family" | "diaspora";
  role: "sponsor" | "beneficiary";
  active: boolean;
  budgetMinor: number;
  autoApproveUpToMinor: number;
  availableMinor: number | null;
  periodDays: number;
  expiresAt: string;
  members: Member[];
  requests: Request[];
};
type Snapshot = {
  accountRef: string;
  plans: Plan[];
  quotes: { id: string; amountMinor: number }[];
};
type Circle = {
  memberRef: string;
  relationshipType: string;
  membershipStatus: string;
  permittedActions: string[];
};
const money = (minor: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(minor / 100);
const field = "rounded border px-3 py-2 w-full";
const btn = "nh-button nh-button--secondary text-body-sm";
const primary = "nh-button nh-button--primary text-body-sm";

function toMinor(s: string) {
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) return null;
  const [whole, fraction = ""] = s.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
export default function FamilyFundingWorkspace() {
  const [data, setData] = useState<Snapshot | null>(null),
    [circle, setCircle] = useState<Circle[] | null>(null);
  const [kind, setKind] = useState<Plan["kind"]>("family"),
    [budget, setBudget] = useState("10000"),
    [threshold, setThreshold] = useState("0"),
    [period, setPeriod] = useState(30);
  const [invite, setInvite] = useState<Record<string, string>>({}),
    [quote, setQuote] = useState<Record<string, string>>({});
  const [consent, setConsent] = useState<Record<string, boolean>>({}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  async function load() {
    const result = await fetch("/api/family-funding", { cache: "no-store" });
    if (!result.ok) {
      setData(null);
      setError("This local workspace requires a verified fictional adult account.");
      return;
    }
    setData((await result.json()).data);
    const c = await fetch("/api/family-funding?view=care-circle", { cache: "no-store" }).catch(
      () => null
    );
    setCircle(c?.ok ? (await c.json()).data.members : null);
  }
  useEffect(() => {
    void load().catch(() => setError("Unable to load your funding workspace."));
  }, []);
  async function command(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch("/api/family-funding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, idempotencyKey: crypto.randomUUID() })
      });
      if (!r.ok) {
        setError(
          r.status === 409
            ? "The plan, balance, quote or invitation has changed. Review and try again."
            : "This request could not be confirmed."
        );
        await load();
        return;
      }
      setNotice("Fictional funding state updated. No money was charged.");
      await load();
    } catch {
      setError("Unable to confirm this request. Check the current status before trying again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-5 px-5 py-10">
      <header className="rounded-2xl bg-primary/10 p-5">
        <p className="text-body-sm font-semibold text-primary">
          NelyoHealth · Local funding rehearsal
        </p>
        <h1 className="text-h3 font-semibold">Family and diaspora funding</h1>
        <p>
          Support a verified adult’s consultation costs without gaining clinical access or control
          of their care.
        </p>
        <p className="mt-2 font-semibold">
          Fictional only · No real payments, FX, transfers or emergencies are handled here.
        </p>
      </header>
      {error && (
        <p role="alert" className="rounded border p-3">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!data && !error && <p role="status">Loading your workspace…</p>}
      {data && (
        <>
          <section className="rounded border p-4">
            <h2 className="font-semibold">Your private invitation reference</h2>
            <p className="break-all">{data.accountRef}</p>
            <p>
              Share this reference privately only with a person you want to invite or receive
              support from. No directory or notifications are sent.
            </p>
          </section>
          <section className="rounded border p-4">
            <h2 className="text-h5 font-semibold">Create a funding plan</h2>
            <form
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                const b = toMinor(budget),
                  t = toMinor(threshold);
                if (b === null || t === null || b <= 0 || t > b) {
                  setError("Enter a valid NGN budget and approval threshold.");
                  return;
                }
                void command({
                  action: "create",
                  kind,
                  budgetMinor: b,
                  autoApproveUpToMinor: t,
                  periodDays: period
                });
              }}
            >
              <label>
                Plan kind
                <select
                  className={field}
                  value={kind}
                  onChange={(e) => setKind(e.target.value as Plan["kind"])}
                >
                  <option value="family">Family</option>
                  <option value="diaspora">Diaspora sponsorship</option>
                </select>
              </label>
              <label>
                Fictional NGN budget
                <input
                  className={field}
                  inputMode="decimal"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  required
                />
              </label>
              <label>
                Automatically approve up to NGN (0 = review all)
                <input
                  className={field}
                  inputMode="decimal"
                  value={threshold}
                  onChange={(e) => setThreshold(e.target.value)}
                  required
                />
              </label>
              <label>
                Fixed rehearsal period
                <select
                  className={field}
                  value={period}
                  onChange={(e) => setPeriod(Number(e.target.value))}
                >
                  <option value={30}>30 days</option>
                  <option value={365}>365 days</option>
                </select>
              </label>
              <button disabled={busy} className={primary} type="submit">
                Create fictional plan
              </button>
            </form>
          </section>
          <section className="space-y-4">
            <h2 className="text-h5 font-semibold">Your plans and invitations</h2>
            {!data.plans.length && <p>No family plans yet.</p>}
            {data.plans.map((p) => (
              <article key={p.id} className="space-y-3 rounded border p-4">
                <header>
                  <h3 className="font-semibold capitalize">
                    {p.kind} · {p.role}
                  </h3>
                  <p>
                    {p.active ? "Active" : "Closed or expired"} · {p.periodDays} days · expires{" "}
                    {new Date(p.expiresAt).toLocaleDateString("en-NG")}
                  </p>
                  <p>
                    Budget: {money(p.budgetMinor)} · auto-approve up to{" "}
                    {money(p.autoApproveUpToMinor)}
                  </p>
                  {p.availableMinor !== null && <p>Unreserved budget: {money(p.availableMinor)}</p>}
                </header>
                {p.active && p.role === "sponsor" && (
                  <form
                    className="flex flex-col gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void command({
                        action: "invite",
                        planId: p.id,
                        beneficiaryAccountId: invite[p.id]
                      });
                    }}
                  >
                    <label>
                      Verified adult invitation reference
                      <input
                        className={field}
                        value={invite[p.id] ?? ""}
                        onChange={(e) => setInvite((x) => ({ ...x, [p.id]: e.target.value }))}
                        required
                      />
                    </label>
                    <button disabled={busy} type="submit" className={btn}>
                      Invite beneficiary
                    </button>
                  </form>
                )}
                {p.members.map((m) => (
                  <div key={m.id} className="space-y-2 border-t pt-3">
                    <p>
                      Membership: <strong>{m.status}</strong>
                      {m.beneficiaryAccountRef && (
                        <span className="block break-all">{m.beneficiaryAccountRef}</span>
                      )}
                    </p>
                    {p.active && p.role === "beneficiary" && m.status === "invited" && (
                      <>
                        <label className="flex gap-2">
                          <input
                            type="checkbox"
                            checked={consent[m.id] ?? false}
                            onChange={(e) =>
                              setConsent((s) => ({ ...s, [m.id]: e.target.checked }))
                            }
                          />
                          I accept financial-only support. I do not grant clinical access or care
                          authority.
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <button
                            disabled={busy || !consent[m.id]}
                            className={primary}
                            onClick={() =>
                              void command({
                                action: "respond",
                                memberId: m.id,
                                accept: true,
                                fundingOnlyConsent: true
                              })
                            }
                          >
                            Accept invitation
                          </button>
                          <button
                            disabled={busy}
                            className={btn}
                            onClick={() =>
                              void command({
                                action: "respond",
                                memberId: m.id,
                                accept: false,
                                fundingOnlyConsent: false
                              })
                            }
                          >
                            Decline
                          </button>
                        </div>
                      </>
                    )}
                    {p.active && p.role === "beneficiary" && m.status === "accepted" && (
                      <form
                        className="flex flex-col gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void command({
                            action: "request",
                            memberId: m.id,
                            paymentId: quote[m.id]
                          });
                        }}
                      >
                        <label>
                          Your own consultation quote
                          <select
                            className={field}
                            value={quote[m.id] ?? ""}
                            onChange={(e) => setQuote((s) => ({ ...s, [m.id]: e.target.value }))}
                            required
                          >
                            <option value="">Choose a quote explicitly</option>
                            {data.quotes.map((q) => (
                              <option key={q.id} value={q.id}>
                                {money(q.amountMinor)} · {q.id.slice(0, 8)}
                              </option>
                            ))}
                          </select>
                        </label>
                        {!data.quotes.length && <p>No eligible consultation quotes yet.</p>}
                        <button type="submit" disabled={busy || !quote[m.id]} className={btn}>
                          Request fictional funding
                        </button>
                      </form>
                    )}
                    {m.canRevoke && (
                      <button
                        disabled={busy}
                        className={btn}
                        onClick={() => void command({ action: "revoke", memberId: m.id })}
                      >
                        {p.role === "sponsor" ? "End membership" : "Leave or withdraw invitation"}
                      </button>
                    )}
                  </div>
                ))}
                {p.requests.length > 0 && (
                  <div className="border-t pt-3 space-y-2">
                    <h4 className="font-semibold">Funding requests (no medical details)</h4>
                    {p.requests.map((r) => (
                      <div key={r.id} className="rounded bg-muted/40 p-3">
                        <p>
                          {money(r.amountMinor)} · {r.status}
                        </p>
                        {p.role === "sponsor" && r.status === "pending-review" && (
                          <div className="flex flex-wrap gap-2">
                            <button
                              disabled={busy}
                              className={primary}
                              onClick={() =>
                                void command({ action: "decide", requestId: r.id, approve: true })
                              }
                            >
                              Approve fixture
                            </button>
                            <button
                              disabled={busy}
                              className={btn}
                              onClick={() =>
                                void command({ action: "decide", requestId: r.id, approve: false })
                              }
                            >
                              Reject
                            </button>
                          </div>
                        )}
                        {r.canWithdraw && (
                          <button
                            disabled={busy}
                            className={btn}
                            onClick={() => void command({ action: "withdraw", requestId: r.id })}
                          >
                            Withdraw reservation
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {p.active && p.role === "sponsor" && (
                  <button
                    disabled={busy}
                    className={btn}
                    onClick={() => void command({ action: "close", planId: p.id })}
                  >
                    Close plan and withdraw outstanding reservations
                  </button>
                )}
              </article>
            ))}
          </section>
          <section className="rounded border p-4">
            <h2 className="font-semibold">Your separate care circle</h2>
            <p>
              Funding does not add, modify or grant any care-circle, guardian, caregiver or clinical
              relationship.
            </p>
            {circle === null ? (
              <p>Care-circle information unavailable.</p>
            ) : circle.length === 0 ? (
              <p>No currently authorized relationships.</p>
            ) : (
              <ul className="list-disc pl-5">
                {circle.map((x) => (
                  <li key={x.memberRef}>
                    {x.relationshipType} · {x.membershipStatus} · {x.permittedActions.join(", ")}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}
