"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import styles from "../consents/consents.module.css";
import local from "./settings.module.css";
type Pending = { email: string; expiresAt: string };
export function ContactVerification({ onVerified }: { onVerified: () => Promise<boolean> }) {
  const [available, setAvailable] = useState<boolean | null>(null),
    [pending, setPending] = useState<Pending | null>(null),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [token, setToken] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(true);
  const load = useCallback(async () => {
    setBusy(true);
    try {
      const r = await fetch("/api/local-account-settings/contact", { cache: "no-store" });
      if (!r.ok) {
        setAvailable(false);
        setPending(null);
        return;
      }
      const { data } = await r.json();
      setPending(data.pending);
      setAvailable(true);
    } catch {
      setAvailable(false);
      setPending(null);
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    const readProof = () => {
      const hash = new URLSearchParams(window.location.hash.slice(1));
      const proof = hash.get("contactToken");
      if (proof) {
        setToken(proof);
        history.replaceState(null, "", location.pathname + location.search);
      }
    };
    readProof();
    window.addEventListener("hashchange", readProof);
    void load();
    return () => window.removeEventListener("hashchange", readProof);
  }, [load]);
  async function send(event: FormEvent, action: "start" | "verify") {
    event.preventDefault();
    if (busy || !available) return;
    setBusy(true);
    setMessage("");
    try {
      const body = action === "start" ? { action, email, password } : { action, token };
      const r = await fetch("/api/local-account-settings/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      });
      setPassword("");
      if (!r.ok) throw Error();
      const { status } = await r.json();
      if (status === "verified") {
        setToken("");
        setMessage("Secondary email verified.");
        await onVerified();
      } else if (status === "accepted")
        setMessage("Verification requested. Check the secondary email for its private link.");
      else
        setMessage(
          "Verification delivery could not be confirmed. Refresh the request before trying again."
        );
      await load();
    } catch {
      setPassword("");
      setMessage("Verification not accepted. Check your request or refresh before trying again.");
      await load();
    } finally {
      setBusy(false);
    }
  }
  if (available === null) return <p role="status">Checking contact verification availability…</p>;
  if (!available) return <p>Secondary contact verification is unavailable in this environment.</p>;
  return (
    <section className={styles.card} aria-labelledby="contact-verification-heading">
      <h3 id="contact-verification-heading">Verify a secondary email</h3>
      <p>
        For this local rehearsal only, use a fictional address ending in example.test or
        example.invalid. This does not replace your sign-in email or grant access.
      </p>
      {pending && (
        <p className={styles.state} role="status">
          Pending verification: {pending.email}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {pending ? (
        <form method="post" onSubmit={(e) => void send(e, "verify")}>
          <fieldset disabled={busy} className={local.fields}>
            <label>
              Private verification code
              <input
                value={token}
                onChange={(e) => setToken(e.target.value)}
                required
                minLength={43}
                maxLength={43}
                autoComplete="off"
              />
            </label>
            <button type="submit" className="nh-button nh-button--primary" disabled={busy}>
              Verify secondary email
            </button>
            <button
              type="button"
              className="nh-button nh-button--secondary"
              disabled={busy}
              onClick={() => void load()}
            >
              Refresh verification status
            </button>
          </fieldset>
        </form>
      ) : (
        <form method="post" onSubmit={(e) => void send(e, "start")}>
          <fieldset disabled={busy} className={local.fields}>
            <label>
              Secondary email address
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                maxLength={254}
              />
            </label>
            <label>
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
            <button type="submit" className="nh-button nh-button--primary" disabled={busy}>
              Send verification link
            </button>
          </fieldset>
        </form>
      )}
    </section>
  );
}
