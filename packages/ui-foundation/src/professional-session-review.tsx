"use client";
import { useCallback, useEffect, useRef, useState } from "react";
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
const safeRef = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
function valid(value: unknown): value is Review {
  if (!value || typeof value !== "object") return false;
  const r = value as Review;
  return (
    typeof r.canRemove === "boolean" &&
    Array.isArray(r.sessions) &&
    Array.isArray(r.devices) &&
    r.sessions.every(
      (s) =>
        safeRef(s.ref) &&
        typeof s.current === "boolean" &&
        ["primary", "elevated"].includes(s.authLevel) &&
        Number.isFinite(Date.parse(s.expiresAt)) &&
        (s.deviceLabel === null || typeof s.deviceLabel === "string") &&
        typeof s.deviceTrusted === "boolean"
    ) &&
    r.devices.every(
      (d) =>
        safeRef(d.ref) &&
        typeof d.label === "string" &&
        typeof d.trusted === "boolean" &&
        typeof d.current === "boolean" &&
        Number.isFinite(Date.parse(d.lastSeenAt))
    )
  );
}
export function ProfessionalSessionReview({ endpoint }: { endpoint: string }) {
  const [data, setData] = useState<Review | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "hidden" | "unavailable">("loading");
  const [notice, setNotice] = useState("");
  const [choice, setChoice] = useState<Choice | null>(null);
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null),
    trigger = useRef<HTMLButtonElement | null>(null),
    refresh = useRef<HTMLButtonElement>(null);
  const load = useCallback(async () => {
    try {
      const r = await fetch(endpoint, { cache: "no-store" });
      if ([401, 403, 404].includes(r.status)) {
        setData(null);
        setStatus("hidden");
        return false;
      }
      const raw = r.ok ? await r.json() : null,
        value = raw?.data ?? raw;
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
  useEffect(() => {
    if (choice && !dialog.current?.open) dialog.current?.showModal();
  }, [choice]);
  function close() {
    dialog.current?.close();
    setChoice(null);
    trigger.current?.focus();
  }
  async function remove() {
    if (!choice || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: choice.kind,
          ref: choice.ref,
          idempotencyKey: crypto.randomUUID()
        })
      });
      const value = await r.json().catch(() => null);
      if (!r.ok || (value?.data ?? value)?.status !== "removed") throw Error();
      const message =
        choice.kind === "device"
          ? "Device trust removed and linked sessions signed out."
          : "The other session has been signed out.";
      close();
      setData(null);
      if (await load()) {
        setNotice(message);
        requestAnimationFrame(() => refresh.current?.focus());
      }
    } catch {
      close();
      setData(null);
      setStatus("unavailable");
      setNotice("Unable to confirm the change. Refresh the security review before retrying.");
    } finally {
      setBusy(false);
    }
  }
  if (status === "hidden" || status === "loading") return null;
  return (
    <details className="nh-staff-security">
      <summary>Sessions and devices</summary>
      <p>Review only your own sign-ins and trusted devices. Your current session is protected.</p>
      <button
        type="button"
        className="nh-button nh-button--secondary"
        ref={refresh}
        disabled={busy}
        onClick={() => {
          setNotice("");
          setData(null);
          void load();
        }}
      >
        Refresh security review
      </button>
      {status === "ready" && !data && <p role="status">Refreshing security activity…</p>}
      {status === "unavailable" && (
        <p role="alert">{notice || "Security review unavailable. Please refresh."}</p>
      )}
      {status === "ready" && data && (
        <>
          <section aria-label="Active sessions">
            <h3>Active sessions</h3>
            {data.sessions.length === 0 && <p>No active sessions to review.</p>}
            <ul>
              {data.sessions.map((s) => (
                <li key={s.ref}>
                  <div>
                    <strong>{s.deviceLabel ?? "Sign-in without a registered device"}</strong>
                    <p>
                      {s.current ? "This session" : "Other session"} ·{" "}
                      {s.authLevel === "elevated" ? "Verified" : "Password verified"} · Expires{" "}
                      {date(s.expiresAt)}
                    </p>
                  </div>
                  {!s.current && data.canRemove && (
                    <button
                      className="nh-button nh-button--secondary"
                      type="button"
                      disabled={busy}
                      onClick={(e) => {
                        trigger.current = e.currentTarget;
                        setChoice({
                          kind: "session",
                          ref: s.ref,
                          label: s.deviceLabel ?? "this other session"
                        });
                      }}
                    >
                      Sign out session
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
          <section aria-label="Registered devices">
            <h3>Registered devices</h3>
            {data.devices.length === 0 && <p>No registered devices.</p>}
            <ul>
              {data.devices.map((d) => (
                <li key={d.ref}>
                  <div>
                    <strong>{d.label}</strong>
                    <p>
                      {d.trusted ? "Trusted" : "Not trusted"}
                      {d.current ? " · Current device" : ""} · Last seen {date(d.lastSeenAt)}
                    </p>
                  </div>
                  {!d.current && d.trusted && data.canRemove && (
                    <button
                      className="nh-button nh-button--secondary"
                      type="button"
                      disabled={busy}
                      onClick={(e) => {
                        trigger.current = e.currentTarget;
                        setChoice({ kind: "device", ref: d.ref, label: d.label });
                      }}
                    >
                      Remove trust
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
      {notice && status === "ready" && <p role="status">{notice}</p>}
      <dialog
        ref={dialog}
        className="nh-staff-security__dialog"
        aria-labelledby="staff-security-confirm"
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) close();
        }}
      >
        {choice && (
          <>
            <h3 id="staff-security-confirm">
              {choice.kind === "device" ? "Remove device trust?" : "Sign out this session?"}
            </h3>
            <p>
              {choice.label}.{" "}
              {choice.kind === "device"
                ? "Any sessions linked to this device will be signed out."
                : "This other sign-in will end."}{" "}
              Your current session will remain active.
            </p>
            <div className="nh-staff-preferences__actions">
              <button
                className="nh-button nh-button--secondary"
                type="button"
                disabled={busy}
                onClick={close}
              >
                Keep it
              </button>
              <button
                className="nh-button nh-button--primary"
                type="button"
                disabled={busy}
                onClick={() => void remove()}
              >
                {choice.kind === "device" ? "Confirm removal" : "Confirm sign out"}
              </button>
            </div>
          </>
        )}
      </dialog>
    </details>
  );
}
