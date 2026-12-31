"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CalendarClock, CheckCircle2 } from "lucide-react";
import styles from "./appointments.module.css";
export type SlotOption = { slotId: string; label: string };
export function BookingForm({ slots }: { slots: SlotOption[] }): React.JSX.Element {
  const router = useRouter(),
    busy = useRef(false);
  const [hydrated, setHydrated] = useState(false),
    [pending, setPending] = useState(false),
    [bookedSlots, setBookedSlots] = useState<string[]>([]),
    [selected, setSelected] = useState(""),
    [confirmation, setConfirmation] = useState<{ id: string; label: string }>(),
    [message, setMessage] = useState<string>(),
    [uncertain, setUncertain] = useState(false);
  useEffect(() => setHydrated(true), []);
  const available = slots.filter((s) => !bookedSlots.includes(s.slotId)),
    chosen = available.find((s) => s.slotId === selected);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy.current || !hydrated || uncertain) return;
    const slot = available.find((x) => x.slotId === new FormData(e.currentTarget).get("slotId"));
    if (!slot) {
      setMessage("Choose an available time to continue.");
      return;
    }
    busy.current = true;
    setPending(true);
    setMessage(undefined);
    setConfirmation(undefined);
    try {
      const response = await fetch("/api/appointments/book", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slotId: slot.slotId })
      });
      if (response.status === 401) {
        router.replace("/sign-in");
        return;
      }
      if (response.status === 403) {
        setMessage(
          "Booking is unavailable until your account and care review requirements are complete."
        );
        setSelected("");
        router.refresh();
        return;
      }
      if (response.status === 409 || response.status === 404) {
        setMessage("That slot is no longer available. Choose another time.");
        setSelected("");
        router.refresh();
        return;
      }
      const payload = await response.json();
      if (!response.ok || typeof payload?.data?.appointmentId !== "string") throw Error();
      setSelected("");
      setBookedSlots((old) => [...old, slot.slotId]);
      setConfirmation({ id: payload.data.appointmentId, label: slot.label });
      router.refresh();
    } catch {
      setMessage("We couldn't confirm the booking. Check your appointments before trying again.");
      setUncertain(true);
      router.refresh();
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <div className={styles.booking}>
      <div role="status" aria-live="polite">
        {confirmation && (
          <div className={styles.receipt}>
            <CheckCircle2 size={24} aria-hidden />
            <div>
              <strong>Appointment booked</strong>
              <p>{confirmation.label}</p>
              <p className={styles.reference}>Reference: {confirmation.id}</p>
            </div>
          </div>
        )}
      </div>
      {message && (
        <p role="alert" className={styles.feedback}>
          {message}
        </p>
      )}
      {uncertain && (
        <a href="/appointments" className={styles.secondary}>
          Refresh and check bookings
        </a>
      )}
      {available.length > 0 ? (
        <form method="post" onSubmit={submit} className={styles.form}>
          <fieldset disabled={!hydrated || pending || uncertain}>
            <legend>Choose an available time (WAT)</legend>
            <ul className={styles.slots}>
              {available.map((slot) => (
                <li key={slot.slotId}>
                  <label className={styles.slot}>
                    <input
                      name="slotId"
                      type="radio"
                      value={slot.slotId}
                      checked={selected === slot.slotId}
                      onChange={() => setSelected(slot.slotId)}
                      required
                    />
                    <span>{slot.label}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          <div className={styles.selection} aria-live="polite">
            <CalendarClock size={24} aria-hidden />
            <div>
              <h3>Your selected time</h3>
              <p>{chosen?.label ?? "Choose a time to see your booking summary."}</p>
              <p>Consultation · Final availability is checked when you book.</p>
            </div>
          </div>
          <button
            type="submit"
            className={styles.primary}
            disabled={!hydrated || pending || uncertain || !chosen}
          >
            {pending ? "Booking…" : "Book appointment"}
          </button>
        </form>
      ) : (
        <p>No consultation times are available right now.</p>
      )}
    </div>
  );
}
