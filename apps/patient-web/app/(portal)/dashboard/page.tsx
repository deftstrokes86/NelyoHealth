import { LocalWorkspaceLink } from "../local-workspace-link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import { CalendarClock, Activity, Bell, ShieldCheck } from "lucide-react";
import { Card } from "@nelyohealth/ui-foundation";
import { createPatientApiClient } from "@nelyohealth/api-client";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
import { MutationButton } from "./mutation-button";

export const metadata = { title: "Your health dashboard — NelyoHealth" };
export const dynamic = "force-dynamic";

function formatWhen(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString("en-NG", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Africa/Lagos"
      }) + " WAT";
}

/**
 * Patient dashboard (roadmap M7.1). A thin, reads-first shell over the M7 API,
 * entirely through the typed client. It holds NO authorization logic: it renders
 * what the API returns, and because denied and not-found are the same uniform 404,
 * the UI treats them identically (as empty/absent) by construction. Only a 401 on
 * the identity read is actionable — it redirects to sign-in.
 */
export default async function DashboardPage(): Promise<React.JSX.Element> {
  const sessionId = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    redirect("/sign-in");
  }

  const client = createPatientApiClient({ baseUrl: nestApiBaseUrl(), sessionToken: sessionId });

  const context = await client.getSessionContext();
  if (context.status === 401 || !context.data) {
    redirect("/sign-in");
  }
  const [timeline, notifications, appointments] = await Promise.all([
    client.getMyTimeline({ limit: 8 }),
    client.getNotifications(),
    client.getMyAppointments({ limit: 8 })
  ]);

  const restrictions = await fetch(`${nestApiBaseUrl()}/api/auth/onboarding-status`, {
    headers: { "x-nelyo-session": sessionId },
    cache: "no-store"
  })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null);
  const persona = context.data.persona;

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 px-6 py-12">
      <header className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ShieldCheck size={22} strokeWidth={1.9} aria-hidden />
          </span>
          <div>
            <h1 className="text-h4 font-semibold text-foreground">Your health dashboard</h1>
            <p className="text-body-sm capitalize text-muted-foreground">
              {context.data.workspace} workspace · acting as {persona.actorRole}
            </p>
          </div>
        </div>
        <form action="/api/auth/sign-out" method="post">
          <button type="submit" className="nh-button nh-button--secondary text-body-sm">
            Sign out
          </button>
        </form>
      </header>
      <LocalWorkspaceLink screen="dashboard" />
      {process.env.NELYO_DEPLOYMENT_ENV === "local" &&
        process.env.NELYO_LOCAL_CARE_COORDINATION === "1" &&
        !process.env.RENDER && (
          <Link href="/care-coordination">Fictional caregiver coordination</Link>
        )}
      {process.env.NELYO_DEPLOYMENT_ENV === "local" &&
        process.env.NELYO_LOCAL_CLINICAL_RECORDS === "1" &&
        !process.env.RENDER && (
          <Link href="/clinical-records">Fictional care history and visit conversation</Link>
        )}
      {process.env.NELYO_DEPLOYMENT_ENV === "local" &&
        process.env.NELYO_LOCAL_FAMILY_FUNDING === "1" &&
        !process.env.RENDER && (
          <Link href="/family-funding">Fictional family funding and invitations</Link>
        )}
      {process.env.NELYO_DEPLOYMENT_ENV === "local" &&
        process.env.NELYO_LOCAL_REFERRALS === "1" &&
        !process.env.RENDER && <Link href="/referrals">View fictional referral status</Link>}
      {process.env.NELYO_DEPLOYMENT_ENV === "local" && process.env.NELYO_LOCAL_PHARMACY === "1" && (
        <Link href="/pharmacy">Explore fictional pharmacy fulfilment</Link>
      )}

      {process.env.NELYO_DEPLOYMENT_ENV === "local" &&
        process.env.NELYO_LOCAL_DIAGNOSTICS === "1" && (
          <Link href="/diagnostics">Laboratory and diagnostic rehearsal</Link>
        )}
      {restrictions?.data?.identityReviewRequired === true && (
        <section aria-label="Identity verification required" className="rounded border p-4">
          <h2 className="font-semibold">Verify your identity before booking</h2>
          <p>
            You can sign in and use your account. Booking stays locked until an approved identity
            review is complete.
          </p>
        </section>
      )}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        {/* Appointment overview and the booking / follow-up workflow. */}
        <Card tone="raised" padding="lg" className="flex flex-col gap-4">
          <div className="flex items-center gap-2 text-foreground">
            <CalendarClock size={18} strokeWidth={1.9} aria-hidden />
            <h2 className="text-body font-semibold">Appointments</h2>
          </div>
          <Link href="/appointments" prefetch={false} className="self-start underline">
            Book an appointment or view follow-up
          </Link>
          {appointments.data && appointments.data.appointments.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {appointments.data.appointments.map((appointment) => (
                <li
                  key={appointment.appointmentId}
                  className="flex items-center justify-between gap-3 border-b border-border pb-3 last:border-0 last:pb-0"
                >
                  <div>
                    <p className="text-body-sm font-medium capitalize text-foreground">
                      {appointment.appointmentType} · {appointment.status}
                    </p>
                    <p className="text-caption text-muted-foreground">
                      {formatWhen(appointment.scheduledStart)}
                    </p>
                  </div>
                  {appointment.status !== "cancelled" && appointment.status !== "completed" ? (
                    <MutationButton
                      action={`/api/appointments/${appointment.appointmentId}/cancel`}
                      label="Cancel"
                      variant="ghost"
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body-sm text-muted-foreground">No appointments yet.</p>
          )}
        </Card>

        {/* Notification inbox (list + mark read). */}
        <Card tone="raised" padding="lg" className="flex flex-col gap-4">
          <div className="flex items-center gap-2 text-foreground">
            <Bell size={18} strokeWidth={1.9} aria-hidden />
            <h2 className="text-body font-semibold">Notifications</h2>
          </div>
          {notifications.data && notifications.data.notifications.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {notifications.data.notifications.map((notification) => (
                <li
                  key={notification.notificationId}
                  className="flex items-center justify-between gap-3 border-b border-border pb-3 last:border-0 last:pb-0"
                >
                  <div>
                    <p className="text-body-sm font-medium text-foreground">
                      {notification.notificationType}
                    </p>
                    <p className="text-caption capitalize text-muted-foreground">
                      {notification.status}
                    </p>
                  </div>
                  {notification.status !== "read" && !notification.readAt ? (
                    <MutationButton
                      action={`/api/notifications/${notification.notificationId}/read`}
                      label="Mark read"
                      variant="ghost"
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body-sm text-muted-foreground">You're all caught up.</p>
          )}
        </Card>

        {/* Recent timeline (read-only). */}
        <Card tone="raised" padding="lg" className="flex flex-col gap-4 md:col-span-2">
          <div className="flex items-center gap-2 text-foreground">
            <Activity size={18} strokeWidth={1.9} aria-hidden />
            <h2 className="text-body font-semibold">Recent activity</h2>
          </div>
          {timeline.data && timeline.data.entries.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {timeline.data.entries.map((entry) => (
                <li key={entry.entryId} className="flex items-center justify-between gap-3">
                  <span className="text-body-sm capitalize text-foreground">
                    {entry.entryType.replace(/-/g, " ")}
                  </span>
                  <span className="text-caption text-muted-foreground">
                    {formatWhen(entry.occurredAt)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body-sm text-muted-foreground">Nothing recorded yet.</p>
          )}
        </Card>
      </div>
    </div>
  );
}
