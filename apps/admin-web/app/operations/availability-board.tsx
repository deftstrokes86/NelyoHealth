"use client";
import { useRef, useState, type FormEvent } from "react";
import styles from "./availability-board.module.css";
type Slot = {
  slotId: string;
  clinicianPersonId: string;
  startAt: string;
  endAt: string;
  status: string;
};
type Clinician = { assignmentId: string; personId: string };
type Props = {
  slots: Slot[];
  clinicians: Clinician[];
  canManage: boolean;
  active: boolean;
  disabled: boolean;
  clinician: string;
  starts: string;
  ends: string;
  onClinician: (v: string) => void;
  onStarts: (v: string) => void;
  onEnds: (v: string) => void;
  onOpen: (e: FormEvent) => void;
  onClose: (id: string) => void;
  formatTime: (s: string) => string;
  parseWat: (s: string) => string | null;
};
type Filter = "all" | "open" | "booked" | "closed";
export function AvailabilityBoard({
  slots,
  clinicians,
  canManage,
  active,
  disabled,
  clinician,
  starts,
  ends,
  onClinician,
  onStarts,
  onEnds,
  onOpen,
  onClose,
  formatTime,
  parseWat
}: Props) {
  const [filter, setFilter] = useState<Filter>("all"),
    [closing, setClosing] = useState<Slot | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const start = parseWat(starts),
    end = parseWat(ends);
  const minutes = start && end ? (Date.parse(end) - Date.parse(start)) / 60000 : null;
  const valid =
    minutes !== null &&
    minutes >= 15 &&
    minutes <= 120 &&
    !!start &&
    Date.parse(start) > Date.now() &&
    Date.parse(start) <= Date.now() + 90 * 86400000;
  const visible = slots.filter((s) => filter === "all" || s.status === filter);
  function confirmClose() {
    if (!closing || disabled) return;
    dialog.current?.close();
    onClose(closing.slotId);
    setClosing(null);
  }
  function keep() {
    if (!disabled) {
      dialog.current?.close();
      setClosing(null);
    }
  }
  return (
    <section aria-label="Clinic appointment availability" className={styles.board}>
      <header>
        <span className={styles.kicker}>Availability · WAT</span>
        <h4>Availability schedule</h4>
        <p>
          Manage available time for approved active clinicians in this clinic. Existing bookings are
          not changed here.
        </p>
      </header>
      <div className={styles.counts} role="group" aria-label="Counts for displayed slots">
        {(["open", "booked", "closed"] as const).map((status) => (
          <div key={status}>
            <strong>{slots.filter((s) => s.status === status).length}</strong>
            <span>{status}</span>
          </div>
        ))}
      </div>
      <label className={styles.filter}>
        Filter availability
        <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
          <option value="all">All slots</option>
          <option value="open">Open</option>
          <option value="booked">Booked</option>
          <option value="closed">Closed</option>
        </select>
      </label>
      {slots.length === 0 ? (
        <p className={styles.empty}>No appointment slots.</p>
      ) : visible.length === 0 ? (
        <p className={styles.empty}>No slots match this filter.</p>
      ) : (
        <div className={styles.slots}>
          {visible.map((slot) => (
            <article key={slot.slotId} className={styles.slot}>
              <p>
                <time dateTime={slot.startAt}>{formatTime(slot.startAt)}</time> –{" "}
                <time dateTime={slot.endAt}>{formatTime(slot.endAt)}</time>
              </p>
              <p>
                Status: <strong className={styles.status}>{slot.status}</strong>
              </p>
              <p className={styles.reference}>Clinician reference: {slot.clinicianPersonId}</p>
              <p className={styles.reference}>Slot reference: {slot.slotId}</p>
              {canManage && active && slot.status === "open" && (
                <button
                  type="button"
                  disabled={disabled}
                  className={styles.secondary}
                  onClick={() => {
                    setClosing(slot);
                    dialog.current?.showModal();
                  }}
                >
                  Close open slot
                </button>
              )}
            </article>
          ))}
        </div>
      )}
      {canManage && active && (
        <form method="post" onSubmit={onOpen} className={styles.form}>
          <h5>Open new availability</h5>
          <label>
            Active clinician
            <select
              value={clinician}
              onChange={(e) => onClinician(e.target.value)}
              disabled={disabled || clinicians.length === 0}
              required
            >
              <option value="">Choose a clinician</option>
              {clinicians.map((c) => (
                <option key={c.assignmentId} value={c.personId}>
                  {c.personId}
                </option>
              ))}
            </select>
          </label>
          {clinicians.length === 0 && <p>Approve a synthetic clinician for this clinic first.</p>}
          <div className={styles.times}>
            <label>
              Slot starts (WAT)
              <input
                type="datetime-local"
                value={starts}
                onChange={(e) => onStarts(e.target.value)}
                required
                disabled={disabled}
              />
            </label>
            <label>
              Slot ends (WAT)
              <input
                type="datetime-local"
                value={ends}
                onChange={(e) => onEnds(e.target.value)}
                required
                disabled={disabled}
              />
            </label>
          </div>
          <div className={styles.preview} aria-live="polite">
            <strong>Selected availability</strong>
            {start && end ? (
              <>
                <p>
                  {formatTime(start)} – {formatTime(end)}
                </p>
                <p>
                  {minutes} minutes{!valid ? " · Check the future time and allowed duration." : ""}
                </p>
              </>
            ) : (
              <p>Choose the active clinician and WAT start/end times.</p>
            )}
          </div>
          <button
            type="submit"
            className={styles.primary}
            disabled={disabled || !clinician || !valid || clinicians.length === 0}
          >
            Open appointment slot
          </button>
          <p>
            Future 15–120 minute slot, maximum 90 days ahead. Booked appointments cannot be closed
            here. The server checks overlaps and authorization.
          </p>
        </form>
      )}
      <dialog
        className={styles.dialog}
        ref={dialog}
        aria-labelledby="close-slot-title"
        onCancel={(e) => {
          if (disabled) e.preventDefault();
          else setClosing(null);
        }}
      >
        {closing && (
          <>
            <h4 id="close-slot-title">Confirm slot closure</h4>
            <p>
              Close this open slot: {formatTime(closing.startAt)} – {formatTime(closing.endAt)}? It
              will no longer be offered for bookings.
            </p>
            <div className={styles.actions}>
              <button type="button" className={styles.secondary} disabled={disabled} onClick={keep}>
                Keep slot open
              </button>
              <button
                type="button"
                className={styles.primary}
                disabled={disabled}
                onClick={confirmClose}
              >
                Confirm closure
              </button>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
}
