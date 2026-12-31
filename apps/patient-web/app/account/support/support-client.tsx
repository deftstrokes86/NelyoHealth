"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { LifeBuoy, RefreshCw, Clock3, CheckCircle2 } from "lucide-react";
import styles from "./support.module.css";
const labels = {
  "account-help": "Account assistance",
  "identity-review-help": "Identity review assistance",
  "lost-authenticator": "Lost authenticator assistance",
  "service-complaint": "Fictional service complaint routing"
} as const;
const details = {
  "account-help": "For a question about your existing signed-in account.",
  "identity-review-help": "For assistance with the existing fictional identity-review process.",
  "lost-authenticator":
    "A handoff requires an independently verified identity review. This request cannot reset your authenticator.",
  "service-complaint":
    "Routes a fictional service complaint for operator review. Acknowledgement is not a complaint resolution."
};
type Kind = keyof typeof labels;
type Case = {
  id: string;
  kind: Kind;
  state: "open" | "triaged" | "awaiting-patient" | "handoff-ready" | "closed" | "cancelled";
  version: number;
  patientAcknowledged: boolean;
  updatedAt: string;
};
const next: Record<Case["state"], string> = {
  open: "Awaiting operator triage.",
  triaged: "An operator has reviewed the category; wait for the next handoff.",
  "awaiting-patient": "Your acknowledgement is required.",
  "handoff-ready": "The acknowledged handoff awaits operator closure.",
  closed:
    "This support handoff is closed. No authentication reset or clinical consent was granted.",
  cancelled: "This support request was cancelled."
};
const isActive = (r: Case) => r.state !== "closed" && r.state !== "cancelled";
function when(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(+d)
    ? "Time unavailable"
    : new Intl.DateTimeFormat("en-NG", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Africa/Lagos"
      }).format(d) + " WAT";
}
export function PatientSupport() {
  const [rows, setRows] = useState<Case[] | null>(null),
    [loading, setLoading] = useState(true),
    [kind, setKind] = useState<Kind>("account-help"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [confirmed, setConfirmed] = useState<Record<string, boolean>>({}),
    [cancel, setCancel] = useState<Case | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  async function refresh() {
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch("/api/patient-support", { cache: "no-store" });
      const x = await r.json();
      if (!r.ok || !Array.isArray(x.data)) throw Error();
      setRows(x.data);
      setConfirmed({});
      return true;
    } catch {
      setRows(null);
      setError("Support is not available for this account or workspace. Refresh to check again.");
      return false;
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  const duplicate = rows?.some((r) => isActive(r) && r.kind === kind) === true;
  async function submit(body: Record<string, unknown>) {
    if (busy || loading || rows === null) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch("/api/patient-support", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      });
      const refreshed = await refresh();
      if (!r.ok)
        setError(
          r.status === 409
            ? "Another case exists, the case changed, or required verification is missing. Check the current state."
            : "The support request was not accepted."
        );
      else if (refreshed) setNotice("Your support update is confirmed.");
      else
        setError(
          "The request succeeded, but the current case state could not be confirmed. Refresh before continuing."
        );
    } catch {
      setRows(null);
      setError("The change could not be confirmed. Refresh before trying again.");
    } finally {
      setBusy(false);
      dialog.current?.close();
      setCancel(null);
    }
  }
  function request(event: FormEvent) {
    event.preventDefault();
    if (!duplicate) void submit({ kind });
  }
  function askCancel(row: Case) {
    setCancel(row);
    dialog.current?.showModal();
  }
  function closeCancel() {
    if (!busy) {
      dialog.current?.close();
      setCancel(null);
    }
  }
  return (
    <div className={styles.sections}>
      <section className={styles.card} aria-labelledby="support-heading">
        <header className={styles.title}>
          <LifeBuoy size={26} aria-hidden />
          <div>
            <h2 id="support-heading">Request help</h2>
            <p>
              Choose the support topic that best fits your situation. Lost access requires a
              separate secure recovery process; these requests cannot unlock an account.
            </p>
          </div>
        </header>
        <form method="post" onSubmit={request} className={styles.form}>
          <label htmlFor="support-category">Category</label>
          <select
            id="support-category"
            name="category"
            value={kind}
            onChange={(e) => setKind(e.target.value as Kind)}
          >
            {Object.entries(labels).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <p className={styles.info}>{details[kind]}</p>
          {duplicate && (
            <p role="status">
              You already have an active request in this category. Follow it in your case timeline.
            </p>
          )}
          <button
            className={styles.primary}
            type="submit"
            disabled={busy || loading || rows === null || duplicate}
          >
            Create support request
          </button>
        </form>
      </section>
      <section className={styles.card} aria-labelledby="case-timeline-heading">
        <header className={styles.title}>
          <Clock3 size={26} aria-hidden />
          <div>
            <h2 id="case-timeline-heading">Support case timeline</h2>
            <p>Follow the actual status of your requests. Only your own cases are shown.</p>
          </div>
        </header>
        <button
          className={styles.secondary}
          onClick={() => void refresh()}
          disabled={busy || loading}
        >
          <RefreshCw size={18} aria-hidden />
          Refresh my cases
        </button>
        {loading && <p role="status">Checking your support cases…</p>}
        {error && (
          <p role="alert" className={styles.info}>
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className={styles.info}>
            {notice}
          </p>
        )}
        {!loading && rows?.length === 0 && (
          <div className={styles.empty}>
            <CheckCircle2 size={26} aria-hidden />
            <p>No support requests yet.</p>
          </div>
        )}
        {!loading &&
          rows?.map((row) => (
            <article key={row.id} className={styles.case}>
              <h3>{labels[row.kind]}</h3>
              <p className={styles.status}>
                {row.state.replaceAll("-", " ")} · revision {row.version}
              </p>
              <p>Updated {when(row.updatedAt)}</p>
              <p>{next[row.state]}</p>
              {row.state === "awaiting-patient" && (
                <div className={styles.info}>
                  <label className={styles.check}>
                    <input
                      type="checkbox"
                      checked={Boolean(confirmed[row.id])}
                      onChange={(e) =>
                        setConfirmed((old) => ({ ...old, [row.id]: e.target.checked }))
                      }
                    />{" "}
                    <span>
                      I acknowledge this support handoff only. I do not grant consent to clinical
                      data access or an authentication reset.
                    </span>
                  </label>
                  {row.kind === "lost-authenticator" && (
                    <p>
                      A verified identity review and elevated session are required. Recovery reset
                      is not available here.
                    </p>
                  )}
                  <button
                    className={styles.primary}
                    disabled={busy || !confirmed[row.id]}
                    onClick={() =>
                      void submit({ id: row.id, action: "acknowledge", version: row.version })
                    }
                  >
                    Acknowledge support handoff
                  </button>
                </div>
              )}
              {isActive(row) && (
                <button className={styles.secondary} disabled={busy} onClick={() => askCancel(row)}>
                  Cancel support case
                </button>
              )}
            </article>
          ))}
      </section>
      <dialog
        className={styles.dialog}
        ref={dialog}
        aria-labelledby="support-cancel-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
          else setCancel(null);
        }}
      >
        {cancel && (
          <>
            <h2 id="support-cancel-title">Confirm support cancellation</h2>
            <p>
              Cancel your {labels[cancel.kind].toLowerCase()} request? This does not change your
              account or clinical permissions.
            </p>
            <div className={styles.actions}>
              <button className={styles.secondary} disabled={busy} onClick={closeCancel}>
                Keep request
              </button>
              <button
                className={styles.primary}
                disabled={busy}
                onClick={() =>
                  void submit({ id: cancel.id, action: "cancel", version: cancel.version })
                }
              >
                {busy ? "Saving…" : "Confirm cancellation"}
              </button>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}
