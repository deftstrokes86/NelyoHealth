"use client";
import { useEffect, useRef, useState } from "react";
import { ShieldCheck, RefreshCw } from "lucide-react";
import styles from "./consultation-consent.module.css";
type Action = "grant" | "withdraw";
export function ConsultationConsent() {
  const [granted, setGranted] = useState<boolean | null>(null),
    [loading, setLoading] = useState(true),
    [message, setMessage] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [action, setAction] = useState<Action | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  async function load() {
    setLoading(true);
    setNotice("");
    setMessage("");
    try {
      const response = await fetch("/api/consultation-consent", { cache: "no-store" });
      if (!response.ok) throw Error();
      const { data } = await response.json();
      if (typeof data?.granted !== "boolean") throw Error();
      setGranted(data.granted);
    } catch {
      setGranted(null);
      setMessage("Consent status is unavailable. Refresh before trying again.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  function ask(next: Action) {
    setAction(next);
    dialog.current?.showModal();
  }
  function close() {
    if (!busy) {
      dialog.current?.close();
      setAction(null);
    }
  }
  async function change() {
    if (busy || granted === null || !action) return;
    setBusy(true);
    setNotice("");
    setMessage("");
    try {
      const response = await fetch("/api/consultation-consent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action })
      });
      if (!response.ok) throw Error();
      const { data } = await response.json();
      if (typeof data?.granted !== "boolean") throw Error();
      setGranted(data.granted);
      if (data.granted === (action === "grant")) setNotice("Your permission change is confirmed.");
      else
        setMessage(
          "The current permission differs from your request. Refresh before trying again."
        );
    } catch {
      setGranted(null);
      setMessage("Consent change was not confirmed. Refresh status before retrying.");
    } finally {
      dialog.current?.close();
      setAction(null);
      setBusy(false);
    }
  }
  return (
    <section className={styles.panel} aria-label="Synthetic consultation consent">
      <h3>
        <ShieldCheck size={20} aria-hidden /> Consultation consent (local rehearsal)
      </h3>
      <p>
        This test consent allows the assigned clinician to start your fictional consultation. It
        does not authorize real care or sharing any real medical data. You can withdraw it here.
      </p>
      {loading && <p role="status">Checking current consultation permission…</p>}
      {!loading && granted !== null && (
        <p role="status" className={styles.state}>
          {granted
            ? "Synthetic consultation consent granted."
            : "Synthetic consultation consent not granted."}
        </p>
      )}
      {message && <p role="alert">{message}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className={styles.actions}>
        {!loading && granted !== null && (
          <button
            type="button"
            className={styles.primary}
            disabled={busy}
            onClick={() => ask(granted ? "withdraw" : "grant")}
          >
            {granted
              ? "Withdraw synthetic consultation consent"
              : "Grant synthetic consultation consent"}
          </button>
        )}
        <button
          type="button"
          className={styles.secondary}
          disabled={busy || loading}
          onClick={() => void load()}
        >
          <RefreshCw size={18} aria-hidden /> Refresh consent status
        </button>
      </div>
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby="consent-dialog-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
          else setAction(null);
        }}
      >
        {action && (
          <>
            <h2 id="consent-dialog-title">
              {action === "grant" ? "Confirm consultation consent" : "Confirm withdrawal"}
            </h2>
            <p>
              {action === "grant"
                ? "You are allowing the assigned clinician to start this fictional consultation. This does not grant unrelated access."
                : "Withdrawing this permission prevents the assigned clinician from starting a fictional consultation until you grant it again. It does not delete the care record."}
            </p>
            <div className={styles.actions}>
              <button type="button" className={styles.secondary} disabled={busy} onClick={close}>
                Keep current permission
              </button>
              <button
                type="button"
                disabled={busy}
                className={styles.primary}
                onClick={() => void change()}
              >
                {busy ? "Saving…" : action === "grant" ? "Confirm grant" : "Confirm withdrawal"}
              </button>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
}
