"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { UserRound, ShieldCheck, Accessibility } from "lucide-react";
import {
  settingsSchema,
  type AccountSettings,
  type AccountPreferences
} from "../../../src/lib/account-settings";
import styles from "../consents/consents.module.css";
import local from "./settings.module.css";
import { ContactVerification } from "./contact-verification";
export function SettingsClient() {
  const router = useRouter();
  const [data, setData] = useState<AccountSettings | null>(null),
    [draft, setDraft] = useState<AccountPreferences | null>(null),
    [busy, setBusy] = useState(true),
    [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    setBusy(true);
    try {
      const r = await fetch("/api/local-account-settings", { cache: "no-store" });
      if (!r.ok) throw Error();
      const parsed = settingsSchema.parse((await r.json()).data);
      setData(parsed);
      setDraft(parsed.preferences);
      return true;
    } catch {
      setData(null);
      setDraft(null);
      setNotice("Settings could not be verified. Refresh before making changes.");
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const [resetBusy, setResetBusy] = useState(false),
    [resetNotice, setResetNotice] = useState("");
  async function requestOwnReset() {
    if (resetBusy) return;
    setResetBusy(true);
    setResetNotice("");
    try {
      const r = await fetch("/api/local-account-settings/password-reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}"
      });
      if (!r.ok) throw Error();
      setResetNotice(
        "Recovery request accepted. Check your activated email for the link; delivery may take a moment."
      );
    } catch {
      setResetNotice(
        "Recovery request could not be confirmed. Use password recovery to try again."
      );
    } finally {
      setResetBusy(false);
    }
  }
  const changed = !!draft && !!data && JSON.stringify(draft) !== JSON.stringify(data.preferences);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || busy || !changed) return;
    setBusy(true);
    setNotice("");
    try {
      const r = await fetch("/api/local-account-settings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(draft)
      });
      if (!r.ok) throw Error();
      if (await load()) {
        setNotice("Preferences saved.");
        router.refresh();
      }
    } catch {
      setData(null);
      setDraft(null);
      setNotice(
        "Save not confirmed. Refresh to review your saved preferences before trying again."
      );
      setBusy(false);
    }
  }
  return (
    <div id="account-settings" className={styles.page}>
      <header className={styles.hero}>
        <span>YOUR ACCOUNT · SETTINGS</span>
        <h1>Make NelyoHealth yours</h1>
        <p>
          Review your account contact details and choose how your personal care workspace feels.
          Your legal identity and clinical permissions do not change.
        </p>
        <Link className={styles.refresh} href="/account">
          Return to account
        </Link>
      </header>
      <p className={styles.notice}>
        <ShieldCheck size={24} aria-hidden />
        Local fictional account settings. No real contact methods or medical records are changed.
      </p>
      <p role="status" aria-live="polite">
        {notice || (!data && busy ? "Checking your saved settings…" : "")}
      </p>
      {!data || !draft ? (
        <section className={styles.card}>
          <h2>Settings status</h2>
          <p>Changes are unavailable until your account is verified.</p>
          <button
            type="button"
            className="nh-button nh-button--secondary"
            disabled={busy}
            onClick={() => void load()}
          >
            Refresh settings
          </button>
        </section>
      ) : (
        <>
          <section className={styles.card} aria-labelledby="identity-title">
            <div className={styles.title}>
              <UserRound aria-hidden />
              <div>
                <h2 id="identity-title">Your account identity</h2>
                <p>
                  These details belong to the signed-in account and cannot be changed by
                  presentation preferences.
                </p>
              </div>
            </div>
            <dl className={local.details}>
              <div>
                <dt>Account identity</dt>
                <dd>{data.identityName}</dd>
              </div>
              <div>
                <dt>Sign-in email</dt>
                <dd>{data.loginEmail}</dd>
              </div>
            </dl>
            <h3>Contact methods</h3>
            {data.contacts.length ? (
              <ul className={local.contacts}>
                {data.contacts.map((c, i) => (
                  <li key={i}>
                    <span>
                      {c.kind === "email" ? "Email" : "Phone"}: {c.value}
                    </span>
                    <strong>{c.verified ? "Verified" : "Not verified"}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No separately recorded contact methods.</p>
            )}
            <ContactVerification onVerified={load} />
            <p>
              Changes to sign-in identity require a separate verification process. Password recovery
              uses the verified sign-in account.
            </p>
            {data.canRequestPasswordReset && (
              <>
                <button
                  type="button"
                  disabled={resetBusy}
                  className="nh-button nh-button--secondary"
                  onClick={() => void requestOwnReset()}
                >
                  {resetBusy ? "Requesting recovery…" : "Send password reset link to my email"}
                </button>
                {resetNotice && <p role="status">{resetNotice}</p>}
              </>
            )}
            <Link className={styles.link} href="/forgot-password">
              Open password recovery
            </Link>
          </section>
          <form
            method="post"
            onSubmit={save}
            className={styles.card}
            aria-labelledby="preferences-title"
          >
            <div className={styles.title}>
              <Accessibility aria-hidden />
              <div>
                <h2 id="preferences-title">Workspace preferences</h2>
                <p>
                  These settings are saved to your own account. Language is a communication
                  preference, not a promise of interface translation.
                </p>
              </div>
            </div>
            <fieldset disabled={busy} className={local.fields}>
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
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      language: e.target.value as AccountPreferences["language"]
                    })
                  }
                >
                  {["English", "Yoruba", "Igbo", "Hausa", "Other"].map((l) => (
                    <option key={l}>{l}</option>
                  ))}
                </select>
              </label>
              <label className={local.check}>
                <input
                  type="checkbox"
                  checked={draft.largeText}
                  onChange={(e) => setDraft({ ...draft, largeText: e.target.checked })}
                />
                Use larger text
              </label>
              <label className={local.check}>
                <input
                  type="checkbox"
                  checked={draft.reducedMotion}
                  onChange={(e) => setDraft({ ...draft, reducedMotion: e.target.checked })}
                />
                Reduce motion
              </label>
              <p className={styles.state}>
                {changed ? "You have unsaved changes." : "Your preferences are up to date."}
              </p>
              <div className={local.actions}>
                <button
                  type="submit"
                  disabled={!changed || busy}
                  className="nh-button nh-button--primary"
                >
                  Save preferences
                </button>
                <button
                  type="button"
                  disabled={!changed || busy}
                  onClick={() => setDraft(data.preferences)}
                  className="nh-button nh-button--secondary"
                >
                  Discard changes
                </button>
              </div>
            </fieldset>
          </form>
        </>
      )}
    </div>
  );
}
