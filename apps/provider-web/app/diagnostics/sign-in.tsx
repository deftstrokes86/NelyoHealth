"use client";
import { useState, type FormEvent } from "react";
export function LaboratorySignIn({
  view,
  onSignedIn
}: {
  view: "staff" | "management";
  onSignedIn: () => void;
}) {
  const [step, setStep] = useState<"credentials" | "authenticator" | "signed-in">("credentials"),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [code, setCode] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  async function post(action: string, fields: Record<string, unknown>) {
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/api/diagnostics", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ view, action, ...fields })
      });
      if (!response.ok) {
        setNotice("Authentication not accepted. Confirm the fictional account and try again.");
        return;
      }
      setPassword("");
      setCode("");
      if (action === "start") setStep("authenticator");
      else if (action === "complete") {
        setStep("signed-in");
        onSignedIn();
      } else {
        setStep("credentials");
        onSignedIn();
      }
    } catch {
      setNotice("Connection unavailable.");
    } finally {
      setBusy(false);
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    void (step === "credentials" ? post("start", { email, password }) : post("complete", { code }));
  }
  return (
    <section className="provider-card">
      <h2>Fictional laboratory sign-in</h2>
      <p>Use only an enrolled local fixture account. Real accounts are not supported.</p>
      {step === "signed-in" ? (
        <button disabled={busy} onClick={() => void post("sign-out", {})}>
          Sign out
        </button>
      ) : (
        <form onSubmit={submit}>
          {step === "credentials" ? (
            <>
              <label>
                Fixture email{" "}
                <input
                  required
                  type="email"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <label>
                Password{" "}
                <input
                  required
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            </>
          ) : (
            <label>
              Authenticator code{" "}
              <input
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
          )}
          <button disabled={busy}>{step === "credentials" ? "Continue" : "Verify"}</button>
        </form>
      )}
      <p role="status">{notice}</p>
    </section>
  );
}
