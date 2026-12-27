"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

export default function NotificationPreferencesPage() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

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
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-6 py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-h4 font-semibold text-foreground">Notification preferences</h1>
        <p>
          Local synthetic rehearsal only. No real emails, text messages or push notifications are
          sent. Choose whether to include appointment reminders and signed follow-up availability
          alerts in your test notification inbox.
        </p>
      </header>
      <section className="rounded border p-4 flex flex-col gap-3" aria-label="Notification opt-in">
        <h2 className="font-semibold">Appointment and follow-up notifications</h2>
        <p>This optional preference does not grant clinical consultation consent.</p>
        {enabled !== null && (
          <p role="status">
            {enabled ? "Synthetic notifications enabled." : "Synthetic notifications disabled."}
          </p>
        )}
        {message && <p role="status">{message}</p>}
        {enabled === null ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void load()}
            className="nh-button nh-button--secondary"
          >
            Refresh preference
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void change()}
            className="nh-button nh-button--secondary"
          >
            {enabled ? "Disable synthetic notifications" : "Enable synthetic notifications"}
          </button>
        )}
      </section>
      <Link href="/dashboard" className="underline">
        Return to dashboard
      </Link>
    </main>
  );
}
