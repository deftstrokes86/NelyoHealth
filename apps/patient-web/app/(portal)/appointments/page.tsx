import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LocalVideoPanel } from "@nelyohealth/ui-foundation";
import {
  readCareAppointments,
  readCareSlots,
  type CareAppointment
} from "../../../src/lib/care-journey";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
import { IdentityReview } from "./identity-review";
import { BookingForm } from "./booking-form";
import { ConsultationConsent } from "./consultation-consent";
import { AppointmentOperations } from "./appointment-operations";
import { CalendarDays, Clock3, ArrowRight } from "lucide-react";
import { groupAppointments } from "./appointment-groups";
import styles from "./appointments.module.css";

export const metadata = {
  title: "Your appointments — NelyoHealth",
  robots: { index: false, follow: false }
};
export const dynamic = "force-dynamic";

const clinicTime = new Intl.DateTimeFormat("en-NG", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Lagos"
});

function slotTime(start: string): string {
  return `${clinicTime.format(new Date(start))} WAT`;
}

const statusLabel: Record<string, string> = {
  requested: "Requested",
  booked: "Booked",
  confirmed: "Confirmed",
  scheduled: "Scheduled",
  "checked-in": "Visit in progress",
  "in-progress": "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
  "no-show": "Not attended",
  signed: "Visit note signed",
  released: "Summary shared"
};

function PatientAppointment({ appointment }: { appointment: CareAppointment }): React.JSX.Element {
  const released =
    appointment.visitStatus === "released" &&
    Boolean(appointment.patientSummary || appointment.nextSteps);
  return (
    <li className={styles.appointment}>
      <div>
        <p className={styles.when}>
          <time dateTime={appointment.startsAt}>{slotTime(appointment.startsAt)}</time>
        </p>
        <p className={styles.badge}>
          {Object.hasOwn(statusLabel, appointment.status)
            ? statusLabel[appointment.status]
            : "Status unavailable"}
        </p>
        <p className={styles.reference}>Reference: {appointment.appointmentId}</p>
      </div>
      {process.env.NELYO_DEPLOYMENT_ENV === "local" &&
        process.env.NELYO_LOCAL_SYNTHETIC_VIDEO === "1" &&
        !process.env.RENDER &&
        appointment.status === "checked-in" && (
          <LocalVideoPanel appointmentId={appointment.appointmentId} side="patient" />
        )}
      {process.env.NELYO_DEPLOYMENT_ENV === "local" &&
        !process.env.RENDER &&
        (appointment.status === "confirmed" || appointment.status === "requested") &&
        Date.parse(appointment.startsAt) > Date.now() && (
          <AppointmentOperations appointmentId={appointment.appointmentId} />
        )}
      {released ? (
        <div className={styles.followup}>
          {appointment.patientSummary && (
            <div>
              <h3 className="font-semibold">Visit summary</h3>
              <p className="whitespace-pre-wrap break-words">{appointment.patientSummary}</p>
            </div>
          )}
          {appointment.nextSteps && (
            <div>
              <h3 className="font-semibold">Next steps</h3>
              <p className="whitespace-pre-wrap break-words">{appointment.nextSteps}</p>
            </div>
          )}
        </div>
      ) : appointment.status === "completed" ||
        appointment.visitStatus === "completed" ||
        appointment.visitStatus === "signed" ? (
        <p className="text-muted-foreground">Your clinician hasn’t shared a visit summary yet.</p>
      ) : null}
    </li>
  );
}

export default async function AppointmentsPage(): Promise<React.JSX.Element> {
  const sessionId = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) redirect("/sign-in");

  const [slots, appointments] = await Promise.all([
    readCareSlots(sessionId),
    readCareAppointments(sessionId)
  ]);
  if (slots.status === "unauthenticated" || appointments.status === "unauthenticated") {
    redirect("/sign-in?reason=session-ended");
  }

  const grouped = appointments.status === "ok" ? groupAppointments(appointments.data) : null;
  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <span>YOUR CARE · APPOINTMENTS</span>
        <h1>Your appointments</h1>
        <p>
          Choose a consultation time, manage your bookings, and see follow-up your clinician has
          actually released.
        </p>
        <div className={styles.heroLinks}>
          <Link href="/dashboard">Back to your dashboard</Link>
          <a href="/appointments">Refresh appointments</a>
          <a href="#book-consultation">
            Find available times <ArrowRight size={18} aria-hidden />
          </a>
        </div>
      </header>
      <section className={styles.card} id="book-consultation" aria-labelledby="book-title">
        <header className={styles.title}>
          <CalendarDays size={26} aria-hidden />
          <div>
            <h2 id="book-title">Book a consultation</h2>
            <p>Only currently available times from your authorized care context are shown.</p>
          </div>
        </header>
        {slots.status === "ok" ? (
          <>
            {process.env.NELYO_DEPLOYMENT_ENV === "local" &&
              process.env.NELYO_LOCAL_SYNTHETIC_ID_REVIEW === "1" &&
              !process.env.RENDER && <ConsultationConsent />}
            <BookingForm
              slots={slots.data.map((slot) => ({
                slotId: slot.slotId,
                label: slotTime(slot.startsAt)
              }))}
            />
          </>
        ) : slots.status === "intake-required" ? (
          <div>
            <p>
              Complete your local profile and intake, then await assigned clinician review before
              routine booking.
            </p>
            <Link className={styles.secondary} href="/care-intake">
              Open profile and intake
            </Link>
            <p>
              <Link className={styles.emergency} href="/emergency">
                Emergency guidance is always available
              </Link>
              .
            </p>
          </div>
        ) : slots.status === "restricted" ? (
          process.env.NELYO_DEPLOYMENT_ENV === "local" &&
          process.env.NELYO_LOCAL_SYNTHETIC_ID_REVIEW === "1" &&
          !process.env.RENDER ? (
            <IdentityReview />
          ) : (
            <p>Booking is unavailable until an approved identity review is complete.</p>
          )
        ) : (
          <p role="status">We couldn’t load consultation times. Refresh this page to try again.</p>
        )}
      </section>
      <section className={styles.card} aria-labelledby="appointments-title">
        <header className={styles.title}>
          <Clock3 size={26} aria-hidden />
          <div>
            <h2 id="appointments-title">Your booked appointments and follow-up</h2>
            <p>Current requests and previous visits, including only released follow-up.</p>
          </div>
        </header>
        {grouped ? (
          appointments.status === "ok" && appointments.data.length > 0 ? (
            <>
              <section aria-label="Current appointments" className={styles.group}>
                <h3>Current appointments</h3>
                {grouped.current.length ? (
                  <ul>
                    {grouped.current.map((a) => (
                      <PatientAppointment key={a.appointmentId} appointment={a} />
                    ))}
                  </ul>
                ) : (
                  <p>No current appointments.</p>
                )}
              </section>
              <section aria-label="Appointment history" className={styles.group}>
                <h3>Appointment history</h3>
                {grouped.history.length ? (
                  <ul>
                    {grouped.history.map((a) => (
                      <PatientAppointment key={a.appointmentId} appointment={a} />
                    ))}
                  </ul>
                ) : (
                  <p>No past appointments to show.</p>
                )}
              </section>
            </>
          ) : (
            <p>No appointments booked yet.</p>
          )
        ) : appointments.status === "restricted" ? (
          <p>Appointments aren’t available for this account.</p>
        ) : (
          <p role="status">We couldn’t load your appointments. Refresh this page to try again.</p>
        )}
      </section>
    </div>
  );
}
