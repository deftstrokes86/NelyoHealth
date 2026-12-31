"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
type Pending = { email: string; expiresAt: string };
type Contact = { kind: "email" | "phone"; value: string; verified: boolean };
type Data = { pending: Pending | null; contacts: Contact[] };
function valid(value: unknown): value is Data {
  if (!value || typeof value !== "object") return false;
  const data = value as Data;
  return (
    Array.isArray(data.contacts) &&
    data.contacts.every(
      (c) =>
        ["email", "phone"].includes(c.kind) &&
        typeof c.value === "string" &&
        typeof c.verified === "boolean"
    ) &&
    (data.pending === null ||
      (!!data.pending &&
        typeof data.pending.email === "string" &&
        Number.isFinite(Date.parse(data.pending.expiresAt))))
  );
}
export function ProfessionalContactVerification({ endpoint }: { endpoint: string }) {
  const [data, setData] = useState<Data | null>(null),
    [status, setStatus] = useState<"loading" | "hidden" | "ready" | "unavailable">("loading");
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [code, setCode] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    try {
      const r = await fetch(endpoint, { cache: "no-store" });
      if ([401, 403, 404].includes(r.status)) {
        setData(null);
        setStatus("hidden");
        return false;
      }
      const value = r.ok ? (await r.json()).data : null;
      if (!valid(value)) throw Error();
      setData(value);
      setStatus("ready");
      return true;
    } catch {
      setData(null);
      setStatus("unavailable");
      return false;
    }
  }, [endpoint]);
  useEffect(() => {
    void load();
  }, [load]);
  async function action(e: FormEvent, kind: "start" | "verify") {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          kind === "start"
            ? { action: kind, email, password }
            : { action: kind, token: code.trim() }
        )
      });
      const raw = await r.json().catch(() => null),
        value = raw?.data ?? raw;
      setPassword("");
      setCode("");
      if (!r.ok) {
        if (r.status === 401 || r.status === 404) {
          setData(null);
          setStatus("hidden");
          return;
        }
        setNotice(
          kind === "start"
            ? "Contact request not accepted. Check your current password and email, or wait before requesting another code."
            : "Verification code not accepted. Check the code or request another."
        );
        await load();
        return;
      }
      if (kind === "start" && value?.status === "accepted") {
        setEmail("");
        if (await load())
          setNotice(
            "Verification code requested. Check the secondary email. Local rehearsal only."
          );
      } else if (kind === "verify" && value?.status === "verified") {
        if (await load())
          setNotice("Secondary email verified. Your sign-in address has not changed.");
      } else {
        setData(null);
        setStatus("unavailable");
        setNotice("Request not confirmed. Refresh contact status before trying again.");
      }
    } catch {
      setPassword("");
      setCode("");
      setData(null);
      setStatus("unavailable");
      setNotice("Request not confirmed. Refresh contact status before trying again.");
    } finally {
      setBusy(false);
    }
  }
  if (status === "hidden" || status === "loading") return null;
  return (
    <details className="nh-staff-contact">
      <summary>Contact methods</summary>
      <p>
        Review your contact details or verify a separate email. This does not change your sign-in
        identity, password, professional credentials or clinical permissions.
      </p>
      {status === "unavailable" || !data ? (
        <>
          <p role="alert">{notice || "Contact verification is unavailable."}</p>
          <button
            className="nh-button nh-button--secondary"
            type="button"
            onClick={() => {
              setNotice("");
              void load();
            }}
          >
            Refresh contact status
          </button>
        </>
      ) : (
        <>
          {data.contacts.length === 0 ? (
            <p>No additional registered contacts.</p>
          ) : (
            <ul>
              {data.contacts.map((c) => (
                <li key={c.kind + ":" + c.value}>
                  <strong>{c.value}</strong>
                  <span>
                    {c.kind === "email" ? "Email" : "Phone"} ·{" "}
                    {c.verified ? "Verified" : "Not verified"}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {data.pending && (
            <form method="post" onSubmit={(e) => void action(e, "verify")}>
              <fieldset disabled={busy}>
                <p>
                  Awaiting verification for <strong>{data.pending.email}</strong>. Code expires{" "}
                  {new Date(data.pending.expiresAt).toLocaleString()}.
                </p>
                <label>
                  Contact verification code
                  <input
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    autoComplete="one-time-code"
                    maxLength={43}
                    minLength={43}
                    pattern={"[A-Za-z0-9_\\-]{43}"}
                  />
                </label>
                <button className="nh-button nh-button--primary">Verify secondary email</button>
              </fieldset>
            </form>
          )}
          <form method="post" onSubmit={(e) => void action(e, "start")}>
            <fieldset disabled={busy}>
              <label>
                Secondary email address
                <input
                  type="email"
                  required
                  maxLength={254}
                  value={email}
                  autoComplete="email"
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <label>
                Current account password
                <input
                  type="password"
                  required
                  maxLength={128}
                  value={password}
                  autoComplete="current-password"
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <button className="nh-button nh-button--secondary">Request verification code</button>
            </fieldset>
          </form>
          {notice && <p role="status">{notice}</p>}
        </>
      )}
    </details>
  );
}
