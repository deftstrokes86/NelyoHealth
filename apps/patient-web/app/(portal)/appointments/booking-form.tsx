"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

export type SlotOption = { slotId: string; label: string };

export function BookingForm({ slots }: { slots: SlotOption[] }): React.JSX.Element {
  const router = useRouter();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [bookedSlots, setBookedSlots] = useState<string[]>([]);
  const [confirmation, setConfirmation] = useState<{ id: string; label: string }>();
  const [message, setMessage] = useState<string>();

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy.current) return;

    const form = event.currentTarget;
    const slotId = new FormData(form).get("slotId");
    const slot = slots.find((item) => item.slotId === slotId && !bookedSlots.includes(item.slotId));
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
        setMessage("Booking is unavailable until an approved identity review is complete.");
        router.refresh();
        return;
      }
      if (response.status === 409 || response.status === 404) {
        setMessage("That slot is no longer available. Choose another time.");
        router.refresh();
        return;
      }

      const payload = await response.json();
      if (!response.ok || typeof payload?.data?.appointmentId !== "string") {
        throw new Error("Booking outcome unconfirmed");
      }
      form.reset();
      setBookedSlots((current) => [...current, slot.slotId]);
      setConfirmation({ id: payload.data.appointmentId, label: slot.label });
      router.refresh();
    } catch {
      setMessage("We couldn’t confirm the booking. Check your appointments before trying again.");
      router.refresh();
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const available = slots.filter((slot) => !bookedSlots.includes(slot.slotId));

  return (
    <div className="flex flex-col gap-4">
      <div role="status" aria-live="polite">
        {confirmation && (
          <div className="rounded border border-border p-4">
            <p className="font-semibold">Appointment booked</p>
            <p>{confirmation.label}</p>
            <p className="break-all">Reference: {confirmation.id}</p>
          </div>
        )}
      </div>
      {message && (
        <p role="alert" className="rounded border border-border p-3">
          {message}
        </p>
      )}
      {available.length > 0 ? (
        <form onSubmit={submit} className="flex flex-col items-start gap-4">
          <fieldset disabled={pending} className="w-full">
            <legend className="mb-2 font-medium">Choose an available time</legend>
            <ul className="grid gap-2 sm:grid-cols-2">
              {available.map((slot) => (
                <li key={slot.slotId}>
                  <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded border border-border px-3 py-2 hover:bg-primary/5 focus-within:ring-2 focus-within:ring-primary">
                    <input name="slotId" type="radio" value={slot.slotId} required />
                    <span>{slot.label}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          <button className="nh-button nh-button--primary" type="submit" disabled={pending}>
            {pending ? "Booking…" : "Book appointment"}
          </button>
        </form>
      ) : (
        <p>No consultation times are available right now.</p>
      )}
    </div>
  );
}
