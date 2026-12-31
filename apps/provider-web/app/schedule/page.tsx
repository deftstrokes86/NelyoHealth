import { DiagnosticAction } from "./diagnostic-action";
import { PrescriptionAction } from "./prescription-action";
import { LocalVideoPanel, ProfessionalAccountPreferences } from "@nelyohealth/ui-foundation";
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
import styles from "./schedule.module.css";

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
  if (access === "expired" || access === "denied") redirect("/sign-in?reason=session-ended");
  const local = process.env.NELYO_DEPLOYMENT_ENV === "local" && !process.env.RENDER;
  const allowed = (flag: string, path: string) =>
    access === "allowed" && local && process.env[flag] === "1"
      ? providerApi(path, session)
      : Promise.resolve(null);
  const [response, reviewAccess, intakeAccess, recordsAccess, referralsAccess] = await Promise.all([
    access === "allowed"
      ? providerApi("/api/care-journey/clinician/appointments", session)
      : Promise.resolve(null),
    allowed("NELYO_LOCAL_SYNTHETIC_ID_REVIEW", "/api/local-identity-review/reviewer"),
    allowed("NELYO_LOCAL_PATIENT_INTAKE", "/api/local-patient-intake/reviewer"),
    allowed("NELYO_LOCAL_CLINICAL_RECORDS", "/api/local-clinical-records/clinician"),
    allowed("NELYO_LOCAL_REFERRALS", "/api/local-referrals")
  ]);
  if (response?.status === 401) redirect("/sign-in?reason=session-ended");
  const accessDenied = response?.status === 403 || response?.status === 404;
  const rows = response?.ok ? readAppointments(await response.json().catch(() => null)) : null;
  const terminal = (r: NonNullable<typeof rows>[number]) =>
    ["completed", "cancelled", "no-show"].includes(r.status) || r.visitStatus === "completed";
  const current =
    rows
      ?.filter((r) => !terminal(r))
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)) ?? [];
  const history =
    rows?.filter(terminal).sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt)) ?? [];
  const groups = [
    {
      name: "Current assigned appointments",
      items: current,
      empty: "No current assigned appointments."
    },
    { name: "Visit history", items: history, empty: "No completed or closed appointments." }
  ];
  const links = [
    ...(recordsAccess?.ok
      ? [{ href: "/clinical-records", label: "Fictional clinical release and messaging" }]
      : []),
    ...(referralsAccess?.ok
      ? [{ href: "/referrals", label: "Synthetic referral and acute follow-up" }]
      : []),
    ...(intakeAccess?.ok ? [{ href: "/intake-review", label: "Synthetic intake review" }] : []),
    ...(reviewAccess?.ok ? [{ href: "/identity-review", label: "Synthetic identity review" }] : [])
  ];

  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <div>
          <p className={styles.kicker}>NELYOHEALTH · CLINICIAN WORKSPACE</p>
          <h1>Clinician schedule</h1>
          <p>
            Only appointments assigned to you appear here. Prepare for your next visit and review
            the history of completed care. All times are WAT.
          </p>
        </div>
        <form action="/api/auth/sign-out" method="post">
          <button type="submit">Sign out</button>
        </form>
        {access === "allowed" && process.env.NELYO_LOCAL_ACCOUNT_SETTINGS === "1" && (
          <ProfessionalAccountPreferences endpoint="/api/staff-settings?workspace=clinician" />
        )}
        {links.length > 0 && (
          <nav aria-label="Available clinical workspaces" className={styles.links}>
            {links.map((item) => (
              <Link href={item.href} key={item.href}>
                {item.label}
              </Link>
            ))}
          </nav>
        )}
      </header>
      {rows && (
        <ul className={styles.summary} aria-label="Actual assigned appointment totals">
          <li>
            <strong>{current.length}</strong>
            <span>Current assigned appointments</span>
          </li>
          <li>
            <strong>{history.length}</strong>
            <span>Completed or closed appointments</span>
          </li>
        </ul>
      )}
      <section className={styles.schedule} aria-labelledby="appointment-list-title">
        <header className={styles.sectionHeader}>
          <h2 id="appointment-list-title">Your appointments</h2>
          <a className={styles.refresh} href="/schedule">
            Refresh schedule
          </a>
        </header>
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
          groups.map((group) => (
            <section key={group.name} className={styles.group} aria-label={group.name}>
              <h3>{group.name}</h3>
              {group.items.length === 0 ? (
                <p className={styles.empty}>{group.empty}</p>
              ) : (
                <ul>
                  {group.items.map((row) => {
                    const visitStatus = row.visitStatus ?? row.status;
                    const canStart =
                      (row.visitStatus === undefined || row.visitStatus === "scheduled") &&
                      ["confirmed", "scheduled", "checked-in"].includes(row.status);
                    const isComplete = visitStatus === "completed";
                    const canComplete = visitStatus === "in-progress" && row.status !== "cancelled";
                    return (
                      <li key={row.appointmentId}>
                        <article className={styles.visit}>
                          <header className={styles.visitHeader}>
                            <div>
                              <h4>Appointment</h4>
                              <p>
                                <time dateTime={row.startsAt}>
                                  {dayAndTime.format(new Date(row.startsAt))}
                                </time>
                                {" – "}
                                <time dateTime={row.endsAt}>
                                  {endTime.format(new Date(row.endsAt))}
                                </time>
                                {" WAT"}
                              </p>
                            </div>
                            <p className={styles.status}>
                              {labels[visitStatus] ?? "Status unavailable"}
                            </p>
                          </header>
                          <p className={styles.ref}>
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
                            referralsAccess?.ok &&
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
          ))
        )}
      </section>
    </main>
  );
}
