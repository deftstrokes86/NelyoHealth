"use client";

import { useEffect, useState } from "react";
type Row = { reviewId: string; version: number; evidenceRef: string };

export function ReviewQueue() {
  const [rows, setRows] = useState<Row[]>([]);
  const [message, setMessage] = useState("Loading assigned synthetic reviews.");
  const [busy, setBusy] = useState(false);
  async function refresh() {
    try {
      const res = await fetch("/api/identity-review", { cache: "no-store" });
      if (!res.ok) { setRows([]); setMessage("The synthetic review queue is unavailable for this session."); return; }
      const x = await res.json() as { data: Row[] };
      setRows(x.data);
      setMessage(x.data.length ? "" : "No submitted synthetic reviews.");
    } catch { setRows([]); setMessage("Could not load the queue."); }
  }
  useEffect(() => { void refresh(); }, []);
  async function decide(row: Row, action: "approved" | "needs-information") {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/identity-review", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ reviewId: row.reviewId, version: row.version, action })
      });
      await refresh();
      if (!res.ok) setMessage("Decision not confirmed. Review the current queue before retrying.");
    } catch { setMessage("Decision not confirmed. Refresh the queue before retrying."); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" disabled={busy} onClick={() => void refresh()}>Refresh queue</button>
    <p role="status">{message}</p>
    <ul>{rows.map(row => <li key={row.reviewId} className="nh-surface provider-panel">
      <p>Synthetic reference: {row.evidenceRef}</p>
      <button type="button" disabled={busy} onClick={() => void decide(row, "needs-information")}>
        Request more information
      </button>{" "}
      <button type="button" disabled={busy} onClick={() => void decide(row, "approved")}>
        Approve fixture
      </button>
    </li>)}</ul>
  </>;
}
