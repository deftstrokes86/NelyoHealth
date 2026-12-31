"use client";
import { useEffect, useState } from "react";
type Referral = {
  id: string;
  facility: string;
  capability: string;
  priority: string;
  reason: string;
  state: string;
  role: string;
  version: number;
};
type Pending = { id: string; version: number; fixtureRef: string; urgency: string };
type Acute = { id: string; version: number; severity: string; state: string; source: string };
type Directory = { id: string; name: string; capability: string };
const labels: Record<string, string> = {
  accept: "Accept",
  decline: "Decline",
  schedule: "Record fixture appointment",
  attend: "Record attendance",
  "no-show": "Record no-show",
  "return-outcome": "Record fixture outcome",
  close: "Review and close",
  cancel: "Cancel",
  escalate: "Escalate for follow-up",
  expire: "Record expiry",
  reopen: "Reissue for new consent",
  "contact-failed": "Record failed contact attempt",
  "contact-confirmed": "Record confirmed contact",
  "outcome-confirmed": "Record verified fixture outcome"
};
function actions(r: Referral) {
  if (["closed", "cancelled", "expired"].includes(r.state)) return [];
  if (r.role === "receiver")
    return (
      (
        {
          sent: ["accept", "decline"],
          accepted: ["schedule"],
          scheduled: ["attend", "no-show"],
          attended: ["return-outcome"]
        } as Record<string, string[]>
      )[r.state] ?? []
    );
  if (r.role !== "owner") return [];
  return [
    "cancel",
    ...(["issued", "sent", "accepted", "declined", "no-show"].includes(r.state) ? ["expire"] : []),
    ...(["declined", "no-show"].includes(r.state) ? ["reopen"] : []),
    ...(["sent", "accepted", "scheduled", "declined", "no-show", "attended"].includes(r.state)
      ? ["escalate"]
      : []),
    ...(["outcome-returned", "escalated"].includes(r.state) ? ["close"] : [])
  ];
}
export function ReferralWorkspace({ appointment }: { appointment?: string }) {
  const [rows, setRows] = useState<Referral[] | null>(null),
    [pending, setPending] = useState<Pending[]>([]),
    [cases, setCases] = useState<Acute[]>([]),
    [directory, setDirectory] = useState<Directory[]>([]),
    [facility, setFacility] = useState(""),
    [priority, setPriority] = useState("routine"),
    [reason, setReason] = useState("follow-up-fixture"),
    [approved, setApproved] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function refresh() {
    try {
      const r = await fetch("/api/referrals", { cache: "no-store" });
      if (!r.ok) {
        setRows(null);
        setError("Referral workspace unavailable to this account.");
        return;
      }
      setRows((await r.json()).data);
      const q = await fetch("/api/referrals?view=acute", { cache: "no-store" });
      if (q.ok) {
        const d = (await q.json()).data;
        setPending(d.pending);
        setCases(d.cases);
      } else {
        setPending([]);
        setCases([]);
      }
      if (appointment) {
        const d = await fetch("/api/referrals?view=directory", { cache: "no-store" });
        setDirectory(d.ok ? (await d.json()).data : []);
      }
    } catch {
      setRows(null);
      setError("Unable to load this workspace.");
    }
  }
  useEffect(() => {
    void refresh();
  }, [appointment]);
  async function send(action: string, id: string, command: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/referrals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, id, command })
      });
      if (!r.ok)
        setError(
          "Action not accepted. Refresh and review consent, authorization and current status."
        );
      await refresh();
    } catch {
      setError("Request not confirmed. Refresh before retrying.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="nh-shell provider-schedule">
      <a href="/schedule">Back to clinician schedule</a>
      <h1>Synthetic referral and acute follow-up workspace</h1>
      <p>
        Fictional rehearsals only. No real referral, patient contact, clinical decision rules,
        transport or payment is provided.
      </p>
      <p role="note">
        Emergency safety action does not wait for payment, account verification, or referral
        acceptance.
      </p>
      <button disabled={busy} onClick={() => void refresh()}>
        Refresh
      </button>
      {error && <p role="alert">{error}</p>}
      {appointment && rows !== null && (
        <section className="nh-surface provider-panel">
          <h2>Issue a fictional referral for this encounter</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send("issue", appointment, { facilityId: facility, priority, reason, approved });
            }}
          >
            <label htmlFor="fixture-facility">Approved fictional receiving facility</label>
            <select
              id="fixture-facility"
              value={facility}
              onChange={(e) => setFacility(e.target.value)}
            >
              <option value="">Select facility</option>
              {directory.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} · {d.capability}
                </option>
              ))}
            </select>
            <label htmlFor="fixture-priority">Clinician-selected priority (not a diagnosis)</label>
            <select
              id="fixture-priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
            >
              {["routine", "priority", "urgent", "emergency"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <label htmlFor="fixture-reason">Fictional reason</label>
            <select id="fixture-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
              {["follow-up-fixture", "in-person-review-fixture", "capability-fixture"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <label>
              <input
                type="checkbox"
                checked={approved}
                onChange={(e) => setApproved(e.target.checked)}
              />{" "}
              Confirm fictional referral and minimum-necessary packet.
            </label>
            <button disabled={busy || !approved || !facility}>
              Issue referral (await patient consent)
            </button>
          </form>
          {!directory.length && (
            <p>No verified fictional recipient in the directory. Do not assume availability.</p>
          )}
        </section>
      )}
      <section aria-labelledby="referral-cases">
        <h2 id="referral-cases">Referral cases</h2>
        {rows?.length === 0 && <p>No referrals available.</p>}
        <ul>
          {rows?.map((r) => (
            <li key={r.id} className="nh-surface provider-panel">
              <h3>{r.facility}</h3>
              <p>
                {r.capability} · {r.priority} · {r.reason}
              </p>
              <p>
                State: {r.state} · {r.role}
              </p>
              {actions(r).map((a) => (
                <button
                  key={a}
                  disabled={busy}
                  onClick={() => void send("transition", r.id, { action: a, version: r.version })}
                >
                  {labels[a]}
                </button>
              ))}
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="acute-cases">
        <h2 id="acute-cases">Acute concern follow-up</h2>
        {pending.map((p) => (
          <div key={p.id} className="nh-surface provider-panel">
            <p>
              {p.fixtureRef} · {p.urgency}
            </p>
            <button
              disabled={busy}
              onClick={() => void send("acute/open", p.id, { version: p.version })}
            >
              Open fictional safety follow-up
            </button>
          </div>
        ))}
        {cases.map((c) => (
          <div key={c.id} className="nh-surface provider-panel">
            <p>
              {c.severity} · {c.source} · {c.state}
            </p>
            {(
              (
                {
                  open: ["contact-confirmed", "contact-failed"],
                  "contact-failed": ["contact-confirmed", "contact-failed"],
                  "contact-confirmed": ["outcome-confirmed"],
                  "outcome-confirmed": ["close"]
                } as Record<string, string[]>
              )[c.state] ?? []
            ).map((a) => (
              <button
                key={a}
                disabled={busy}
                onClick={() =>
                  void send("acute/transition", c.id, { action: a, version: c.version })
                }
              >
                {labels[a]}
              </button>
            ))}
          </div>
        ))}
        {!pending.length && !cases.length && (
          <p>No authorized cases available. Displaying guidance does not close an acute case.</p>
        )}
      </section>
    </main>
  );
}
