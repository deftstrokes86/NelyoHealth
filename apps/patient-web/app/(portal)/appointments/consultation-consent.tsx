"use client";

import { useEffect, useState } from "react";

export function ConsultationConsent() {
  const [granted, setGranted] = useState<boolean | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const response = await fetch("/api/consultation-consent", { cache: "no-store" });
      if (!response.ok) throw new Error("unavailable");
      const { data } = (await response.json()) as { data: { granted: boolean } };
      setGranted(data.granted);
      setMessage("");
    } catch {
      setGranted(null);
      setMessage("Consent status is unavailable. Refresh before trying again.");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function change(action: "grant" | "withdraw") {
    if (busy || granted === null) return;
    setBusy(true);
    try {
      const response = await fetch("/api/consultation-consent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action })
      });
      if (!response.ok) throw new Error("unavailable");
      const { data } = (await response.json()) as { data: { granted: boolean } };
      setGranted(data.granted);
      setMessage("");
    } catch {
      setGranted(null);
      setMessage("Consent change was not confirmed. Refresh status before retrying.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-3" aria-label="Synthetic consultation consent">
      <h3 className="font-semibold">Consultation consent (local rehearsal)</h3>
      <p>
        This test consent allows the assigned clinician to start your fictional consultation. It
        does not authorize real care or sharing any real medical data. You can withdraw it here.
      </p>
      {granted !== null && (
        <p role="status">
          {granted
            ? "Synthetic consultation consent granted."
            : "Synthetic consultation consent not granted."}
        </p>
      )}
      {message && <p role="alert">{message}</p>}
      {granted === null ? (
        <button type="button" onClick={() => void load()} className="underline">
          Refresh consent status
        </button>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => void change(granted ? "withdraw" : "grant")}
          className="underline"
        >
          {granted
            ? "Withdraw synthetic consultation consent"
            : "Grant synthetic consultation consent"}
        </button>
      )}
    </section>
  );
}
