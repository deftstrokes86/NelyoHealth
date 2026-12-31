"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

export function ClinicianSignInForm({
  mode,
  awaitingAuthenticator
}: {
  mode: "mfa" | "synthetic";
  awaitingAuthenticator: boolean;
}) {
  const [stage, setStage] = useState<"credentials" | "authenticator">(
    awaitingAuthenticator ? "authenticator" : "credentials"
  );
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(true);
  }, []);
  const [error, setError] = useState("");
  const clinicianCode = useRef<HTMLInputElement>(null);
  const emailField = useRef<HTMLInputElement>(null);
  const returnFocusToEmail = useRef(false);

  useEffect(() => {
    if (!ready) return;
    if (stage === "authenticator") clinicianCode.current?.focus();
    else if (returnFocusToEmail.current) emailField.current?.focus();
  }, [stage, ready]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !ready) return;
    const formNode = event.currentTarget;
    const form = new FormData(formNode);
    setBusy(true);
    setError("");
    try {
      if (stage === "authenticator") {
        const response = await fetch("/api/auth/clinician-mfa/complete", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: form.get("code") })
        });
        if (response.ok) {
          formNode.reset();
          window.location.assign("/schedule");
          return;
        }
        formNode.reset();
        if (response.status === 410 || response.status === 403) {
          setError("This sign-in attempt ended. Start over to get a fresh attempt.");
        } else if (response.status === 429) {
          setError("Too many attempts. Wait a moment before trying again.");
        } else if (response.status >= 500) {
          setError("We couldn’t verify your code. Try again in a moment or start over.");
        } else {
          setError("That code wasn’t accepted. Try the current code or start over.");
        }
        clinicianCode.current?.focus();
        return;
      }

      const response = await fetch("/api/auth/sign-in", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: form.get("email"),
          password: form.get("password"),
          ...(mode === "synthetic"
            ? { clinicianDeviceProof: form.get("clinicianDeviceProof") }
            : {})
        })
      });
      if (mode === "mfa" && response.status === 202) {
        formNode.reset();
        setStage("authenticator");
        return;
      }
      if (mode === "synthetic" && response.ok) {
        formNode.reset();
        window.location.assign("/schedule");
        return;
      }
      setError(
        response.status === 429
          ? "Too many sign-in attempts. Try again in a moment."
          : response.status >= 500
            ? "Sign-in is temporarily unavailable. Try again in a moment."
            : "We couldn’t sign you in. Check your credentials and clinician access."
      );
    } catch {
      setError("Sign-in is temporarily unavailable. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  async function restart() {
    if (busy || !ready) return;
    setBusy(true);
    setError("");
    try {
      const result = await fetch("/api/auth/clinician-mfa/cancel", { method: "POST" });
      if (!result.ok) throw new Error("cancel-unavailable");
      returnFocusToEmail.current = true;
      setStage("credentials");
    } catch {
      setError("We couldn’t restart sign-in. Try Start over again.");
    } finally {
      setBusy(false);
    }
  }

  const errorNode = error ? (
    <p className="provider-error" role="alert">
      {error}
    </p>
  ) : null;
  if (stage === "authenticator") {
    return (
      <form
        key="authenticator"
        className="provider-form"
        method="post"
        action="/api/auth/clinician-mfa/complete"
        onSubmit={submit}
        aria-busy={busy}
      >
        <div>
          <h2>Verify it’s you</h2>
          <p>Enter the six-digit code shown in your enrolled authenticator app.</p>
        </div>
        <label className="nh-field">
          <span className="nh-field__label">Authenticator code</span>
          <input
            ref={clinicianCode}
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            className="nh-field__input"
            pattern="[0-9]{6}"
            minLength={6}
            maxLength={6}
            disabled={!ready}
            required
          />
        </label>
        {errorNode}
        <button type="submit" className="nh-button nh-button--primary" disabled={busy || !ready}>
          {busy ? "Please wait…" : "Verify and sign in"}
        </button>
        <button
          type="button"
          className="nh-button nh-button--secondary"
          onClick={() => void restart()}
          disabled={busy || !ready}
        >
          Start over
        </button>
      </form>
    );
  }

  return (
    <form
      key="credentials"
      className="provider-form"
      method="post"
      action="/api/auth/sign-in"
      onSubmit={submit}
      aria-busy={busy}
    >
      <label className="nh-field">
        <span className="nh-field__label">Email address</span>
        <input
          ref={emailField}
          name="email"
          type="email"
          autoComplete="username"
          className="nh-field__input"
          maxLength={254}
          disabled={!ready}
          required
        />
      </label>
      <label className="nh-field">
        <span className="nh-field__label">Password</span>
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          className="nh-field__input"
          maxLength={128}
          disabled={!ready}
          required
        />
      </label>
      {mode === "synthetic" && (
        <label className="nh-field">
          <span className="nh-field__label">Synthetic trusted device proof</span>
          <input
            name="clinicianDeviceProof"
            type="password"
            autoComplete="off"
            className="nh-field__input"
            minLength={36}
            maxLength={36}
            disabled={!ready}
            required
          />
        </label>
      )}
      {errorNode}
      <button type="submit" className="nh-button nh-button--primary" disabled={busy || !ready}>
        {busy ? "Please wait…" : "Sign in"}
      </button>
    </form>
  );
}
