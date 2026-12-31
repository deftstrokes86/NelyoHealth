"use client";
import { useEffect, useState, type FormEvent } from "react";
const endpointFor = (workspace: string) =>
  "/api/staff-password-recovery?workspace=" + encodeURIComponent(workspace);
export function ProfessionalRecoveryLink({
  workspace,
  label = "Recover password"
}: {
  workspace: string;
  label?: string;
}) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let alive = true;
    setEnabled(false);
    fetch(endpointFor(workspace), { cache: "no-store" })
      .then(async (r) => {
        if (alive && r.ok) setEnabled((await r.json()).data?.enabled === true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [workspace]);
  return enabled ? (
    <a
      className="nh-recovery-link"
      href={"/recover-access?workspace=" + encodeURIComponent(workspace)}
    >
      {label}
    </a>
  ) : null;
}
export function ProfessionalPasswordRecovery({
  workspace,
  returnPath,
  roleLabel
}: {
  workspace: string;
  returnPath: string;
  roleLabel: string;
}) {
  const [stage, setStage] = useState<"loading" | "unavailable" | "request" | "verify" | "done">(
    "loading"
  );
  const [email, setEmail] = useState(""),
    [secondary, setSecondary] = useState(""),
    [token, setToken] = useState(""),
    [proof, setProof] = useState(""),
    [backup, setBackup] = useState(false),
    [password, setPassword] = useState(""),
    [confirmation, setConfirmation] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const endpoint = endpointFor(workspace);
  async function availability() {
    setStage("loading");
    try {
      const r = await fetch(endpoint, { cache: "no-store" });
      setStage(r.ok && (await r.json()).data?.enabled === true ? "request" : "unavailable");
    } catch {
      setStage("unavailable");
    }
  }
  useEffect(() => {
    void availability();
  }, [workspace]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setNotice("");
    if (stage === "verify" && password !== confirmation) {
      setNotice("Passwords do not match. Check both entries.");
      return;
    }
    setBusy(true);
    const requested = stage === "request";
    try {
      const r = await fetch(endpoint + "&action=" + (requested ? "request" : "complete"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          requested
            ? { email: email.trim(), secondary: secondary.trim() }
            : { email: email.trim(), token: token.trim(), proof: proof.trim(), password }
        )
      });
      if (!r.ok) {
        if (r.status >= 500) throw Error();
        setNotice(
          "Recovery verification was not accepted. Check your details and use current proofs."
        );
        return;
      }
      const data = (await r.json()).data;
      if (requested && data?.accepted === true) {
        setStage("verify");
        setSecondary("");
        setNotice(
          "If your details match an existing verified contact, a recovery code has been sent."
        );
      } else if (!requested && data?.changed === true) {
        setStage("done");
        setToken("");
        setProof("");
        setEmail("");
        setNotice(
          "Password changed. Sign in using your new password and a fresh authenticator or another unused backup code."
        );
      } else throw Error();
    } catch {
      setNotice(
        requested
          ? "We could not confirm the request. If a code arrives, you can still continue with it."
          : "Password change was not confirmed. Try signing in with your new password before requesting another code."
      );
    } finally {
      setBusy(false);
      setPassword("");
      setConfirmation("");
      setProof("");
    }
  }
  return (
    <main className="nh-credential-recovery">
      <section className="nh-credential-recovery__panel" aria-labelledby="recovery-title">
        <a className="nh-recovery-link" href={returnPath}>
          ← Return to sign in
        </a>
        <header>
          <span className="nh-credential-recovery__kicker">{roleLabel} · Secure access</span>
          <h1 id="recovery-title">Recover your work account</h1>
          <p>
            Your previously verified secondary email and an authenticator or backup code protect
            this account. A new email address alone cannot reset it.
          </p>
        </header>
        {stage === "loading" && <p role="status">Checking recovery availability…</p>}
        {stage === "unavailable" && (
          <>
            <p role="status">
              Self-service recovery is not available for this workspace. Contact your authorized
              security administrator for independent verification.
            </p>
            <button
              className="nh-button nh-button--secondary"
              type="button"
              onClick={() => void availability()}
            >
              Check availability again
            </button>
          </>
        )}
        {(stage === "request" || stage === "verify") && (
          <>
            <ol className="nh-credential-recovery__steps" aria-label="Recovery progress">
              <li aria-current={stage === "request" ? "step" : undefined}>1. Verify contact</li>
              <li aria-current={stage === "verify" ? "step" : undefined}>2. Set new password</li>
            </ol>
            <form method="post" onSubmit={submit}>
              <fieldset disabled={busy}>
                <label className="nh-field">
                  Work sign-in email
                  <input
                    className="nh-field__input"
                    type="email"
                    autoComplete="username"
                    required
                    maxLength={254}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>
                {stage === "request" ? (
                  <label className="nh-field">
                    Verified secondary email
                    <input
                      className="nh-field__input"
                      type="email"
                      autoComplete="off"
                      required
                      maxLength={254}
                      value={secondary}
                      onChange={(e) => setSecondary(e.target.value)}
                    />
                  </label>
                ) : (
                  <>
                    <label className="nh-field">
                      Recovery email code
                      <input
                        className="nh-field__input"
                        value={token}
                        onChange={(e) => setToken(e.target.value)}
                        autoComplete="off"
                        minLength={43}
                        maxLength={43}
                        pattern={"[A-Za-z0-9_\\-]{43}"}
                        required
                      />
                    </label>
                    <label className="nh-field">
                      {backup ? "Backup code" : "Authenticator code"}
                      <input
                        className="nh-field__input"
                        value={proof}
                        onChange={(e) =>
                          setProof(
                            backup
                              ? e.target.value.toLowerCase().replace(/[^a-f0-9]/g, "")
                              : e.target.value.replace(/[^0-9]/g, "")
                          )
                        }
                        autoComplete={backup ? "off" : "one-time-code"}
                        inputMode={backup ? "text" : "numeric"}
                        minLength={backup ? 32 : 6}
                        maxLength={backup ? 32 : 6}
                        pattern={backup ? "[a-f0-9]{32}" : "[0-9]{6}"}
                        required
                      />
                    </label>
                    <button
                      type="button"
                      className="nh-button nh-button--secondary"
                      onClick={() => {
                        setBackup(!backup);
                        setProof("");
                      }}
                    >
                      {backup ? "Use authenticator instead" : "Use a backup code"}
                    </button>
                    {backup && (
                      <p>
                        Keep at least one additional unused backup code to sign in after the reset.
                      </p>
                    )}
                    <label className="nh-field">
                      New password
                      <input
                        className="nh-field__input"
                        type="password"
                        autoComplete="new-password"
                        minLength={12}
                        maxLength={128}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                    </label>
                    <label className="nh-field">
                      Confirm new password
                      <input
                        className="nh-field__input"
                        type="password"
                        autoComplete="new-password"
                        minLength={12}
                        maxLength={128}
                        required
                        value={confirmation}
                        onChange={(e) => setConfirmation(e.target.value)}
                      />
                    </label>
                    <p>At least 12 characters. A successful change signs out previous sessions.</p>
                  </>
                )}
                <button className="nh-button nh-button--primary" type="submit">
                  {busy
                    ? "Please wait…"
                    : stage === "request"
                      ? "Request recovery code"
                      : "Change password"}
                </button>
                {stage === "request" ? (
                  <button
                    type="button"
                    className="nh-button nh-button--secondary"
                    onClick={() => {
                      setStage("verify");
                      setSecondary("");
                      setNotice("");
                    }}
                  >
                    I already have a recovery code
                  </button>
                ) : (
                  <button
                    type="button"
                    className="nh-button nh-button--secondary"
                    onClick={() => {
                      setStage("request");
                      setToken("");
                      setProof("");
                      setPassword("");
                      setConfirmation("");
                      setNotice("");
                    }}
                  >
                    Request a code again
                  </button>
                )}
              </fieldset>
            </form>
            <p>
              No access to those proofs? Contact your authorized security administrator. Email-only
              reset is not supported.
            </p>
          </>
        )}
        {notice && (
          <p role="status" className={stage === "done" ? "nh-alert nh-alert--success" : undefined}>
            {notice}
          </p>
        )}
      </section>
    </main>
  );
}
