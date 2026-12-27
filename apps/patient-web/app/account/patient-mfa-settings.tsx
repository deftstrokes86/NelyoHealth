"use client";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export function PatientMfaSettings() {
  const router = useRouter();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    fetch("/api/auth/patient-mfa", { cache: "no-store" })
      .then(async (r) => {
        if (live && r.ok) setEnabled(Boolean((await r.json()).data?.enabled));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  if (enabled === null) return null;
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const action = enabled ? "disable" : secret ? "confirm" : "start";
      const r = await fetch("/api/auth/patient-mfa", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, password, ...(action === "start" ? {} : { code }) })
      });
      const data = (await r.json()).data;
      if (!r.ok || !data) {
        setError(
          "Verification was not accepted. Check your password and use a fresh authenticator code. Try again later if several attempts fail."
        );
        return;
      }
      setPassword("");
      setCode("");
      if (data.secret) setSecret(data.secret);
      if (data.signInRequired) {
        setSecret("");
        router.replace("/sign-in");
        router.refresh();
      }
    } catch {
      setError("Unable to update your security settings. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="rounded-xl border border-border bg-background p-5"
      aria-labelledby="mfa-heading"
    >
      <h2 id="mfa-heading" className="text-h5 font-semibold">
        Two-step verification
      </h2>
      <p className="mt-2 text-body-sm">
        {enabled
          ? "Authenticator active. Disabling requires your password and a fresh code."
          : "Protect your account with a six-digit code from your authenticator app."}
      </p>
      {secret && (
        <div className="my-3 rounded border p-3">
          <p>
            In your authenticator app, add a time-based account named NelyoHealth and enter this
            setup key. Keep it private.
          </p>
          <code className="block break-all my-2">{secret}</code>
          <p>
            Enter a fresh code to confirm. You will be signed out of all sessions, then sign in with
            a new code.
          </p>
        </div>
      )}
      <form onSubmit={submit} className="mt-4 flex flex-col gap-3">
        <label>
          Current password
          <input
            className="block w-full rounded border p-2"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            maxLength={128}
          />
        </label>
        {(enabled || secret) && (
          <label>
            Authenticator code
            <input
              className="block w-full rounded border p-2"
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
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="nh-button nh-button--secondary" disabled={busy}>
          {busy
            ? "Verifying…"
            : enabled
              ? "Disable authenticator"
              : secret
                ? "Confirm authenticator"
                : "Set up authenticator"}
        </button>
        {secret && (
          <button
            type="button"
            onClick={() => {
              setSecret("");
              setPassword("");
              setCode("");
            }}
          >
            Cancel setup
          </button>
        )}
      </form>
    </section>
  );
}
