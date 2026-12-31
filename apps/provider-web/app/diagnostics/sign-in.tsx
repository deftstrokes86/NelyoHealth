"use client";
import {
  ProfessionalRecoveryLink,
  ProfessionalAuthenticatorInput
} from "@nelyohealth/ui-foundation";
import { useEffect, useState, type FormEvent } from "react";
import { SecureProfessionalForm } from "../../src/components/secure-professional-form";
export function LaboratorySignIn({
  view,
  onSignedIn,
  accessState
}: {
  view: "staff" | "management";
  onSignedIn: () => void;
  accessState: "unknown" | "authorized" | "denied" | "unavailable";
}) {
  const [step, setStep] = useState<"credentials" | "authenticator" | "signed-in">("credentials"),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [code, setCode] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  useEffect(() => {
    if (accessState === "authorized") setStep("signed-in");
    else if (accessState === "denied" && step === "signed-in") {
      setStep("credentials");
      setNotice("Your session ended or your access changed. Sign in again.");
    }
  }, [accessState]);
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
        if (action !== "cancel-challenge") onSignedIn();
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
      {accessState === "unknown" ? (
        <p role="status">Checking your assigned access…</p>
      ) : accessState === "unavailable" ? (
        <button type="button" onClick={onSignedIn}>
          Retry workspace access
        </button>
      ) : step === "signed-in" ? (
        <button disabled={busy} onClick={() => void post("sign-out", {})}>
          Sign out
        </button>
      ) : (
        <SecureProfessionalForm onSubmit={submit} busy={busy}>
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
            <ProfessionalAuthenticatorInput
              availabilityEndpoint={
                "/api/staff-settings?view=recovery-mode&workspace=" +
                (view === "staff" ? "labStaff" : "labManagement")
              }
              value={code}
              onChange={setCode}
            />
          )}
          {step === "credentials" && (
            <ProfessionalRecoveryLink workspace={view === "staff" ? "labStaff" : "labManagement"} />
          )}
          <button disabled={busy}>{step === "credentials" ? "Continue" : "Verify"}</button>
          {step === "authenticator" && (
            <button type="button" disabled={busy} onClick={() => void post("cancel-challenge", {})}>
              Start sign-in again
            </button>
          )}
        </SecureProfessionalForm>
      )}
      <p role="status">{notice}</p>
    </section>
  );
}
