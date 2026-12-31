"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bell, ShieldCheck } from "lucide-react";
import styles from "../../account/consents/consents.module.css";

export default function NotificationPreferencesPage() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/local-notification-preferences", { cache: "no-store" });
      if (!response.ok) throw new Error("unavailable");
      const { data } = (await response.json()) as { data: { enabled: boolean } };
      setEnabled(data.enabled);
      setMessage("");
    } catch {
      setEnabled(null);
      setMessage(
        "Your preference is unavailable. Sign in with a verified synthetic patient account or refresh."
      );
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function change() {
    if (busy || enabled === null) return;
    setBusy(true);
    try {
      const response = await fetch("/api/local-notification-preferences", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !enabled })
      });
      if (!response.ok) throw new Error("unavailable");
      const { data } = (await response.json()) as { data: { enabled: boolean } };
      setEnabled(data.enabled);
      setMessage("Preference saved.");
    } catch {
      setEnabled(null);
      setMessage("Change not confirmed. Refresh your preference before trying again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div id="notification-preferences" className={styles.page}>
      <header className={styles.hero}>
        <span>YOUR ACCOUNT · COMMUNICATION</span>
        <h1>Notification preferences</h1>
        <p>Choose which updates appear in your care inbox. You can change your mind at any time.</p>
        <Link href="/account" className={styles.refresh}>
          Return to your account
        </Link>
      </header>
      <p className={styles.notice}>
        <ShieldCheck size={24} aria-hidden />
        Local synthetic rehearsal only. No real emails, text messages or push notifications are
        sent.
      </p>
      <section className={styles.card} aria-labelledby="appointment-notifications-title">
        <div className={styles.title}>
          <Bell aria-hidden />
          <div>
            <h2 id="appointment-notifications-title">Appointment and follow-up notifications</h2>
            <p>
              Optional appointment reminders and alerts when signed follow-up information becomes
              available. This does not grant clinical consultation consent.
            </p>
          </div>
        </div>
        <div className={styles.state} aria-live="polite">
          {enabled !== null ? (
            <p role="status">
              {enabled ? "Synthetic notifications enabled." : "Synthetic notifications disabled."}
            </p>
          ) : (
            <p role="status">
              {busy ? "Checking your saved preference…" : "Your saved preference is not confirmed."}
            </p>
          )}
          {message && <p role="status">{message}</p>}
        </div>
        {enabled === null ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void load()}
            className="nh-button nh-button--secondary"
          >
            {busy ? "Checking preference…" : "Refresh preference"}
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void change()}
            className="nh-button nh-button--secondary"
          >
            {busy
              ? "Saving preference…"
              : enabled
                ? "Disable synthetic notifications"
                : "Enable synthetic notifications"}
          </button>
        )}
        <Link href="/dashboard" className={styles.link}>
          Return to dashboard
        </Link>
      </section>
    </div>
  );
}
