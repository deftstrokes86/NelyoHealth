import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createPatientApiClient } from "@nelyohealth/api-client";
import { nestApiBaseUrl } from "../../lib/api-base";
import { SESSION_COOKIE_NAME } from "../../lib/session-cookie";
import { portalNavigation } from "../../lib/portal-navigation";
import { PortalFrame, PortalUnavailable } from "./portal-frame";
import { localAccountSettingsEnabled, settingsSchema } from "../../lib/account-settings";

export async function AuthenticatedPortal({ children }: { children: ReactNode }) {
  const session = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!session) redirect("/sign-in");
  const client = createPatientApiClient({ baseUrl: nestApiBaseUrl(), sessionToken: session });
  const result = await client.getSessionContext().catch(() => null);
  if (result?.status === 401 || result?.status === 403) redirect("/sign-in?reason=session-ended");
  if (!result?.data || result.status !== 200) return <PortalUnavailable />;
  if (result.data.sessionStatus !== "active") redirect("/sign-in?reason=session-ended");
  const context = { workspace: result.data.workspace, actorRole: result.data.persona.actorRole };
  let presentation: { displayName: string; largeText: boolean; reducedMotion: boolean } | undefined;
  if (
    localAccountSettingsEnabled() &&
    context.workspace === "personal" &&
    context.actorRole === "patient"
  ) {
    try {
      const r = await fetch(nestApiBaseUrl() + "/api/session/local-account-settings", {
        headers: { "x-nelyo-session": session },
        cache: "no-store",
        signal: AbortSignal.timeout(8000)
      });
      if (r.ok) {
        const parsed = settingsSchema.safeParse((await r.json()).data);
        if (parsed.success) {
          const p = parsed.data.preferences;
          presentation = {
            displayName: p.displayName,
            largeText: p.largeText,
            reducedMotion: p.reducedMotion
          };
        }
      }
    } catch {
      /* Account presentation is optional; care remains available. */
    }
  }
  return (
    <PortalFrame
      presentation={presentation}
      nav={portalNavigation(process.env, context)}
      context={context}
      local={process.env.NELYO_DEPLOYMENT_ENV === "local" && !process.env.RENDER}
    >
      {children}
    </PortalFrame>
  );
}
