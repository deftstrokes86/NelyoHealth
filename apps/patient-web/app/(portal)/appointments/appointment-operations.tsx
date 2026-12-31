"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, CalendarX, CheckCircle2 } from "lucide-react";
import styles from "./appointments.module.css";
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
      : "We couldn't confirm the update. Refresh your appointments before retrying.";
export function AppointmentOperations({ appointmentId }: { appointmentId: string }) {
  const router = useRouter(),
    dialog = useRef<HTMLDialogElement>(null);
  const [slots, setSlots] = useState<Slot[] | null>(null),
    [selection, setSelection] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [uncertain, setUncertain] = useState(false);
  const path = "/api/appointment-operations/" + appointmentId + "/";
  const selected = slots?.find((s) => s.slotId === selection);
  async function load() {
    if (busy || uncertain) return;
    setBusy(true);
    setError("");
    setNotice("");
    setSlots(null);
    setSelection("");
    try {
      const r = await fetch(path + "replacement-slots", { cache: "no-store" });
      if (!r.ok) {
        setError(failure(r.status));
        return;
      }
      const { data } = await r.json();
      if (!Array.isArray(data)) throw Error();
      setSlots(data);
    } catch {
      setError("We couldn't load replacement times. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  async function mutate(action: "reschedule" | "cancel") {
    if (busy || uncertain || (action === "reschedule" && !selected)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch(path + action, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(action === "reschedule" ? { newSlotId: selection } : {})
      });
      dialog.current?.close();
      setSlots(null);
      setSelection("");
      if (!r.ok) {
        setError(failure(r.status));
        if (r.status >= 500) setUncertain(true);
        else router.refresh();
        return;
      }
      setNotice(action === "reschedule" ? "Appointment rescheduled." : "Appointment cancelled.");
      router.refresh();
    } catch {
      dialog.current?.close();
      setSlots(null);
      setSelection("");
      setUncertain(true);
      setError("The appointment change could not be confirmed. Refresh before trying again.");
    } finally {
      setBusy(false);
    }
  }
  function keep() {
    if (!busy) {
      dialog.current?.close();
    }
  }
  return (
    <section className={styles.change} aria-label="Manage this appointment">
      <h4>Manage this appointment</h4>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.secondary}
          disabled={busy || uncertain}
          onClick={() => void load()}
        >
          <CalendarClock size={18} aria-hidden />
          Choose another time
        </button>
        <button
          type="button"
          className={styles.secondary}
          disabled={busy || uncertain}
          onClick={() => {
            setSlots(null);
            setSelection("");
            setError("");
            dialog.current?.showModal();
          }}
        >
          <CalendarX size={18} aria-hidden />
          Cancel booking
        </button>
      </div>
      {busy && <p role="status">Checking or updating this appointment…</p>}
      {slots && (
        <div className={styles.changePanel}>
          {slots.length === 0 ? (
            <p>No other times with your assigned clinician are available.</p>
          ) : (
            <>
              <label htmlFor={"replacement-" + appointmentId}>Replacement time (WAT)</label>
              <select
                id={"replacement-" + appointmentId}
                value={selection}
                onChange={(e) => setSelection(e.target.value)}
              >
                <option value="">Choose a time</option>
                {slots.map((slot) => (
                  <option value={slot.slotId} key={slot.slotId}>
                    {label(slot.startsAt)}
                  </option>
                ))}
              </select>
              {selected && (
                <p role="status">
                  Selected replacement: {label(selected.startsAt)}. Your current time stays reserved
                  until the change is confirmed.
                </p>
              )}
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.primary}
                  disabled={busy || !selected}
                  onClick={() => void mutate("reschedule")}
                >
                  Confirm new time
                </button>
                <button
                  type="button"
                  className={styles.secondary}
                  disabled={busy}
                  onClick={() => {
                    setSlots(null);
                    setSelection("");
                  }}
                >
                  Keep current time
                </button>
              </div>
            </>
          )}
        </div>
      )}
      <dialog
        ref={dialog}
        className={styles.changeDialog}
        aria-labelledby={"cancel-title-" + appointmentId}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <h4 id={"cancel-title-" + appointmentId}>Confirm appointment cancellation</h4>
        <p>Cancel this appointment? Your current time will no longer be reserved.</p>
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} disabled={busy} onClick={keep}>
            Keep appointment
          </button>
          <button
            type="button"
            className={styles.primary}
            disabled={busy}
            onClick={() => void mutate("cancel")}
          >
            {busy ? "Saving…" : "Confirm cancellation"}
          </button>
        </div>
      </dialog>
      {error && (
        <p role="alert" className={styles.feedback}>
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className={styles.receipt}>
          <CheckCircle2 size={20} aria-hidden />
          {notice}
        </p>
      )}
      {uncertain && (
        <a href="/appointments" className={styles.secondary}>
          Refresh and check appointments
        </a>
      )}
    </section>
  );
}
