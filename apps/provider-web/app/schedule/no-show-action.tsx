"use client";
import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
// Server-rendered controls must not accept clicks before React attaches handlers.
const subscribeToHydration = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export function NoShowAction({ appointmentId }: { appointmentId: string }) {
  const router = useRouter();
  const ready = useSyncExternalStore(subscribeToHydration, clientReady, serverReady);
  const [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  async function submit() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/appointment-operations/" + appointmentId + "/no-show", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}"
      });
      if (!response.ok) {
        setError(
          response.status === 409
            ? "The booking state or no-show window changed. Refresh the schedule."
            : "Unable to mark this appointment. Check that consent and assignment are still valid."
        );
        return;
      }
      setConfirm(false);
      setNotice("No-show recorded.");
      router.refresh();
    } catch {
      setError("Unable to update the schedule.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="provider-panel">
      {confirm ? (
        <>
          <p>
            The appointment window has elapsed. Confirm only if this assigned patient did not attend
            and no visit began.
          </p>
          <button
            className="nh-button nh-button--secondary"
            type="button"
            disabled={!ready || busy}
            onClick={() => void submit()}
          >
            Confirm no-show
          </button>
          <button type="button" disabled={!ready || busy} onClick={() => setConfirm(false)}>
            Keep booking
          </button>
        </>
      ) : (
        <button
          className="nh-button nh-button--secondary"
          type="button"
          disabled={!ready || busy}
          onClick={() => setConfirm(true)}
        >
          Mark no-show
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
