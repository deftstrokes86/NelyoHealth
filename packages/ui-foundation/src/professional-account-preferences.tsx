"use client";
import { ProfessionalRecoveryLink } from "./professional-password-recovery.js";
import { ProfessionalAuthenticatorRecovery } from "./professional-authenticator-recovery.js";
import { ProfessionalContactVerification } from "./professional-contact-verification.js";
import { ProfessionalSessionReview } from "./professional-session-review.js";
import { useCallback, useEffect, useState, type FormEvent } from "react";

type Preferences = {
  version: number;
  displayName: string;
  language: string;
  largeText: boolean;
  reducedMotion: boolean;
};
type Account = { identityName: string; loginEmail: string; preferences: Preferences };
const languages = ["English", "Yoruba", "Igbo", "Hausa", "Other"];
function valid(value: unknown): value is Account {
  if (!value || typeof value !== "object") return false;
  const a = value as Account;
  const p = a.preferences;
  return (
    typeof a.identityName === "string" &&
    typeof a.loginEmail === "string" &&
    !!p &&
    Number.isSafeInteger(p.version) &&
    typeof p.displayName === "string" &&
    languages.includes(p.language) &&
    typeof p.largeText === "boolean" &&
    typeof p.reducedMotion === "boolean"
  );
}
export function ProfessionalAccountPreferences({ endpoint }: { endpoint: string }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [draft, setDraft] = useState<Preferences | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable" | "hidden">("loading");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const r = await fetch(endpoint, { cache: "no-store" });
      if ([401, 403, 404].includes(r.status)) {
        setAccount(null);
        setDraft(null);
        setStatus("hidden");
        return false;
      }
      const value = r.ok ? (await r.json()).data : null;
      if (!valid(value)) throw Error();
      setAccount(value);
      setDraft(value.preferences);
      setStatus("ready");
      return true;
    } catch {
      setAccount(null);
      setDraft(null);
      setStatus("unavailable");
      return false;
    }
  }, [endpoint]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!account) return;
    const root = document.documentElement,
      oldSize = root.style.fontSize,
      oldMotion = root.getAttribute("data-nh-staff-motion");
    if (account.preferences.largeText) root.style.fontSize = "112.5%";
    if (account.preferences.reducedMotion) root.setAttribute("data-nh-staff-motion", "true");
    return () => {
      root.style.fontSize = oldSize;
      if (oldMotion === null) root.removeAttribute("data-nh-staff-motion");
      else root.setAttribute("data-nh-staff-motion", oldMotion);
    };
  }, [account]);
  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy || !account || !draft) return;
    setBusy(true);
    setNotice("");
    try {
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(draft)
      });
      if (!r.ok) throw Error();
      if (await load()) setNotice("Preferences saved.");
    } catch {
      setAccount(null);
      setDraft(null);
      setStatus("unavailable");
      setNotice("Save not confirmed. Review your saved settings before retrying.");
    } finally {
      setBusy(false);
    }
  }
  if (status === "hidden" || status === "loading") return null;
  if (status === "unavailable" || !account || !draft)
    return (
      <section className="nh-staff-preferences" aria-label="Account preferences">
        <p role="status">{notice || "Account preferences are unavailable."}</p>
        <button
          className="nh-button nh-button--secondary"
          type="button"
          onClick={() => {
            setNotice("");
            void load();
          }}
        >
          Retry account preferences
        </button>
      </section>
    );
  const changed = JSON.stringify(draft) !== JSON.stringify(account.preferences);
  return (
    <details className="nh-staff-preferences">
      <summary>Account preferences</summary>
      <div className="nh-staff-preferences__content">
        <h2>
          {account.preferences.displayName
            ? account.preferences.displayName + " · preferences"
            : "Your personal workspace"}
        </h2>
        <p>
          Signed in as <strong>{account.identityName}</strong> · {account.loginEmail}. These
          preferences do not change clinical identity or permissions.
        </p>
        <form method="post" onSubmit={save}>
          <fieldset disabled={busy}>
            <label>
              Preferred display name
              <input
                maxLength={80}
                value={draft.displayName}
                onChange={(e) => setDraft({ ...draft, displayName: e.target.value })}
              />
            </label>
            <label>
              Preferred communication language
              <select
                value={draft.language}
                onChange={(e) => setDraft({ ...draft, language: e.target.value })}
              >
                {languages.map((language) => (
                  <option key={language}>{language}</option>
                ))}
              </select>
            </label>
            <label className="nh-staff-preferences__check">
              <input
                type="checkbox"
                checked={draft.largeText}
                onChange={(e) => setDraft({ ...draft, largeText: e.target.checked })}
              />{" "}
              Larger text
            </label>
            <label className="nh-staff-preferences__check">
              <input
                type="checkbox"
                checked={draft.reducedMotion}
                onChange={(e) => setDraft({ ...draft, reducedMotion: e.target.checked })}
              />{" "}
              Reduce animation
            </label>
            <div className="nh-staff-preferences__actions">
              <button className="nh-button nh-button--primary" disabled={!changed}>
                Save preferences
              </button>
              <button
                className="nh-button nh-button--secondary"
                type="button"
                disabled={!changed}
                onClick={() => {
                  setDraft(account.preferences);
                  setNotice("Changes discarded.");
                }}
              >
                Discard changes
              </button>
            </div>
          </fieldset>
        </form>
        <ProfessionalContactVerification
          endpoint={
            endpoint === "/api/local-account-settings"
              ? "/api/local-account-settings/contact"
              : endpoint + (endpoint.includes("?") ? "&" : "?") + "view=contact"
          }
        />
        {endpoint.startsWith("/api/staff-settings") && (
          <ProfessionalRecoveryLink
            workspace={
              endpoint.includes("workspace=")
                ? endpoint.split("workspace=")[1]!.split("&")[0]!
                : "operator"
            }
            label="Change or recover your password"
          />
        )}
        <ProfessionalAuthenticatorRecovery
          endpoint={
            endpoint === "/api/local-account-settings"
              ? "/api/local-account-settings/staff-recovery"
              : endpoint + (endpoint.includes("?") ? "&" : "?") + "view=recovery"
          }
        />
        <ProfessionalSessionReview
          endpoint={
            endpoint === "/api/local-account-settings"
              ? "/api/session-review"
              : endpoint + (endpoint.includes("?") ? "&" : "?") + "view=security"
          }
        />
        <p role="status">
          {notice || (changed ? "Unsaved changes" : "All preferences are up to date.")}
        </p>
      </div>
    </details>
  );
}
