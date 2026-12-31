"use client";
import { useEffect, useRef, useState } from "react";
import styles from "../identity-review/identity-queue.module.css";
type Item = {
  id: string;
  fixtureRef: string;
  reason: string;
  urgency: string;
  communication: string;
  state: string;
  version: number;
};
type Action = "clear-routine-fixture" | "require-in-person";
export function IntakeQueue() {
  const [rows, setRows] = useState<Item[] | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [choice, setChoice] = useState<{ row: Item; action: Action } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  async function refresh() {
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch("/api/intake-review", { cache: "no-store" });
      if (!r.ok) throw Error();
      const { data } = await r.json();
      if (!Array.isArray(data)) throw Error();
      setRows(data);
      return true;
    } catch {
      setRows(null);
      setError("Intake review unavailable to this account. Refresh or return to your schedule.");
      return false;
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  function ask(row: Item, action: Action) {
    setChoice({ row, action });
    dialog.current?.showModal();
  }
  function close() {
    if (!busy) {
      dialog.current?.close();
      setChoice(null);
    }
  }
  async function decide() {
    if (!choice || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    const { row, action } = choice;
    try {
      const r = await fetch("/api/intake-review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: row.id, version: row.version, action })
      });
      dialog.current?.close();
      setChoice(null);
      const refreshed = await refresh();
      if (!r.ok) setError("Decision not confirmed. Review the current case before retrying.");
      else if (refreshed) setNotice("The fictional intake decision is confirmed.");
      else
        setError(
          "The decision was accepted, but the current queue could not be confirmed. Refresh before continuing."
        );
    } catch {
      dialog.current?.close();
      setChoice(null);
      setRows(null);
      setError("Decision could not be confirmed. Refresh the queue before retrying.");
    } finally {
      setBusy(false);
    }
  }
  const display = rows
    ? [...rows].sort(
        (a, b) =>
          Number(b.state === "emergency-guidance") - Number(a.state === "emergency-guidance")
      )
    : null;
  const words = (s: string) => s.replaceAll("-", " ");
  return (
    <section className={styles.queue} aria-labelledby="intake-inbox">
      <header className={styles.queueHeader}>
        <div>
          <span className={styles.kicker}>Assigned work · fictional cases</span>
          <h2 id="intake-inbox">Assigned intake inbox</h2>
          <p>
            Review the actual submitted choices. Patient-reported urgency is not a clinical risk
            determination.
          </p>
        </div>
        <button
          type="button"
          className={styles.secondary}
          disabled={busy || loading}
          onClick={() => void refresh()}
        >
          <span aria-hidden>↻</span>Refresh intake queue
        </button>
      </header>
      {loading && <p role="status">Checking assigned intakes…</p>}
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
      {!loading && display?.length === 0 && <p role="status">No pending intake.</p>}
      {!loading && !!display?.length && (
        <ul className={styles.rows}>
          {display.map((row) => (
            <li className={styles.card} key={row.id}>
              <div className={styles.reference}>
                <span className={styles.icon} aria-hidden>
                  IN
                </span>
                <div>
                  <span>Fictional reference · version {row.version}</span>
                  <h3>{row.fixtureRef}</h3>
                  <p>Patient-reported urgency: {words(row.urgency)}</p>
                  <p>
                    Reason: {words(row.reason)} · Communication: {words(row.communication)}
                  </p>
                  <p>State: {words(row.state)}</p>
                </div>
              </div>
              {row.state === "emergency-guidance" ? (
                <p className={styles.feedback} role="status">
                  Emergency guidance shown. Routine booking cannot be cleared in this workflow.
                </p>
              ) : (
                <div className={styles.actions}>
                  {row.state === "pending-review" && (
                    <button
                      type="button"
                      disabled={busy}
                      className={styles.primary}
                      onClick={() => ask(row, "clear-routine-fixture")}
                    >
                      Clear routine fixture for rehearsal
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    className={styles.secondary}
                    onClick={() => ask(row, "require-in-person")}
                  >
                    Require in-person assessment
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby="intake-confirm-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
          else setChoice(null);
        }}
      >
        {choice && (
          <>
            <h2 id="intake-confirm-title">
              {choice.action === "clear-routine-fixture"
                ? "Confirm routine fixture decision"
                : "Confirm in-person requirement"}
            </h2>
            <p>
              Apply this fictional decision to {choice.row.fixtureRef}, version {choice.row.version}
              . This does not provide real clinical clearance or diagnosis.
            </p>
            <div className={styles.actions}>
              <button type="button" className={styles.secondary} disabled={busy} onClick={close}>
                Keep in queue
              </button>
              <button
                type="button"
                className={styles.primary}
                disabled={busy}
                onClick={() => void decide()}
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
