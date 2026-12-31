import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import {
  CalendarClock,
  Activity,
  Bell,
  ShieldCheck,
  ArrowUpRight,
  ClipboardList,
  Pill,
  FlaskConical,
  ArrowRightLeft,
  HeartHandshake,
  UsersRound,
  FileHeart
} from "lucide-react";
import { createPatientApiClient } from "@nelyohealth/api-client";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
import { portalNavigation } from "../../../src/lib/portal-navigation";
import { DashboardRefresh, MutationButton } from "./mutation-button";
import {
  dashboardReadState,
  upcomingAppointments,
  canPresentCancellation
} from "./dashboard-state";
import styles from "./dashboard.module.css";
export const metadata = { title: "Your health dashboard — NelyoHealth" };
export const dynamic = "force-dynamic";
const symbols = {
  intake: ClipboardList,
  pharmacy: Pill,
  diagnostics: FlaskConical,
  records: FileHeart,
  referrals: ArrowRightLeft,
  family: UsersRound,
  caregiver: HeartHandshake
} as const;
function formatWhen(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "Date unavailable"
    : d.toLocaleString("en-NG", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Africa/Lagos"
      }) + " WAT";
}
const words = (s: string) => s.replace(/[-_]/g, " ");
async function safe<T>(promise: Promise<{ status: number; data: T | null; errors: unknown[] }>) {
  return promise.catch(() => ({ status: 503, data: null, errors: [] }));
}
export default async function DashboardPage() {
  const sessionId = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) redirect("/sign-in");
  const client = createPatientApiClient({ baseUrl: nestApiBaseUrl(), sessionToken: sessionId });
  const context = await safe(client.getSessionContext());
  if (context.status === 401 || context.status === 403) redirect("/sign-in?reason=session-ended");
  if (!context.data)
    return (
      <section className={styles.page}>
        <h1>Your health dashboard</h1>
        <p role="status">
          Your account context is temporarily unavailable. Check your account or try again.
        </p>
        <Link href="/account">Your account</Link>
      </section>
    );
  const persona = context.data.persona;
  if (context.data.workspace !== "personal" || persona.actorRole !== "patient")
    redirect(
      context.data.workspace === "organization" &&
        process.env.NELYO_LOCAL_ORGANIZATION_OVERVIEW === "1" &&
        process.env.NELYO_DEPLOYMENT_ENV === "local" &&
        !process.env.RENDER
        ? "/account/organization"
        : "/account"
    );
  const [timeline, notifications, appointments, restrictions] = await Promise.all([
    safe(client.getMyTimeline({ limit: 8 })),
    safe(client.getNotifications()),
    safe(client.getMyAppointments({ limit: 8 })),
    fetch(nestApiBaseUrl() + "/api/auth/onboarding-status", {
      headers: { "x-nelyo-session": sessionId },
      cache: "no-store"
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
  ]);
  const local = process.env.NELYO_DEPLOYMENT_ENV === "local" && !process.env.RENDER;
  const appointmentState = dashboardReadState(appointments.status, appointments.data?.appointments);
  const noticeState = dashboardReadState(notifications.status, notifications.data?.notifications);
  const timelineState = dashboardReadState(timeline.status, timeline.data?.entries);
  const upcoming = upcomingAppointments(appointments.data?.appointments ?? []);
  const next = upcoming[0];
  const identityRequired = restrictions?.data?.identityReviewRequired === true;
  const paths = portalNavigation(process.env, {
    workspace: "personal",
    actorRole: "patient"
  }).filter((i) => i.group === "care" && i.href !== "/dashboard" && i.href !== "/appointments");
  return (
    <div className={styles.page}>
      <header className={styles.intro}>
        <div>
          <span className={styles.kicker}>Your connected care</span>
          <h1>Your health dashboard</h1>
          <p>Personal workspace · acting as {words(persona.actorRole)}.</p>
        </div>
        <Link className={styles.secondary} href="/account">
          <ShieldCheck size={20} aria-hidden /> Account &amp; access
        </Link>
      </header>
      {local && (
        <p className={styles.localNotice}>
          Development rehearsal only. This workspace uses fictional records; no real patient care is
          active.
        </p>
      )}
      <section className={styles.next} aria-labelledby="next-step-heading">
        <div className={styles.nextCopy}>
          <span>YOUR NEXT STEP</span>
          <h2 id="next-step-heading">
            {identityRequired
              ? "Verify your identity before booking"
              : next
                ? "Your next appointment"
                : "Make the next step clear"}
          </h2>
          <p>
            {identityRequired
              ? "You can sign in and use your account. Booking stays locked until an approved identity review is complete."
              : next
                ? words(next.appointmentType) + " · " + formatWhen(next.scheduledStart)
                : "Review the care available to your account and open your appointments when you're ready."}
          </p>
          {identityRequired &&
            portalNavigation(process.env, {
              workspace: context.data.workspace,
              actorRole: persona.actorRole
            }).some((i) => i.href === "/account/identity-review") && (
              <Link href="/account/identity-review" className={styles.nextAction} prefetch={false}>
                Open identity review <ShieldCheck size={22} aria-hidden />
              </Link>
            )}
          <Link
            href="/appointments"
            className={identityRequired ? styles.nextAlternative : styles.nextAction}
            prefetch={false}
          >
            Book an appointment or view follow-up <ArrowUpRight size={22} aria-hidden />
          </Link>
        </div>
        <div className={styles.nextVisual} aria-hidden>
          <CalendarClock size={44} />
          <span className={styles.thread}>
            <i />
            <i />
            <i />
          </span>
        </div>
      </section>
      {paths.length > 0 && (
        <section className={styles.group} aria-labelledby="care-paths">
          <header>
            <h2 id="care-paths">Your care pathways</h2>
            <p>Open the workspaces currently available to your account.</p>
          </header>
          <div className={styles.paths}>
            {paths.map((i) => {
              const Icon = symbols[i.icon as keyof typeof symbols] ?? Activity;
              return (
                <Link key={i.href} href={i.href} prefetch={false} className={styles.path}>
                  <Icon size={26} aria-hidden />
                  <strong>{i.label}</strong>
                  <ArrowUpRight size={20} aria-hidden />
                </Link>
              );
            })}
          </div>
        </section>
      )}
      <div className={styles.grid}>
        <section className={styles.card} aria-labelledby="appointments-title">
          <header>
            <CalendarClock size={26} aria-hidden />
            <h2 id="appointments-title">Appointments</h2>
          </header>
          {appointmentState === "unavailable" ? (
            <p role="status">
              Appointment information isn’t available right now. Check again in the appointments
              workspace.
            </p>
          ) : appointmentState === "empty" ? (
            <p>No appointments yet.</p>
          ) : (
            <ul className={styles.list}>
              {(appointments.data?.appointments ?? []).map((a) => (
                <li key={a.appointmentId}>
                  <div>
                    <strong>{words(a.appointmentType)}</strong>
                    <p>{formatWhen(a.scheduledStart)}</p>
                    <span className={styles.badge}>{words(a.status)}</span>
                  </div>
                  {canPresentCancellation(a) && (
                    <MutationButton
                      action={`/api/appointments/${a.appointmentId}/cancel`}
                      label="Cancel"
                      ariaLabel={
                        "Cancel " +
                        words(a.appointmentType) +
                        " appointment on " +
                        formatWhen(a.scheduledStart)
                      }
                      variant="ghost"
                      confirmMessage="Cancel this appointment? The server will check that it is still cancellable."
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
          <Link href="/appointments" prefetch={false} className={styles.inline}>
            Open appointments <ArrowUpRight size={18} aria-hidden />
          </Link>
        </section>
        <section className={styles.card} aria-labelledby="notifications-title">
          <header>
            <Bell size={26} aria-hidden />
            <h2 id="notifications-title">Notifications</h2>
          </header>
          {noticeState === "unavailable" ? (
            <p role="status">Your notification list isn’t available right now.</p>
          ) : noticeState === "empty" ? (
            <p>You’re all caught up.</p>
          ) : (
            <ul className={styles.list}>
              {(notifications.data?.notifications ?? []).map((n) => (
                <li key={n.notificationId}>
                  <div>
                    <strong>{words(n.notificationType)}</strong>
                    <span className={styles.badge}>{n.readAt ? "read" : words(n.status)}</span>
                  </div>
                  {n.status !== "read" && !n.readAt ? (
                    <MutationButton
                      action={`/api/notifications/${n.notificationId}/read`}
                      label="Mark read"
                      variant="ghost"
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {local && process.env.NELYO_LOCAL_NOTIFICATIONS_ENABLED === "1" && (
            <Link href="/notification-preferences" className={styles.inline}>
              Notification preferences <ArrowUpRight size={18} aria-hidden />
            </Link>
          )}
        </section>
        <section className={styles.timeline} aria-labelledby="activity-title">
          <header>
            <Activity size={28} aria-hidden />
            <h2 id="activity-title">Recent activity</h2>
          </header>
          {timelineState === "unavailable" ? (
            <p role="status">Your recent activity isn’t available right now.</p>
          ) : timelineState === "empty" ? (
            <p>Nothing recorded yet.</p>
          ) : (
            <ol className={styles.entries}>
              {(timeline.data?.entries ?? []).map((e) => (
                <li key={e.entryId}>
                  <span className={styles.bullet} />
                  <div>
                    <strong>{words(e.entryType)}</strong>
                    <p>{formatWhen(e.occurredAt)}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
      <DashboardRefresh />
    </div>
  );
}
