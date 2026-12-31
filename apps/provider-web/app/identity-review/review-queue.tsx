"use client";
import { useEffect, useRef, useState } from "react";
import styles from "./identity-queue.module.css";
type Row = { reviewId: string; version: number; evidenceRef: string; duplicateReference: boolean };
type Action = "approved" | "needs-information";
type Decision = { row: Row; action: Action };
export function ReviewQueue() {
  const [rows, setRows] = useState<Row[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [decision, setDecision] = useState<Decision | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  async function refresh() {
    setState("loading");
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/identity-review", { cache: "no-store" });
      if (!res.ok) throw Error();
      const { data } = (await res.json()) as { data: Row[] };
      if (!Array.isArray(data)) throw Error();
      setRows(data);
      setState("ready");
      return true;
    } catch {
      setRows([]);
      setState("unavailable");
      setError("The assigned review queue is unavailable. Refresh or return to your schedule.");
      return false;
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  function start(row: Row, action: Action) {
    setDecision({ row, action });
    dialog.current?.showModal();
  }
  function close() {
    if (!busy) {
      dialog.current?.close();
      setDecision(null);
    }
  }
  async function confirm() {
    if (!decision || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    const selected = decision;
    try {
      const res = await fetch("/api/identity-review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          reviewId: selected.row.reviewId,
          version: selected.row.version,
          action: selected.action
        })
      });
      dialog.current?.close();
      setDecision(null);
      const refreshed = await refresh();
      if (!res.ok) setError("Decision not confirmed. Review the current queue before retrying.");
      else if (refreshed)
        setNotice(
          selected.action === "approved"
            ? "Fictional reference approved."
            : "Correction requested for this fictional reference."
        );
      else
        setError(
          "The decision request succeeded, but the current queue could not be confirmed. Refresh before continuing."
        );
    } catch {
      dialog.current?.close();
      setDecision(null);
      setRows([]);
      setState("unavailable");
      setError("Decision not confirmed. Refresh the queue before retrying.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={styles.queue} aria-labelledby="queue-heading">
      <header className={styles.queueHeader}>
        <div>
          <span className={styles.kicker}>Assigned work</span>
          <h2 id="queue-heading">Review inbox</h2>
          <p>
            Decisions are applied only to the current fictional reference and its review version.
          </p>
        </div>
        <button
          type="button"
          className={styles.secondary}
          disabled={busy || state === "loading"}
          onClick={() => void refresh()}
        >
          <span aria-hidden>↻</span>
          Refresh queue
        </button>
      </header>
      {state === "loading" && <p role="status">Checking assigned synthetic reviews…</p>}
      {state === "ready" && (
        <p role="status">
          {rows.length === 0
            ? "No submitted synthetic reviews."
            : `${rows.length} assigned ${rows.length === 1 ? "reference" : "references"} awaiting review.`}
        </p>
      )}
      {error && (
        <p role="alert" className={styles.feedback}>
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className={styles.feedback}>
          {notice}
        </p>
      )}
      {state === "ready" && rows.length > 0 && (
        <ul className={styles.rows}>
          {rows.map((row) => (
            <li key={row.reviewId} className={styles.card}>
              <div className={styles.reference}>
                <span className={styles.icon}>
                  <span aria-hidden>ID</span>
                </span>
                <div>
                  <span>Synthetic reference</span>
                  <h3>{row.evidenceRef}</h3>
                  <p>Version {row.version} · Awaiting assigned review</p>
                  {row.duplicateReference && (
                    <p role="status">
                      A possible duplicate reference needs correction before approval.
                    </p>
                  )}
                </div>
              </div>
              <div className={styles.actions}>
                <button
                  type="button"
                  disabled={busy}
                  className={styles.secondary}
                  onClick={() => start(row, "needs-information")}
                >
                  Request more information
                </button>
                <button
                  type="button"
                  disabled={busy || row.duplicateReference}
                  className={styles.primary}
                  onClick={() => start(row, "approved")}
                >
                  Approve fixture
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby="confirm-review-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
          else setDecision(null);
        }}
      >
        {decision && (
          <>
            <h2 id="confirm-review-title">
              {decision.action === "approved"
                ? "Confirm fictional approval"
                : "Confirm correction request"}
            </h2>
            <p>
              Apply this decision to {decision.row.evidenceRef}, version {decision.row.version}. No
              real identity is being verified.
            </p>
            <div className={styles.actions}>
              <button type="button" disabled={busy} className={styles.secondary} onClick={close}>
                Keep in queue
              </button>
              <button
                type="button"
                disabled={busy}
                className={styles.primary}
                onClick={() => void confirm()}
              >
                {busy ? "Saving…" : "Confirm decision"}
              </button>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
}
