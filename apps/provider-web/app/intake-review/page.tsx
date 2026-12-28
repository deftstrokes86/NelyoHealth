"use client";
import { useEffect, useState } from "react";
type Item = {
  id: string;
  fixtureRef: string;
  reason: string;
  urgency: string;
  communication: string;
  state: string;
  version: number;
};
export default function IntakeReviewPage() {
  const [rows, setRows] = useState<Item[] | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function refresh() {
    setError("");
    try {
      const r = await fetch("/api/intake-review", { cache: "no-store" });
      if (!r.ok) {
        setRows(null);
        setError("Intake review unavailable to this account.");
        return;
      }
      setRows((await r.json()).data);
    } catch {
      setError("Unable to load queue.");
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  async function decide(row: Item, action: string) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/intake-review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: row.id, version: row.version, action })
      });
      if (!r.ok) {
        setError("Action not accepted. Refresh the case.");
        return;
      }
      await refresh();
    } catch {
      setError("Request could not be confirmed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="nh-shell provider-schedule">
      <a href="/schedule">Back to clinician schedule</a>
      <h1>Synthetic intake review</h1>
      <p>
        Assigned elevated clinician only. These are fictional choices, not validated clinical
        triage. No automated declaration that an emergency is absent.
      </p>
      <button onClick={() => void refresh()} disabled={busy}>
        Refresh intake queue
      </button>
      {error && <p role="alert">{error}</p>}
      {rows?.length === 0 && <p>No pending intake.</p>}
      <ul>
        {rows?.map((row) => (
          <li key={row.id} className="nh-surface provider-panel">
            <h2>{row.fixtureRef}</h2>
            <p>
              {row.reason} · patient-reported {row.urgency}
            </p>
            <p>Communication: {row.communication}</p>
            <p>State: {row.state}</p>
            {row.state === "emergency-guidance" ? (
              <p>Emergency guidance shown. Routine booking cannot be cleared in this workflow.</p>
            ) : (
              <>
                {row.state === "pending-review" && (
                  <button disabled={busy} onClick={() => void decide(row, "clear-routine-fixture")}>
                    Clear routine fixture for rehearsal
                  </button>
                )}
                <button disabled={busy} onClick={() => void decide(row, "require-in-person")}>
                  Require in-person assessment
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
