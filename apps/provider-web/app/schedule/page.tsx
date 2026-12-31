import { DiagnosticAction } from "./diagnostic-action";
import { PrescriptionAction } from "./prescription-action";
import { LocalVideoPanel } from "@nelyohealth/ui-foundation";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  clinicianMfaEnabled,
  clinicianSessionAccess,
  providerApi,
  providerSessionCookie,
  readAppointments
} from "../../src/lib/portal";
import { VisitActions } from "./visit-actions";
import { NoShowAction } from "./no-show-action";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Clinician schedule | NelyoHealth",
  robots: { index: false, follow: false }
};

const dayAndTime = new Intl.DateTimeFormat("en-NG", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Lagos"
});

const endTime = new Intl.DateTimeFormat("en-NG", {
  timeStyle: "short",
  timeZone: "Africa/Lagos"
});

const labels: Readonly<Record<string, string>> = {
  scheduled: "Scheduled",
  confirmed: "Confirmed",
  "checked-in": "Checked in",
  "in-progress": "Visit in progress",
  completed: "Completed",
  cancelled: "Cancelled",
  "no-show": "No show"
};

export default async function ClinicianSchedulePage() {
  const session = (await cookies()).get(providerSessionCookie)?.value;
  if (!session) redirect("/sign-in");

  const access = clinicianMfaEnabled() ? await clinicianSessionAccess(session, true) : "allowed";
  if (access === "expired" || access === "denied") redirect("/sign-in");
  const response =
    access === "allowed"
      ? await providerApi("/api/care-journey/clinician/appointments", session)
      : null;
  if (response?.status === 401) redirect("/sign-in");
  const accessDenied = response?.status === 403 || response?.status === 404;
  const rows = response?.ok ? readAppointments(await response.json().catch(() => null)) : null;
  const reviewAccess =
    access === "allowed" &&
    process.env.NELYO_DEPLOYMENT_ENV === "local" &&
    process.env.NELYO_LOCAL_SYNTHETIC_ID_REVIEW === "1" &&
    !process.env.RENDER
      ? await providerApi("/api/local-identity-review/reviewer", session)
      : null;
  const intakeAccess =
    access === "allowed" &&
    process.env.NELYO_DEPLOYMENT_ENV === "local" &&
    process.env.NELYO_LOCAL_PATIENT_INTAKE === "1" &&
    !process.env.RENDER
      ? await providerApi("/api/local-patient-intake/reviewer", session)
      : null;

  return (
    <main className="nh-shell provider-schedule">
      <header className="nh-surface nh-surface--raised provider-panel provider-header">
        <div>
          <p className="provider-eyebrow">NelyoHealth · Clinician portal</p>
          <h1>Clinician schedule</h1>
          <p>Only appointments assigned to you appear here. All times are WAT.</p>
          {process.env.NELYO_DEPLOYMENT_ENV === "local" &&
            process.env.NELYO_LOCAL_CLINICAL_RECORDS === "1" &&
            !process.env.RENDER && (
              <Link href="/clinical-records">Fictional clinical release and messaging</Link>
            )}
          {process.env.NELYO_DEPLOYMENT_ENV === "local" &&
            process.env.NELYO_LOCAL_REFERRALS === "1" &&
            !process.env.RENDER && (
              <Link href="/referrals">Synthetic referral and acute follow-up</Link>
            )}
          {intakeAccess?.ok && <Link href="/intake-review">Synthetic intake review</Link>}
          {reviewAccess?.ok && <Link href="/identity-review">Synthetic identity review</Link>}
        </div>
        <form action="/api/auth/sign-out" method="post">
          <button type="submit" className="nh-button nh-button--secondary">
            Sign out
          </button>
        </form>
      </header>
      <section aria-labelledby="appointment-list-title">
        <h2 id="appointment-list-title">Your appointments</h2>
        <p>
          <a className="nh-button nh-button--secondary" href="/schedule">
            Refresh schedule
          </a>
        </p>
        <noscript>Enable JavaScript to document a visit.</noscript>
        {accessDenied ? (
          <p role="alert" className="nh-alert nh-alert--warning">
            You don’t have access to this clinician schedule.
          </p>
        ) : !rows ? (
          <div role="alert" className="nh-alert nh-alert--danger">
            <p>We couldn’t load your schedule. No appointment data is shown.</p>
            <Link href="/schedule" prefetch={false}>
              Try again
            </Link>
          </div>
        ) : rows.length === 0 ? (
          <p className="nh-surface nh-surface--plain">No appointments are assigned to you yet.</p>
        ) : (
          <ul className="provider-appointments">
            {rows.map((row) => {
              const visitStatus = row.visitStatus ?? row.status;
              const canStart =
                (row.visitStatus === undefined || row.visitStatus === "scheduled") &&
                ["confirmed", "scheduled", "checked-in"].includes(row.status);
              const isComplete = visitStatus === "completed";
              const canComplete = visitStatus === "in-progress" && row.status !== "cancelled";
              return (
                <li key={row.appointmentId}>
                  <article className="nh-surface nh-surface--raised provider-panel">
                    <header className="provider-header">
                      <div>
                        <h3>Appointment</h3>
                        <p>
                          <time dateTime={row.startsAt}>
                            {dayAndTime.format(new Date(row.startsAt))}
                          </time>
                          {" – "}
                          <time dateTime={row.endsAt}>{endTime.format(new Date(row.endsAt))}</time>
                          {" WAT"}
                        </p>
                      </div>
                      <p className="provider-status">
                        {labels[visitStatus] ?? "Status unavailable"}
                      </p>
                    </header>
                    <p className="provider-reference">
                      Reference: <code>{row.appointmentId}</code>
                    </p>
                    {process.env.NELYO_DEPLOYMENT_ENV === "local" &&
                      process.env.NELYO_LOCAL_SYNTHETIC_VIDEO === "1" &&
                      !process.env.RENDER &&
                      canComplete && (
                        <LocalVideoPanel appointmentId={row.appointmentId} side="clinician" />
                      )}
                    {process.env.NELYO_DEPLOYMENT_ENV === "local" &&
                      process.env.NELYO_LOCAL_PHARMACY === "1" &&
                      !process.env.RENDER &&
                      canComplete && <PrescriptionAction appointmentId={row.appointmentId} />}
                    {process.env.NELYO_DEPLOYMENT_ENV === "local" &&
                      process.env.NELYO_LOCAL_DIAGNOSTICS === "1" &&
                      !process.env.RENDER &&
                      canComplete && <DiagnosticAction appointmentId={row.appointmentId} />}
                    {process.env.NELYO_DEPLOYMENT_ENV === "local" &&
                      process.env.NELYO_LOCAL_REFERRALS === "1" &&
                      !process.env.RENDER &&
                      canComplete && (
                        <Link href={"/referrals?appointment=" + row.appointmentId}>
                          Issue a fictional referral
                        </Link>
                      )}
                    <VisitActions
                      appointmentId={row.appointmentId}
                      canStart={canStart}
                      canComplete={canComplete}
                    />
                    {process.env.NELYO_DEPLOYMENT_ENV === "local" &&
                      !process.env.RENDER &&
                      clinicianMfaEnabled() &&
                      row.status === "confirmed" &&
                      row.visitStatus === undefined &&
                      Date.parse(row.endsAt) <= Date.now() && (
                        <NoShowAction appointmentId={row.appointmentId} />
                      )}
                    {isComplete && row.visitStatus === "completed" && (
                      <p className="provider-completed">
                        Visit signed. The approved summary and next steps are available in the
                        patient portal.
                      </p>
                    )}
                  </article>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}
