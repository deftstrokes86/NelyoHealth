"use client";

import { useCallback, useEffect, useState } from "react";

type Monitor = {
  mode: "local-synthetic";
  queued: number;
  sent: number;
  failed: number;
  deadLettered: number;
  retryDue: number;
  suppressed: number;
  retainedOccurrences: number;
};
type Sweep = {
  queued: number;
  sent: number;
  failed: number;
  deadLettered: number;
  suppressed: number;
  busy: boolean;
};

export function NotificationsPanel({ canManage }: { canManage: boolean }) {
  const [monitor, setMonitor] = useState<Monitor | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/operator?view=notifications", { cache: "no-store" });
      if (!response.ok) throw new Error("unavailable");
      const { data } = (await response.json()) as { data: Monitor };
      setMonitor(data);
      setError("");
    } catch {
      setMonitor(null);
      setError("Notification monitoring is unavailable to this account or local configuration.");
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function sweep() {
    if (busy || !canManage) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/operator", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "module-action", module: "notifications", command: {} })
      });
      if (!response.ok) throw new Error("unavailable");
      const { data } = (await response.json()) as { data: Sweep };
      setMessage(
        data.busy
          ? "The worker is already checking notifications. Refresh shortly."
          : `Rehearsal completed. Queued ${data.queued}, simulated acceptance ${data.sent}, failed ${data.failed}, terminal ${data.deadLettered}, suppressed ${data.suppressed}.`
      );
      await refresh();
    } catch {
      setError("Rehearsal result could not be confirmed. Refresh the monitor before retrying.");
    } finally {
      setBusy(false);
    }
  }

  const cards = monitor
    ? ([
        ["Queued", monitor.queued],
        ["Simulated accepted", monitor.sent],
        ["Failed / backing off", monitor.failed],
        ["Retries due now", monitor.retryDue],
        ["Terminal failures", monitor.deadLettered],
        ["Suppressed before delivery", monitor.suppressed],
        ["Retained scheduling occurrences", monitor.retainedOccurrences]
      ] as const)
    : [];

  return (
    <section aria-label="Notification monitoring" style={{ display: "grid", gap: 16 }}>
      <header>
        <h2>Notification monitoring</h2>
        <p>
          Local synthetic delivery only. No real recipients, provider calls or clinical message
          content.
        </p>
      </header>
      {monitor && (
        <dl
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))",
            gap: 12
          }}
        >
          {cards.map(([label, count]) => (
            <div
              key={label}
              style={{ border: "1px solid #aab4c2", borderRadius: 12, padding: "1rem" }}
            >
              <dt>{label}</dt>
              <dd style={{ fontSize: "1.5rem", fontWeight: 600, margin: 0 }}>{count}</dd>
            </div>
          ))}
        </dl>
      )}
      {monitor && monitor.deadLettered > 0 && (
        <p role="alert">
          Terminal failures need investigation. The bounded retry policy will not resend
          dead-lettered notifications.
        </p>
      )}
      {monitor && monitor.retryDue > 0 && (
        <p role="status">
          The local worker can retry currently eligible notifications when backoff elapses.
        </p>
      )}
      <p>
        Reminders apply to upcoming confirmed appointments within 24 hours. Follow-up alerts require
        a signed release. Both require current consent and patient opt-in.
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
        <button type="button" disabled={busy} onClick={() => void refresh()}>
          Refresh notification monitor
        </button>
        {canManage && monitor && (
          <button type="button" disabled={busy} onClick={() => void sweep()}>
            Run local notification check
          </button>
        )}
      </div>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
