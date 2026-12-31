"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import styles from "./dashboard.module.css";
export function DashboardRefresh() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      className={styles.secondary}
      type="button"
      disabled={pending}
      onClick={() => start(() => router.refresh())}
    >
      <RefreshCw size={20} aria-hidden />
      {pending ? "Refreshing…" : "Refresh dashboard"}
    </button>
  );
}
export function MutationButton({
  action,
  label,
  pendingLabel = "Working…",
  variant = "secondary",
  confirmMessage,
  ariaLabel
}: {
  action: string;
  label: string;
  pendingLabel?: string;
  variant?: "secondary" | "ghost";
  confirmMessage?: string;
  ariaLabel?: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const dialog = useRef<HTMLDialogElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  function close() {
    dialog.current?.close();
    trigger.current?.focus();
  }
  async function submit() {
    if (pending) return;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch(action, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}"
      });
      if (!r.ok) {
        setError("The update was not accepted. Refresh your dashboard before trying again.");
        return;
      }
      close();
      setNotice("Update confirmed.");
      router.refresh();
    } catch {
      setError("We couldn’t confirm the change. Refresh before trying again.");
    } finally {
      setPending(false);
    }
  }
  function start() {
    if (confirmMessage) {
      setError("");
      dialog.current?.showModal();
    } else void submit();
  }
  return (
    <div className={styles.mutation}>
      <button
        ref={trigger}
        aria-label={ariaLabel}
        type="button"
        className={variant === "ghost" ? styles.ghost : styles.secondary}
        onClick={start}
        disabled={pending}
      >
        {pending ? pendingLabel : label}
      </button>
      {!confirmMessage && error && (
        <span role="alert" className={styles.error}>
          {error}
        </span>
      )}
      {notice && (
        <span role="status" className={styles.feedback}>
          {notice}
        </span>
      )}
      {confirmMessage && (
        <dialog
          ref={dialog}
          className={styles.dialog}
          aria-label="Confirm appointment cancellation"
          onCancel={(e) => {
            e.preventDefault();
            if (!pending) close();
          }}
        >
          <h2>Cancel appointment?</h2>
          <p>{confirmMessage}</p>
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <div className={styles.dialogActions}>
            <button
              type="button"
              className={styles.primary}
              disabled={pending}
              onClick={() => void submit()}
            >
              {pending ? pendingLabel : "Confirm cancellation"}
            </button>
            <button type="button" className={styles.secondary} disabled={pending} onClick={close}>
              Keep appointment
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}
