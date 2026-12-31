import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createPatientApiClient } from "@nelyohealth/api-client";
import { nestApiBaseUrl } from "../../lib/api-base";
import { SESSION_COOKIE_NAME } from "../../lib/session-cookie";
import { portalNavigation } from "../../lib/portal-navigation";
import { PortalFrame, PortalUnavailable } from "./portal-frame";

export async function AuthenticatedPortal({ children }: { children: ReactNode }) {
  const session = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!session) redirect("/sign-in");
  const client = createPatientApiClient({ baseUrl: nestApiBaseUrl(), sessionToken: session });
  const result = await client.getSessionContext().catch(() => null);
  if (result?.status === 401 || result?.status === 403) redirect("/sign-in?reason=session-ended");
  if (!result?.data || result.status !== 200) return <PortalUnavailable />;
  if (result.data.sessionStatus !== "active") redirect("/sign-in?reason=session-ended");
  const context = { workspace: result.data.workspace, actorRole: result.data.persona.actorRole };
  return (
    <PortalFrame
      nav={portalNavigation(process.env, context)}
      context={context}
      local={process.env.NELYO_DEPLOYMENT_ENV === "local" && !process.env.RENDER}
    >
      {children}
    </PortalFrame>
  );
}
