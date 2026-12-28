import { LocalWorkspaceLink } from "../local-workspace-link";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Card, LocalVideoPanel } from "@nelyohealth/ui-foundation";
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
    <li className="flex flex-col gap-3 rounded border border-border p-4">
      <div>
        <p className="font-semibold">
          <time dateTime={appointment.startsAt}>{slotTime(appointment.startsAt)}</time>
        </p>
        <p className="text-muted-foreground">
          {Object.hasOwn(statusLabel, appointment.status)
            ? statusLabel[appointment.status]
            : "Status unavailable"}
        </p>
        <p className="break-all text-caption text-muted-foreground">
          Reference: {appointment.appointmentId}
        </p>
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
        <div className="flex flex-col gap-3 border-t border-border pt-3">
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
    redirect("/sign-in");
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 px-6 py-12">
      <header>
        <Link href="/dashboard" className="mb-4 inline-block underline">
          Back to your dashboard
        </Link>
        <h1 className="text-h4 font-semibold text-foreground">Your appointments</h1>
        <p className="text-muted-foreground">
          Book a consultation and see follow-up shared by your clinician.
        </p>
      </header>
      <LocalWorkspaceLink screen="availability" />

      <Card tone="raised" padding="lg" className="flex flex-col gap-4">
        <h2 className="text-body font-semibold">Book a consultation</h2>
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
            <Link href="/care-intake">Open profile and intake</Link>
            <p>
              <Link href="/emergency">Emergency guidance is always available</Link>.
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
      </Card>

      <Card tone="raised" padding="lg" className="flex flex-col gap-4">
        <h2 className="text-body font-semibold">Your booked appointments and follow-up</h2>
        {appointments.status === "ok" ? (
          appointments.data.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {appointments.data.map((appointment) => (
                <PatientAppointment key={appointment.appointmentId} appointment={appointment} />
              ))}
            </ul>
          ) : (
            <p>No appointments booked yet.</p>
          )
        ) : appointments.status === "restricted" ? (
          <p>Appointments aren’t available for this account.</p>
        ) : (
          <p role="status">We couldn’t load your appointments. Refresh this page to try again.</p>
        )}
      </Card>
    </div>
  );
}
