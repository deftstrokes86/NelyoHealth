"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
type Slot = { slotId: string; startsAt: string; endsAt: string };
const label = (iso: string) =>
  new Intl.DateTimeFormat("en-NG", {
    timeZone: "Africa/Lagos",
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(iso)) + " WAT";
const failure = (status: number) =>
  status === 409
    ? "The appointment or time changed. Refresh and choose another time if still available."
    : status === 401 || status === 403 || status === 404
      ? "This appointment action is unavailable to your account."
      : "We couldn't update your appointment. Try refreshing the page.";
export function AppointmentOperations({ appointmentId }: { appointmentId: string }) {
  const router = useRouter();
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [selection, setSelection] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [notice, setNotice] = useState("");
  const path = "/api/appointment-operations/" + appointmentId + "/";
  async function load() {
    setBusy(true);
    setError("");
    setNotice("");
    setConfirmCancel(false);
    setSelection("");
    try {
      const response = await fetch(path + "replacement-slots", { cache: "no-store" });
      if (!response.ok) {
        setSlots(null);
        setError(failure(response.status));
        return;
      }
      setSlots((await response.json()).data as Slot[]);
    } catch {
      setError("We couldn't load replacement times.");
    } finally {
      setBusy(false);
    }
  }
  async function mutate(action: "reschedule" | "cancel") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(path + action, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(action === "reschedule" ? { newSlotId: selection } : {})
      });
      if (!response.ok) {
        setError(failure(response.status));
        return;
      }
      setSlots(null);
      setSelection("");
      setConfirmCancel(false);
      setNotice(action === "reschedule" ? "Appointment rescheduled." : "Appointment cancelled.");
      router.refresh();
    } catch {
      setError("We couldn't update your appointment. Try refreshing.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="nh-button nh-button--secondary"
          disabled={busy}
          onClick={() => void load()}
        >
          Choose another time
        </button>
        <button
          type="button"
          className="nh-button nh-button--secondary"
          disabled={busy}
          onClick={() => {
            setConfirmCancel(true);
            setSlots(null);
            setError("");
          }}
        >
          Cancel booking
        </button>
      </div>
      {slots && (
        <div className="flex flex-col gap-2">
          {slots.length === 0 ? (
            <p>No other times with your assigned clinician are available.</p>
          ) : (
            <>
              <label htmlFor={"replacement-" + appointmentId}>Replacement time (WAT)</label>
              <select
                className="rounded border border-border p-2"
                id={"replacement-" + appointmentId}
                value={selection}
                onChange={(e) => setSelection(e.target.value)}
              >
                <option value="">Choose a time</option>
                {slots.map((slot) => (
                  <option key={slot.slotId} value={slot.slotId}>
                    {label(slot.startsAt)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="nh-button"
                disabled={busy || !selection}
                onClick={() => void mutate("reschedule")}
              >
                Confirm new time
              </button>
            </>
          )}
        </div>
      )}
      {confirmCancel && (
        <div className="flex flex-col gap-2">
          <p>Cancel this appointment? Your current time will no longer be reserved.</p>
          <div className="flex flex-wrap gap-2">
            <button
              className="nh-button"
              type="button"
              disabled={busy}
              onClick={() => void mutate("cancel")}
            >
              Confirm cancellation
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirmCancel(false)}>
              Keep appointment
            </button>
          </div>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
