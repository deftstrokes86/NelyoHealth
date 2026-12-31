"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
type Status = { canIssue: boolean; canReplace: boolean; pending: boolean };
export function ProfessionalAuthenticatorRecovery({ endpoint }: { endpoint: string }) {
  const [status, setStatus] = useState<Status | null>(null),
    [unavailable, setUnavailable] = useState(false),
    [busy, setBusy] = useState(false);
  const [password, setPassword] = useState(""),
    [code, setCode] = useState(""),
    [notice, setNotice] = useState(""),
    [codes, setCodes] = useState<string[]>([]),
    [secret, setSecret] = useState("");
  const load = useCallback(async () => {
    try {
      const r = await fetch(endpoint, { cache: "no-store" });
      if ([401, 403, 404].includes(r.status)) {
        setStatus(null);
        setUnavailable(false);
        setCodes([]);
        setSecret("");
        return;
      }
      if (!r.ok) throw Error();
      const data = (await r.json()).data;
      if (
        typeof data?.canIssue !== "boolean" ||
        typeof data?.canReplace !== "boolean" ||
        typeof data?.pending !== "boolean"
      )
        throw Error();
      setStatus(data);
      setUnavailable(false);
    } catch {
      setStatus(null);
      setUnavailable(true);
      setCodes([]);
      setSecret("");
    }
  }, [endpoint]);
  useEffect(() => {
    void load();
  }, [load]);
  async function act(action: "issue" | "start" | "cancel" | "confirm") {
    if (busy || !password) return;
    setBusy(true);
    setNotice("");
    setCodes([]);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action,
          password,
          ...(action === "issue" || action === "confirm" ? { code } : {})
        })
      });
      setPassword("");
      setCode("");
      if (!response.ok) {
        setNotice("Recovery proof was not accepted. Check your details or try again later.");
        await load();
        return;
      }
      const data = (await response.json()).data;
      if (
        action === "issue" &&
        Array.isArray(data?.recoveryCodes) &&
        data.recoveryCodes.length === 8 &&
        data.recoveryCodes.every((v: unknown) => typeof v === "string" && /^[a-f0-9]{32}$/.test(v))
      ) {
        setCodes(data.recoveryCodes);
        setNotice("New backup codes created. Previous codes are no longer valid.");
      } else if (
        action === "start" &&
        typeof data?.secret === "string" &&
        /^[A-Z2-7]{32}$/.test(data.secret)
      ) {
        setSecret(data.secret);
        setNotice("Enter the setup key in your authenticator, then verify its code.");
      } else if (action === "cancel" && data?.cancelled === true) {
        setSecret("");
        setNotice("Replacement cancelled. Your previous authenticator remains active.");
      } else if (action === "confirm" && data?.signInRequired === true) {
        setSecret("");
        window.location.reload();
        return;
      } else throw Error();
      await load();
    } catch {
      setPassword("");
      setCode("");
      setSecret("");
      setCodes([]);
      setNotice("Recovery action was not confirmed. Refresh your access before trying again.");
      await load();
    } finally {
      setBusy(false);
    }
  }
  if (!status && !unavailable) return null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act(status?.canReplace ? (secret ? "confirm" : "start") : "issue");
  };
  return (
    <details
      className="nh-staff-contact"
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          setCodes([]);
          setPassword("");
          setCode("");
          setSecret("");
        }
      }}
    >
      <summary>Authenticator recovery</summary>
      <section aria-label="Authenticator recovery">
        <p>
          Protect access to your workspace. Backup codes are single-use and should be kept somewhere
          private.
        </p>
        {unavailable ? (
          <>
            <p role="status">{notice || "Recovery status is unavailable."}</p>
            <button
              className="nh-button nh-button--secondary"
              type="button"
              onClick={() => void load()}
            >
              Refresh recovery status
            </button>
          </>
        ) : (
          status && (
            <>
              {status.canReplace ? (
                <p>
                  Your recovered sign-in can replace the previous authenticator for a short time.
                  Your previous factor remains active until confirmation.
                </p>
              ) : (
                <p>Creating a new set invalidates previously issued codes.</p>
              )}
              {status.canReplace || status.canIssue ? (
                <form method="post" onSubmit={submit}>
                  <fieldset disabled={busy}>
                    <label>
                      Current password
                      <input
                        type="password"
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        maxLength={128}
                        required
                      />
                    </label>
                    {status.canReplace ? (
                      secret ? (
                        <>
                          <p>New authenticator setup key</p>
                          <code
                            aria-label="New authenticator setup key"
                            className="nh-recovery-key"
                          >
                            {secret}
                          </code>
                          <label>
                            New authenticator code
                            <input
                              value={code}
                              onChange={(e) => setCode(e.target.value)}
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              pattern="[0-9]{6}"
                              maxLength={6}
                              required
                            />
                          </label>
                        </>
                      ) : status.pending ? (
                        <p>
                          A previous setup is pending. Start again to generate a new setup key or
                          cancel it.
                        </p>
                      ) : null
                    ) : (
                      <label>
                        Fresh authenticator code
                        <input
                          value={code}
                          onChange={(e) => setCode(e.target.value)}
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          pattern="[0-9]{6}"
                          maxLength={6}
                          required
                        />
                      </label>
                    )}
                    <div className="nh-staff-preferences__actions">
                      <button className="nh-button nh-button--primary" type="submit">
                        {status.canReplace
                          ? secret
                            ? "Confirm replacement"
                            : "Set up replacement authenticator"
                          : "Create backup codes"}
                      </button>
                      {status.canReplace && (secret || status.pending) && (
                        <button
                          className="nh-button nh-button--secondary"
                          type="button"
                          onClick={() => void act("cancel")}
                          disabled={!password}
                        >
                          Cancel replacement
                        </button>
                      )}
                    </div>
                  </fieldset>
                </form>
              ) : (
                <p>Recovery actions are temporarily unavailable. Wait before trying again.</p>
              )}
              {codes.length > 0 && (
                <div>
                  <p>Save these now. They cannot be displayed again after you hide them.</p>
                  <ul aria-label="One-time backup codes">
                    {codes.map((c) => (
                      <li key={c}>
                        <code className="nh-recovery-key">{c}</code>
                      </li>
                    ))}
                  </ul>
                  <button
                    className="nh-button nh-button--secondary"
                    type="button"
                    onClick={() => setCodes([])}
                  >
                    Hide backup codes
                  </button>
                </div>
              )}
              <p role="status">{notice}</p>
            </>
          )
        )}
      </section>
    </details>
  );
}
