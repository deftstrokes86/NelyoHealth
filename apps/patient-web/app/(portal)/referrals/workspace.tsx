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
  shareAuthorized: boolean;
  version: number;
};
export function MyReferralWorkspace() {
  const [rows, setRows] = useState<Referral[] | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function refresh() {
    try {
      const r = await fetch("/api/referrals", { cache: "no-store" });
      if (!r.ok) {
        setError("Referrals unavailable to this account.");
        setRows(null);
        return;
      }
      setRows(((await r.json()).data as Referral[]).filter((x) => x.role === "patient"));
    } catch {
      setError("Could not load referrals.");
      setRows(null);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  async function send(r: Referral, action: string) {
    setBusy(true);
    setError("");
    try {
      const x = await fetch("/api/referrals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: r.id, action, version: r.version })
      });
      if (!x.ok) setError("Updated status could not be confirmed. Refresh before retrying.");
      await refresh();
    } catch {
      setError("Request not confirmed. Refresh before retrying.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-6 px-6 py-12">
      <a href="/dashboard">Back to dashboard</a>
      <h1>Fictional care referrals</h1>
      <p>
        These are synthetic rehearsals. No real referrals or clinical records are sent, and
        acceptance is not guaranteed.
      </p>
      <p>
        <a href="/emergency" className="underline">
          Emergency information — no payment required
        </a>
      </p>
      <button disabled={busy} onClick={() => void refresh()}>
        Refresh
      </button>
      {error && <p role="alert">{error}</p>}
      {rows?.length === 0 && <p>No referrals available.</p>}
      <ul>
        {rows?.map((r) => (
          <li key={r.id} className="rounded border p-4">
            <h2>{r.facility}</h2>
            <p>
              {r.capability} · {r.priority} · {r.reason}
            </p>
            <p>State: {r.state}</p>
            {r.state === "issued" && (
              <button disabled={busy} onClick={() => void send(r, "consent")}>
                Authorize sharing this minimum fictional referral packet with {r.facility}
              </button>
            )}
            {r.state === "closed" && r.shareAuthorized && (
              <button disabled={busy} onClick={() => void send(r, "withdraw-sharing")}>
                Withdraw ongoing referral sharing
              </button>
            )}
            {!["closed", "cancelled", "expired"].includes(r.state) && (
              <button disabled={busy} onClick={() => void send(r, "cancel")}>
                Cancel referral and withdraw sharing
              </button>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
