import { PatientMfaSettings } from "./patient-mfa-settings";
import { LocalWorkspaceLink } from "../(portal)/local-workspace-link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { Card } from "@nelyohealth/ui-foundation";
import { marketingContentById } from "@nelyohealth/content-registry";
import { createPatientApiClient } from "@nelyohealth/api-client";
import { nestApiBaseUrl } from "../../src/lib/api-base";
import { SESSION_COOKIE_NAME } from "../../src/lib/session-cookie";

export const metadata = { title: "Your account — NelyoHealth" };

// Server Component: useContent()'s React Context isn't available here, so
// copy is read directly from the registry map (the same pattern layout.tsx
// already uses for non-hook lookups).
const content = (id: string) => marketingContentById.get(id) ?? { title: id, body: "" };

/**
 * Minimal, real authenticated landing page — exercises the full
 * Authenticate -> Resolve ActingContext -> Authorize -> Execute pipeline
 * (M2.2/M2.3) by calling the protected GET /api/session/context endpoint.
 * Deliberately thin: no patient-portal app shell exists yet.
 */
export default async function AccountPage() {
  const cookieStore = await cookies();
  const sessionId = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) {
    redirect("/sign-in");
  }

  // Reads go through the typed client, never a raw fetch (ADR-0014).
  const client = createPatientApiClient({ baseUrl: nestApiBaseUrl(), sessionToken: sessionId });
  const result = await client.getSessionContext().catch(() => null);
  if (result?.status === 401 || result?.status === 403) redirect("/sign-in?reason=session-ended");
  if (!result?.data)
    return (
      <section>
        <h1>Account access unavailable</h1>
        <p role="status">We couldn’t verify your account. No private information is shown.</p>
        <a href="/account">Refresh account</a>
      </section>
    );
  const context = result.data;

  const welcomeHeadline = content("account.welcome.headline");
  const welcomeBody = content("account.welcome.body");
  const fieldWorkspace = content("account.field.workspace");
  const fieldActingAs = content("account.field.acting-as");

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 px-6 py-16">
      <LocalWorkspaceLink screen="account" />
      <Card tone="raised" padding="lg" className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ShieldCheck size={22} strokeWidth={1.9} aria-hidden />
          </span>
          <div>
            <h1 className="text-h4 font-semibold text-foreground">{welcomeHeadline.title}</h1>
            <p className="text-body-sm text-muted-foreground">{welcomeBody.title}</p>
          </div>
        </div>
        <dl className="grid grid-cols-1 gap-3 text-body-sm sm:grid-cols-2">
          <div>
            <dt className="text-caption uppercase text-muted-foreground">{fieldWorkspace.title}</dt>
            <dd className="capitalize text-foreground">{context.workspace}</dd>
          </div>
          <div>
            <dt className="text-caption uppercase text-muted-foreground">{fieldActingAs.title}</dt>
            <dd className="capitalize text-foreground">{context.persona.actorRole}</dd>
          </div>
        </dl>
      </Card>
      {context.workspace === "personal" &&
        process.env.NELYO_DEPLOYMENT_ENV === "local" &&
        !process.env.RENDER &&
        process.env.NELYO_LOCAL_PATIENT_MFA === "1" && <PatientMfaSettings />}
      {context.workspace === "personal" &&
        context.persona.actorRole === "patient" &&
        process.env.NELYO_DEPLOYMENT_ENV === "local" &&
        !process.env.RENDER &&
        process.env.NELYO_LOCAL_ACCOUNT_SETTINGS === "1" && (
          <a className="nh-button nh-button--secondary" href="/account/settings">
            Account settings
          </a>
        )}
      {context.workspace === "personal" && process.env.NELYO_DEPLOYMENT_ENV === "local" && (
        <>
          {!process.env.RENDER &&
            context.persona.actorRole === "patient" &&
            process.env.NELYO_LOCAL_PATIENT_INTAKE === "1" && (
              <a href="/care-intake#profile" className="nh-button nh-button--secondary">
                Open care profile
              </a>
            )}
          {process.env.NELYO_LOCAL_PATIENT_SUPPORT === "1" && (
            <a href="/account/support">{content("account.link.support").title}</a>
          )}
          {process.env.NELYO_LOCAL_NOTIFICATIONS_ENABLED === "1" && (
            <a href="/notification-preferences">{content("account.link.notifications").title}</a>
          )}
          {process.env.NELYO_LOCAL_SYNTHETIC_CLINICIAN_ONBOARDING === "1" && (
            <a href="/clinician-onboarding">
              {content("account.link.clinician-application").title}
            </a>
          )}
        </>
      )}
    </div>
  );
}
