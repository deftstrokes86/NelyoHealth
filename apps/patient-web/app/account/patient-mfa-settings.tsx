"use client";
import { useEffect, useState, type FormEvent } from "react";
import { ShieldCheck, Shield, KeyRound, RefreshCw, ArrowRight, LockKeyhole } from "lucide-react";
import styles from "./patient-mfa-settings.module.css";

export function PatientMfaSettings() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [recoveryAvailable, setRecoveryAvailable] = useState(false),
    [recoveryRemaining, setRecoveryRemaining] = useState(0),
    [canReplace, setCanReplace] = useState(false);
  const [flow, setFlow] = useState<"manage" | "codes" | "replace">("manage"),
    [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [secret, setSecret] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setEnabled(null);
    setError("");
    fetch("/api/auth/patient-mfa", { cache: "no-store", signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error("Unavailable");
        const payload = await r.json();
        if (typeof payload.data?.enabled !== "boolean") throw Error("Unavailable");
        setEnabled(payload.data.enabled);
        setRecoveryAvailable(payload.data.recoveryAvailable === true);
        setRecoveryRemaining(
          typeof payload.data.remainingRecoveryCodes === "number"
            ? payload.data.remainingRecoveryCodes
            : 0
        );
        setCanReplace(payload.data.canReplaceLostAuthenticator === true);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("We couldn’t load your security status. Try again.");
      });
    return () => controller.abort();
  }, [attempt]);
  function clearFields() {
    setPassword("");
    setCode("");
  }
  async function cancel() {
    if (busy) return;
    if (!secret) {
      setExpanded(false);
      setFlow("manage");
      clearFields();
      setError("");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch("/api/auth/patient-mfa", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "cancel" })
      });
      const data = (await r.json()).data;
      if (!r.ok || data?.cancelled !== true) throw Error("Cancellation unconfirmed");
      setSecret("");
      setExpanded(false);
      clearFields();
      setNotice(
        flow === "replace"
          ? "Replacement cancelled. The existing authenticator remains active."
          : "Authenticator setup cancelled. No authenticator was enabled."
      );
      setFlow("manage");
    } catch {
      setError(
        "We couldn’t confirm cancellation. Try again; don’t use this key until you’ve confirmed your security settings."
      );
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || enabled === null) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const action =
        flow === "codes"
          ? "recovery-codes"
          : flow === "replace"
            ? secret
              ? "confirm"
              : "recover-start"
            : enabled
              ? "disable"
              : secret
                ? "confirm"
                : "start";
      const r = await fetch("/api/auth/patient-mfa", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action,
          password,
          ...(["start", "recover-start"].includes(action) ? {} : { code })
        })
      });
      const data = (await r.json()).data;
      if (!r.ok || !data) {
        setError(
          "Verification was not accepted. Check your password and use a fresh authenticator code. If several attempts fail, try again later."
        );
        return;
      }
      clearFields();
      if (["start", "recover-start"].includes(action) && typeof data.secret === "string") {
        setSecret(data.secret);
        return;
      }
      if (
        action === "recovery-codes" &&
        Array.isArray(data.recoveryCodes) &&
        data.recoveryCodes.length === 8 &&
        data.recoveryCodes.every((v: unknown) => typeof v === "string" && /^[a-f0-9]{32}$/.test(v))
      ) {
        setRecoveryCodes(data.recoveryCodes);
        setRecoveryRemaining(8);
        setExpanded(false);
        setFlow("manage");
        return;
      }
      if (data.signInRequired === true) {
        setSecret("");
        window.location.assign("/sign-in");
        return;
      }
      setError("We couldn’t confirm the update. Please check your security status.");
    } catch {
      setError("Unable to update your security settings. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  const StatusIcon = enabled ? ShieldCheck : Shield;
  return (
    <section className={styles.section} aria-labelledby="mfa-heading">
      <div className={styles.heading}>
        <span className={styles.icon}>
          <StatusIcon aria-hidden size={24} />
        </span>
        <div>
          <span className={styles.eyebrow}>ACCOUNT SECURITY</span>
          <h2 id="mfa-heading">Two-step verification</h2>
        </div>
        {enabled !== null && (
          <span className={styles.badge}>{enabled ? "Enabled" : "Not enabled"}</span>
        )}
      </div>
      <p className={styles.description}>
        Add a second check to protect your account. Use an authenticator app to generate a fresh
        six-digit code.
      </p>
      {enabled === null && !error && <p role="status">Checking security status…</p>}
      {error && (
        <p className={styles.feedback} role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className={styles.feedback} role="status">
          {notice}
        </p>
      )}
      {enabled === null && error && (
        <button className={styles.secondary} type="button" onClick={() => setAttempt((n) => n + 1)}>
          <RefreshCw size={18} aria-hidden /> Retry status
        </button>
      )}
      {enabled !== null && !expanded && recoveryCodes.length === 0 && (
        <button
          className={enabled ? styles.secondary : styles.primary}
          type="button"
          onClick={() => {
            setFlow("manage");
            setExpanded(true);
            setNotice("");
            setError("");
          }}
        >
          {enabled ? "Manage authenticator" : "Set up authenticator"}{" "}
          <ArrowRight size={18} aria-hidden />
        </button>
      )}
      {enabled && recoveryAvailable && !expanded && recoveryCodes.length === 0 && (
        <div className={styles.actions}>
          <p>
            {recoveryRemaining} unused recovery codes. Each can be used once with your password.
            Keep them offline.
          </p>
          {canReplace ? (
            <button
              type="button"
              className={styles.primary}
              onClick={() => {
                setFlow("replace");
                setExpanded(true);
              }}
            >
              Replace lost authenticator
            </button>
          ) : (
            <button
              type="button"
              className={styles.secondary}
              onClick={() => {
                setFlow("codes");
                setExpanded(true);
              }}
            >
              Generate recovery codes
            </button>
          )}
        </div>
      )}
      {recoveryCodes.length > 0 && (
        <div className={styles.recoveryCodes}>
          <strong>Save these recovery codes now</strong>
          <p>Shown once. Generating another set invalidates the old set.</p>
          <ol aria-label="Private recovery codes">
            {recoveryCodes.map((v, i) => (
              <li key={i}>
                <code>{v}</code>
              </li>
            ))}
          </ol>
          <button type="button" className={styles.secondary} onClick={() => setRecoveryCodes([])}>
            I have saved my codes
          </button>
        </div>
      )}
      {expanded && enabled !== null && (
        <form method="post" className={styles.form} onSubmit={submit}>
          <div className={styles.steps} aria-label="Verification steps">
            <span>
              {flow === "codes"
                ? "Generate recovery codes"
                : flow === "replace"
                  ? secret
                    ? "Step 2 of 2 · Confirm replacement"
                    : "Step 1 of 2 · Verify password"
                  : enabled
                    ? "Disable method"
                    : secret
                      ? "Step 2 of 2 · Confirm key"
                      : "Step 1 of 2 · Verify identity"}
            </span>
            <LockKeyhole size={18} aria-hidden />
          </div>
          {secret && (
            <div className={styles.setup}>
              <KeyRound size={24} aria-hidden />
              <div>
                <strong>Add your NelyoHealth account to your authenticator</strong>
                <p>
                  Enter this time-based setup key manually in your authenticator app. Keep it
                  private. The key expires after 10 minutes.
                </p>
                <code aria-label="Private authenticator setup key">{secret}</code>
                <p>Confirm with a fresh six-digit code. All current sessions will be signed out.</p>
              </div>
            </div>
          )}
          {flow === "codes" && (
            <p>
              Enter your current password and a fresh authenticator code. Any existing recovery
              codes will be replaced.
            </p>
          )}
          {flow === "replace" && !secret && (
            <p>
              Replace the lost authenticator using this recovery session and your password. Your
              existing factor remains active until the new one is confirmed.
            </p>
          )}
          {enabled && flow === "manage" && (
            <p>
              Disabling requires your password and a fresh authenticator code. You’ll sign in again
              afterwards.
            </p>
          )}
          <label className={styles.field}>
            Current password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              maxLength={128}
            />
          </label>
          {((enabled && flow !== "replace") || secret) && (
            <label className={styles.field}>
              Authenticator code
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))}
                maxLength={6}
                required
              />
            </label>
          )}
          <div className={styles.actions}>
            <button type="submit" className={styles.primary} disabled={busy}>
              {busy
                ? "Verifying…"
                : flow === "codes"
                  ? "Generate private codes"
                  : flow === "replace"
                    ? secret
                      ? "Confirm replacement"
                      : "Start replacement"
                    : enabled
                      ? "Disable authenticator"
                      : secret
                        ? "Confirm authenticator"
                        : "Continue setup"}
            </button>
            <button type="button" className={styles.secondary} disabled={busy} onClick={cancel}>
              {secret ? "Cancel setup" : "Back"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
