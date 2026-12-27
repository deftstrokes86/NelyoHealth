"use client";
import { useEffect, useState } from "react";

type Booking = {
  appointmentId: string;
  startsAt: string;
  endsAt: string;
  status: string;
  timeZone: string;
  organizationRef: string;
  exceptionId: string | null;
  exceptionState: string | null;
};
type Overview = { counts: { status: string; count: number }[]; appointments: Booking[] };
const time = (value: string) =>
  new Intl.DateTimeFormat("en-NG", {
    timeZone: "Africa/Lagos",
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(value)) + " WAT";
const message = (status: number) =>
  status === 409
    ? "The appointment changed or the action isn't available in this state. Refresh and try again."
    : status === 400
      ? "Choose a valid operational reason."
      : status === 401 || status === 403 || status === 404
        ? "This appointment action is unavailable for your account."
        : "Could not load appointment operations.";
export function AppointmentPanel({ canManage }: { canManage: boolean }) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function refresh(signal?: AbortSignal) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/operator?view=appointments", {
        cache: "no-store",
        signal
      });
      if (!response.ok) throw new Error(message(response.status));
      if (!signal?.aborted) setData((await response.json()).data as Overview);
    } catch (err) {
      if (!signal?.aborted) {
        setData(null);
        setError(err instanceof Error ? err.message : "Could not load appointment operations.");
      }
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, []);
  async function raise(id: string, reason: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/operator", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "module-action",
          module: "appointments",
          id,
          command: { reason }
        })
      });
      if (!response.ok) {
        setError(message(response.status));
        return;
      }
      setNotice(
        "Operational exception recorded. Use the exception queue for its audited follow-up. The booking was not changed."
      );
      await refresh();
    } catch {
      setError("Could not record the appointment exception.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-labelledby="operator-appointments-title">
      <h2 id="operator-appointments-title">Appointment oversight</h2>
      <p>
        Local scheduling metadata for the configured pilot and managed clinics only. This workspace
        cannot change a patient’s appointment or a clinician’s visit.
      </p>
      <button type="button" disabled={busy} onClick={() => void refresh()}>
        Refresh appointments
      </button>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {busy && !data && <p role="status">Loading appointment overview…</p>}
      {data && (
        <>
          <dl style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
            {data.counts.map((row) => (
              <div key={row.status}>
                <dt>{row.status}</dt>
                <dd>{row.count}</dd>
              </div>
            ))}
          </dl>
          {data.appointments.length === 0 ? (
            <p>No bookings are recorded in your authorized clinic scope.</p>
          ) : (
            <ul style={{ listStyle: "none", padding: 0 }}>
              {data.appointments.map((row) => (
                <li
                  key={row.appointmentId}
                  style={{
                    border: "1px solid #aab4c2",
                    borderRadius: 12,
                    padding: "1rem",
                    marginBlock: 8
                  }}
                >
                  <h3>Appointment reference {row.appointmentId}</h3>
                  <p>
                    <time dateTime={row.startsAt}>{time(row.startsAt)}</time> –{" "}
                    <time dateTime={row.endsAt}>{time(row.endsAt)}</time>
                  </p>
                  <p>State: {row.status}</p>
                  <p>Clinic reference: {row.organizationRef}</p>
                  {row.exceptionId && (
                    <p>
                      Last exception: {row.exceptionState ?? "Recorded"} ·{" "}
                      <code>{row.exceptionId}</code>
                    </p>
                  )}
                  {canManage &&
                    (row.status === "no-show" ||
                      row.status === "confirmed" ||
                      row.status === "requested") && (
                      <button
                        disabled={busy}
                        type="button"
                        onClick={() =>
                          void raise(
                            row.appointmentId,
                            row.status === "no-show" ? "missed-visit-follow-up" : "booking-handoff"
                          )
                        }
                      >
                        {row.status === "no-show"
                          ? "Raise missed-visit follow-up"
                          : "Raise booking-handoff exception"}
                      </button>
                    )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
