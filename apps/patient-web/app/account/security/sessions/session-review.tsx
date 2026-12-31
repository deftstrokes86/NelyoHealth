"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Laptop, ShieldCheck, ShieldOff, LogOut, RefreshCw } from "lucide-react";
import styles from "./session-review.module.css";
type Session = {
  ref: string;
  current: boolean;
  authLevel: string;
  expiresAt: string;
  deviceLabel: string | null;
  deviceTrusted: boolean;
};
type Device = {
  ref: string;
  label: string;
  trusted: boolean;
  current: boolean;
  lastSeenAt: string;
};
type Review = { canRemove: boolean; sessions: Session[]; devices: Device[] };
type Choice = { kind: "session" | "device"; ref: string; label: string };
const date = (value: string) =>
  new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export function SessionReview() {
  const [data, setData] = useState<Review | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [attempt, setAttempt] = useState(0),
    [busy, setBusy] = useState(false),
    [choice, setChoice] = useState<Choice | null>(null);
  const dialogue = useRef<HTMLDialogElement>(null),
    trigger = useRef<HTMLButtonElement | null>(null),
    refresh = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const c = new AbortController();
    setError("");
    fetch("/api/session-review", { cache: "no-store", signal: c.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        setData(await r.json());
      })
      .catch(() => {
        if (!c.signal.aborted) {
          setData(null);
          setError("We couldn’t load your security activity. Please try again.");
        }
      });
    return () => c.abort();
  }, [attempt]);
  useEffect(() => {
    if (choice && !dialogue.current?.open) dialogue.current?.showModal();
  }, [choice]);
  function close() {
    dialogue.current?.close();
    setChoice(null);
    trigger.current?.focus();
  }
  async function remove() {
    if (!choice || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch("/api/session-review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: choice.kind,
          ref: choice.ref,
          idempotencyKey: crypto.randomUUID()
        })
      });
      const body = await r.json();
      if (!r.ok || body.status !== "removed") throw Error();
      setNotice(
        choice.kind === "device"
          ? "Device trust removed and linked sessions signed out."
          : "The other session has been signed out."
      );
      close();
      requestAnimationFrame(() => refresh.current?.focus());
      setAttempt((x) => x + 1);
    } catch {
      setError(
        "We couldn’t confirm the change. Close this dialog and refresh before trying again."
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={styles.page}>
      <Link href="/account" className={styles.back}>
        ← Your account
      </Link>
      <header className={styles.intro}>
        <span>ACCOUNT SECURITY</span>
        <h1>Sessions &amp; devices</h1>
        <p>
          See where your account is signed in. Remove a session or trust from a device you no longer
          use.
        </p>
      </header>
      {data && !data.canRemove && (
        <aside className={styles.banner}>
          <ShieldCheck size={24} aria-hidden />
          <div>
            <strong>Additional verification required</strong>
            <p>
              You can review activity now. To make changes, sign in with an authenticator.{" "}
              <Link href="/account">Account security</Link>
            </p>
          </div>
        </aside>
      )}
      {error && !choice && (
        <p role="alert" className={styles.message}>
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className={styles.message}>
          {notice}
        </p>
      )}
      {!data && !error && <p role="status">Loading your security activity…</p>}
      <button
        className={styles.secondary}
        ref={refresh}
        type="button"
        disabled={busy}
        onClick={() => setAttempt((x) => x + 1)}
      >
        <RefreshCw aria-hidden size={20} /> Refresh activity
      </button>
      {data && (
        <>
          <section className={styles.group} aria-labelledby="sessions">
            <h2 id="sessions">Active sessions</h2>
            <p>Only sessions that are active and not expired are shown.</p>
            {!data.sessions.length && <p>No active sessions were found.</p>}
            {data.sessions.map((s) => (
              <article className={styles.row} key={s.ref}>
                <span className={styles.icon}>
                  <Laptop aria-hidden size={26} />
                </span>
                <div className={styles.details}>
                  <h3>
                    {s.current ? "This session" : (s.deviceLabel ?? "Other signed-in session")}
                  </h3>
                  <p>
                    {s.authLevel === "elevated" ? "Verified sign-in" : "Password sign-in"} · Expires{" "}
                    {date(s.expiresAt)}
                  </p>
                  <p>
                    {s.deviceLabel
                      ? s.deviceTrusted
                        ? "Trusted device"
                        : "Device not trusted"
                      : "No registered device associated"}
                  </p>
                </div>
                {s.current ? (
                  <span className={styles.badge}>Current session</span>
                ) : data.canRemove ? (
                  <button
                    type="button"
                    className={styles.secondary}
                    onClick={(e) => {
                      trigger.current = e.currentTarget;
                      setChoice({
                        kind: "session",
                        ref: s.ref,
                        label: s.deviceLabel ?? "this other session"
                      });
                      setError("");
                    }}
                  >
                    <LogOut size={18} aria-hidden /> Sign out session
                  </button>
                ) : (
                  <span className={styles.badge}>Verification required</span>
                )}
              </article>
            ))}
          </section>
          <section className={styles.group} aria-labelledby="devices">
            <h2 id="devices">Registered devices</h2>
            <p>Trust status comes from your account’s registered devices.</p>
            {!data.devices.length && <p>No registered devices yet.</p>}
            {data.devices.map((d) => (
              <article className={styles.row} key={d.ref}>
                <span className={styles.icon}>
                  {d.trusted ? (
                    <ShieldCheck size={26} aria-hidden />
                  ) : (
                    <ShieldOff size={26} aria-hidden />
                  )}
                </span>
                <div className={styles.details}>
                  <h3>{d.label}</h3>
                  <p>
                    {d.trusted ? "Trusted" : "Not trusted"} · Last recorded activity{" "}
                    {date(d.lastSeenAt)}
                  </p>
                </div>
                {d.current ? (
                  <span className={styles.badge}>Current device</span>
                ) : d.trusted && data.canRemove ? (
                  <button
                    type="button"
                    className={styles.secondary}
                    onClick={(e) => {
                      trigger.current = e.currentTarget;
                      setChoice({ kind: "device", ref: d.ref, label: d.label });
                      setError("");
                    }}
                  >
                    Remove device trust
                  </button>
                ) : (
                  <span className={styles.badge}>
                    {d.trusted ? "Verification required" : "Not trusted"}
                  </span>
                )}
              </article>
            ))}
          </section>
        </>
      )}
      <dialog
        ref={dialogue}
        className={styles.dialog}
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) close();
        }}
        aria-labelledby="review-confirm"
      >
        {choice && (
          <>
            <h2 id="review-confirm">
              {choice.kind === "device" ? "Remove device trust?" : "Sign out this session?"}
            </h2>
            <p>
              {choice.kind === "device"
                ? choice.label +
                  " will no longer be trusted. Its linked sessions will be signed out."
                : "This will sign out " + choice.label + ". Your current session stays active."}
            </p>
            {error && <p role="alert">{error}</p>}
            <div className={styles.actions}>
              <button className={styles.primary} type="button" disabled={busy} onClick={remove}>
                {busy
                  ? "Confirming…"
                  : choice.kind === "device"
                    ? "Remove trust"
                    : "Confirm sign out"}
              </button>
              <button className={styles.secondary} type="button" disabled={busy} onClick={close}>
                Cancel
              </button>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
}
