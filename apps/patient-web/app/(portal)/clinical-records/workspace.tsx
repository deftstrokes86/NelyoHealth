"use client";
import { useCallback, useEffect, useRef, useState } from "react";
type Release = {
  version: number;
  summary: string;
  nextSteps: string;
  reason: string | null;
  signedAt: string;
};
type Message = { id: string; role: string; code: string; recordedAt: string; status: string };
type Visit = {
  id: string;
  visitDate: string;
  shareVersion: number;
  sharing: boolean;
  shareHistory: { version: number; authorized: boolean; at: string }[];
  releases: Release[];
  messages: Message[];
};
type Entry = { id: string; type: string; status: string; recordedAt: string };
type History = {
  visits: Visit[];
  recordEntries: Entry[];
  documents: Entry[];
  diagnostics: {
    id: string;
    code: string;
    state: string;
    result: string;
    releasedVersion: number;
  }[];
  referrals: { id: string; priority: string; state: string }[];
};
const when = (s: string) =>
  new Date(s).toLocaleString("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Lagos"
  }) + " WAT";
export function ClinicalRecordsWorkspace() {
  const [history, setHistory] = useState<History | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [retry, setRetry] = useState<{ visitId: string; command: Record<string, unknown> } | null>(
      null
    );
  const readSequence = useRef(0);
  const load = useCallback(async () => {
    const seq = ++readSequence.current;
    try {
      const r = await fetch("/api/clinical-records", { cache: "no-store" });
      if (!r.ok) throw Error();
      const data = (await r.json()).data;
      if (seq === readSequence.current && document.visibilityState === "visible") setHistory(data);
    } catch {
      if (seq !== readSequence.current) return;
      setHistory(null);
      setError("Care history is unavailable to this account. Sign in or refresh.");
    }
  }, []);
  useEffect(() => {
    void load();
    const handle = () => {
      if (document.visibilityState === "visible") void load();
      else {
        readSequence.current++;
        setHistory(null);
      }
    };
    document.addEventListener("visibilitychange", handle);
    return () => {
      document.removeEventListener("visibilitychange", handle);
      readSequence.current++;
    };
  }, [load]);
  async function send(visitId: string, command: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setRetry(null);
    try {
      const r = await fetch("/api/clinical-records", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ visitId, command })
      });
      if (r.status >= 500) {
        if (command.action === "message") setRetry({ visitId, command });
        setError("Request not confirmed. Refresh before retrying.");
      } else if (!r.ok)
        setError("The permission or record changed. Refresh and review before trying again.");
    } catch {
      if (command.action === "message") setRetry({ visitId, command });
      setError("Connection interrupted. Refresh before retrying the same message.");
    } finally {
      await load();
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-10 sm:px-6">
      <a href="/dashboard" className="underline">
        Back to dashboard
      </a>
      <h1 className="text-h3 font-semibold">Fictional care history</h1>
      <p>
        Review signed summaries and release history. This synthetic workspace is not a medical
        service; no real patient communications are delivered.
      </p>
      <a href="/emergency" className="underline">
        Emergency information — no payment required
      </a>
      <button
        type="button"
        className="nh-button nh-button--secondary self-start"
        disabled={busy}
        onClick={() => void load()}
      >
        Refresh care history
      </button>
      {error && (
        <p role="alert" className="rounded border p-3">
          {error}
        </p>
      )}
      {retry && (
        <button
          type="button"
          disabled={busy}
          className="nh-button nh-button--secondary"
          onClick={() => void send(retry.visitId, retry.command)}
        >
          Retry the same fictional message
        </button>
      )}
      {history === null && !error && <p role="status">Loading care history…</p>}
      {history && (
        <>
          <section aria-label="Signed visit summaries" className="flex flex-col gap-3">
            <h2 className="text-h5 font-semibold">Signed visit summaries</h2>
            {history.visits.length === 0 && <p>No signed summaries available.</p>}
            {history.visits.map((v) => (
              <article key={v.id} className="flex flex-col gap-4 rounded border p-4">
                <h3 className="font-semibold">Visit · {when(v.visitDate)}</h3>
                {v.releases.slice(-1).map((r) => (
                  <div key={r.version} className="break-words">
                    <p className="text-body-sm">
                      Current signed release · version {r.version} · {when(r.signedAt)}
                    </p>
                    <p>{r.summary}</p>
                    <p>
                      <strong>Next steps:</strong> {r.nextSteps}
                    </p>
                    {r.reason && <p>Correction reason: {r.reason}</p>}
                  </div>
                ))}
                {v.releases.length > 1 && (
                  <details className="break-words">
                    <summary>Earlier signed releases</summary>
                    {v.releases.slice(0, -1).map((r) => (
                      <div key={r.version} className="border-t py-2">
                        <p>
                          Version {r.version} · {when(r.signedAt)}
                        </p>
                        <p>{r.summary}</p>
                        <p>{r.nextSteps}</p>
                      </div>
                    ))}
                  </details>
                )}
                <div className="rounded border p-3">
                  <p>
                    Exact-visit clinician sharing:{" "}
                    <strong>{v.sharing ? "Authorized" : "Not active"}</strong>
                  </p>
                  <p>
                    Authorization allows only the original signing clinician to see this visit's
                    released record and fictional conversation. General care consent must also be
                    active. Withdrawal does not erase your signed history.
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    className="nh-button nh-button--secondary mt-3"
                    onClick={() =>
                      void send(v.id, {
                        action: v.sharing ? "withdraw" : "grant",
                        version: v.shareVersion
                      })
                    }
                  >
                    {v.sharing ? "Withdraw this visit's sharing" : "Authorize this visit's sharing"}
                  </button>
                  {v.shareHistory.length > 0 && (
                    <details className="mt-3">
                      <summary>Permission history</summary>
                      <ul>
                        {v.shareHistory.map((h) => (
                          <li key={h.version}>
                            {h.authorized ? "Granted" : "Withdrawn"} · {when(h.at)} · version{" "}
                            {h.version}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
                <h4 className="font-semibold">Visit conversation</h4>
                <p>
                  Recorded messages are local rehearsal records, not confirmation of external
                  delivery or clinical review.
                </p>
                {v.messages.length === 0 && <p>No recorded messages.</p>}
                <ul className="flex flex-col gap-2">
                  {v.messages.map((m) => (
                    <li key={m.id} className="rounded border p-2 break-words">
                      {m.role}: {m.code} · {when(m.recordedAt)} · {m.status}
                    </li>
                  ))}
                </ul>
                {v.sharing && (
                  <button
                    type="button"
                    className="nh-button nh-button--primary self-start"
                    disabled={busy}
                    onClick={() =>
                      void send(v.id, {
                        action: "message",
                        scopeVersion: v.shareVersion,
                        id: crypto.randomUUID(),
                        code: "question-fixture"
                      })
                    }
                  >
                    Record fictional follow-up question
                  </button>
                )}
              </article>
            ))}
          </section>
          <section className="grid gap-3 sm:grid-cols-2" aria-label="Other record history">
            <article className="rounded border p-4">
              <h2 className="font-semibold">Medical record entries</h2>
              <p>Clinical contents are not shown here.</p>
              {history.recordEntries.length === 0 && <p>No entries.</p>}
              <ul>
                {history.recordEntries.map((e) => (
                  <li key={e.id}>
                    {e.type} · {e.status} · {when(e.recordedAt)}
                  </li>
                ))}
              </ul>
            </article>
            <article className="rounded border p-4">
              <h2 className="font-semibold">Documents</h2>
              <p>Document types only; no storage location or download.</p>
              {history.documents.length === 0 && <p>No documents.</p>}
              <ul>
                {history.documents.map((e) => (
                  <li key={e.id}>
                    {e.type} · {when(e.recordedAt)}
                  </li>
                ))}
              </ul>
            </article>
            <article className="rounded border p-4">
              <h2 className="font-semibold">Released diagnostics</h2>
              {history.diagnostics.length === 0 && <p>No results released.</p>}
              <ul>
                {history.diagnostics.map((e) => (
                  <li key={e.id} className="break-words">
                    {e.code} · {e.result} · release {e.releasedVersion} · {e.state}
                  </li>
                ))}
              </ul>
              <a className="underline" href="/diagnostics">
                Diagnostic details
              </a>
            </article>
            <article className="rounded border p-4">
              <h2 className="font-semibold">Referral history</h2>
              {history.referrals.length === 0 && <p>No referrals.</p>}
              <ul>
                {history.referrals.map((e) => (
                  <li key={e.id}>
                    {e.priority} · {e.state}
                  </li>
                ))}
              </ul>
              <a className="underline" href="/referrals">
                Referral details
              </a>
            </article>
          </section>
        </>
      )}
    </main>
  );
}
