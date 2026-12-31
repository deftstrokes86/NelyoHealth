"use client";
import { useEffect, useState } from "react";
import {
  formatCoordinationTime,
  type CareRecipient,
  type CoordinationEvent
} from "../../../src/lib/care-coordination";
export function CareCoordination() {
  const [recipients, setRecipients] = useState<CareRecipient[]>([]);
  const [selected, setSelected] = useState("");
  const [events, setEvents] = useState<CoordinationEvent[]>([]);
  const [status, setStatus] = useState("Checking current delegated access.");
  useEffect(() => {
    let controller: AbortController | undefined;
    let mounted = true;
    async function refresh() {
      controller?.abort();
      if (document.visibilityState === "hidden") {
        setEvents([]);
        return;
      }
      const current = new AbortController();
      controller = current;
      try {
        const r = await fetch(
          "/api/care-coordination" + (selected ? "?subject=" + encodeURIComponent(selected) : ""),
          { cache: "no-store", signal: current.signal }
        );
        const body = await r.json();
        if (!mounted || current.signal.aborted) return;
        if (!r.ok || !body.data) {
          setEvents([]);
          setRecipients([]);
          setStatus("Current delegated access is unavailable.");
          return;
        }
        setRecipients(body.data.recipients);
        setEvents(body.data.events);
        setStatus(
          selected
            ? "Showing currently authorized appointment updates only."
            : body.data.recipients.length
              ? "Choose one fictional care recipient."
              : "No current caregiver delegations."
        );
      } catch {
        if (mounted && !current.signal.aborted) {
          setEvents([]);
          setRecipients([]);
          setStatus("Unable to verify current access.");
        }
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 10000);
    const visibility = () => {
      if (document.visibilityState === "hidden") {
        controller?.abort();
        setEvents([]);
      } else void refresh();
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("focus", visibility);
    return () => {
      mounted = false;
      controller?.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", visibility);
    };
  }, [selected]);
  return (
    <section aria-labelledby="coordination-heading" className="mx-auto w-full max-w-3xl p-4 sm:p-6">
      <h1 id="coordination-heading" className="text-2xl font-semibold">
        Fictional caregiver coordination
      </h1>
      <p className="mt-2">
        Restricted local rehearsal. A caregiver role does not grant clinical decision-making,
        private records or payment authority. Each update is checked against current consent.
      </p>
      <label className="mt-6 block">
        Care recipient
        <select
          aria-describedby="coordination-access-status"
          className="mt-2 block w-full rounded border p-3"
          value={selected}
          onChange={(e) => {
            setEvents([]);
            setSelected(e.target.value);
            setStatus("Checking current delegated access.");
          }}
        >
          <option value="">Choose a recipient</option>
          {recipients.map((r, i) => (
            <option key={r.subjectRef} value={r.subjectRef}>
              Fictional care recipient {i + 1}
            </option>
          ))}
        </select>
      </label>
      <p id="coordination-access-status" className="my-4" role="status" aria-live="polite">
        {status}
      </p>
      {selected && events.length > 0 && (
        <section aria-labelledby="coordination-events">
          <h2 id="coordination-events" className="text-xl font-semibold">
            Appointment updates
          </h2>
          <ul className="mt-4 grid gap-3">
            {events.map((event, i) => (
              <li key={event.occurredAt + ":" + i} className="rounded border p-3">
                <strong>{event.label}</strong>
                <br />
                <time dateTime={event.occurredAt}>{formatCoordinationTime(event.occurredAt)}</time>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
