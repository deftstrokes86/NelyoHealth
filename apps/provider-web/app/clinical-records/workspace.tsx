"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
type Visit = {
  id: string;
  visitDate: string;
  shareVersion: number;
  releases: {
    version: number;
    summary: string;
    nextSteps: string;
    reason: string | null;
    signedAt: string;
  }[];
  messages: { id: string; role: string; code: string; status: string }[];
};
export function ClinicalReleaseWorkspace() {
  const [rows, setRows] = useState<Visit[] | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [retry, setRetry] = useState<{ visitId: string; command: Record<string, unknown> } | null>(
      null
    );
  const readSequence = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++readSequence.current;
    try {
      const r = await fetch("/api/clinical-records", { cache: "no-store" });
      if (!r.ok) throw Error();
      const data = (await r.json()).data;
      if (seq === readSequence.current && document.visibilityState === "visible") setRows(data);
    } catch {
      if (seq !== readSequence.current) return;
      setRows(null);
      setError("The visit records are unavailable. Refresh or sign in again.");
    }
  }, []);
  useEffect(() => {
    void refresh();
    const change = () => {
      if (document.visibilityState === "visible") void refresh();
      else {
        readSequence.current++;
        setRows(null);
      }
    };
    document.addEventListener("visibilitychange", change);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 15000);
    return () => {
      document.removeEventListener("visibilitychange", change);
      window.clearInterval(timer);
      readSequence.current++;
    };
  }, [refresh]);
  async function send(visitId: string, command: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setRetry(null);
    let confirmed = false;
    try {
      const r = await fetch("/api/clinical-records", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ visitId, command })
      });
      confirmed = r.ok;
      if (!r.ok) {
        if (r.status >= 500 && command.action === "message") setRetry({ visitId, command });
        setError("Record or permission could not be confirmed. Review the refreshed queue.");
      }
    } catch {
      if (command.action === "message") setRetry({ visitId, command });
      setError("Connection interrupted. Check the refreshed queue before retrying.");
    } finally {
      await refresh();
      setBusy(false);
    }
    return confirmed;
  }
  function amend(e: FormEvent<HTMLFormElement>, v: Visit) {
    e.preventDefault();
    const form = e.currentTarget;
    const b = new FormData(form);
    void send(v.id, {
      action: "amend",
      scopeVersion: v.shareVersion,
      version: v.releases.at(-1)!.version,
      summary: b.get("summary"),
      nextSteps: b.get("next"),
      reason: b.get("reason"),
      approved: b.get("approved") === "on"
    }).then((confirmed) => {
      if (confirmed) form.reset();
    });
  }
  return (
    <main className="nh-shell provider-schedule" style={{ overflowWrap: "anywhere" }}>
      <header className="nh-surface provider-panel">
        <a href="/schedule">Back to schedule</a>
        <h1>Fictional clinical release queue</h1>
        <p>
          Only your own signed visits with current patient authorization are listed. No real
          clinical documentation or external communication.
        </p>
        <button
          type="button"
          className="nh-button nh-button--secondary"
          disabled={busy}
          onClick={() => void refresh()}
        >
          Refresh authorized visits
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      {retry && (
        <button
          type="button"
          disabled={busy}
          className="nh-button nh-button--secondary"
          onClick={() => void send(retry.visitId, retry.command)}
        >
          Retry the same recorded message
        </button>
      )}
      {rows === null && !error && <p role="status">Loading authorized visits…</p>}
      {rows?.length === 0 && <p>No authorized signed visits.</p>}
      {rows?.map((v) => (
        <section
          key={v.id}
          className="nh-surface nh-surface--raised provider-panel"
          style={{ display: "grid", gap: "1rem", minWidth: 0 }}
        >
          <h2>
            Visit · {new Date(v.visitDate).toLocaleString("en-NG", { timeZone: "Africa/Lagos" })}{" "}
            WAT
          </h2>
          {v.releases.map((r) => (
            <div key={r.version}>
              <h3>
                Signed version {r.version}
                {r === v.releases.at(-1) ? " · current" : ""}
              </h3>
              <p>{r.summary}</p>
              <p>{r.nextSteps}</p>
              {r.reason && <p>Correction reason: {r.reason}</p>}
            </div>
          ))}
          <form
            onSubmit={(e) => amend(e, v)}
            style={{ display: "grid", gap: "0.75rem", minWidth: 0 }}
          >
            <h3>Append a fictional signed correction</h3>
            <p>
              Enter fictional values beginning SYN- and use uppercase letters, numbers, spaces and
              hyphens. The existing version is never overwritten.
            </p>
            <label>
              Corrected summary{" "}
              <input
                name="summary"
                required
                pattern={"SYN-[A-Z0-9 \\-]{1,240}"}
                maxLength={244}
                style={{ display: "block", width: "100%", minWidth: 0 }}
              />
            </label>
            <label>
              Corrected next steps{" "}
              <input
                name="next"
                required
                pattern={"SYN-[A-Z0-9 \\-]{1,240}"}
                maxLength={244}
                style={{ display: "block", width: "100%", minWidth: 0 }}
              />
            </label>
            <label>
              Correction reason{" "}
              <input
                name="reason"
                required
                pattern={"SYN-[A-Z0-9 \\-]{1,240}"}
                maxLength={244}
                style={{ display: "block", width: "100%", minWidth: 0 }}
              />
            </label>
            <label>
              <input type="checkbox" name="approved" required /> Sign this fictional correction
            </label>
            <button type="submit" disabled={busy} className="nh-button nh-button--primary">
              Append signed version
            </button>
          </form>
          <h3>Recorded visit conversation</h3>
          {v.messages.length === 0 && <p>No recorded messages.</p>}
          <ul>
            {v.messages.map((m) => (
              <li key={m.id}>
                {m.role}: {m.code} · {m.status}
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="nh-button nh-button--secondary"
            disabled={busy}
            onClick={() =>
              void send(v.id, {
                action: "message",
                scopeVersion: v.shareVersion,
                id: crypto.randomUUID(),
                code: "acknowledged-fixture"
              })
            }
          >
            Record fictional acknowledgement
          </button>
        </section>
      ))}
    </main>
  );
}
