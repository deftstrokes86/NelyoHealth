import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createPatientApiClient } from "@nelyohealth/api-client";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
import { OrganizationOverview } from "./organization-overview";
export const metadata = {
  title: "Organization workspace — NelyoHealth",
  robots: { index: false, follow: false }
};
export default async function Page() {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.RENDER ||
    process.env.NELYO_LOCAL_ORGANIZATION_OVERVIEW !== "1"
  )
    notFound();
  const id = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!id) redirect("/sign-in");
  const ctx = await createPatientApiClient({ baseUrl: nestApiBaseUrl(), sessionToken: id })
    .getSessionContext()
    .catch(() => null);
  if (ctx?.status === 401 || ctx?.status === 403) redirect("/sign-in?reason=session-ended");
  if (ctx?.data && (ctx.data.workspace !== "organization" || !ctx.data.activeTenantId))
    redirect(process.env.NELYO_LOCAL_WORKSPACE_SWITCH === "1" ? "/account/workspaces" : "/account");
  return <OrganizationOverview switchEnabled={process.env.NELYO_LOCAL_WORKSPACE_SWITCH === "1"} />;
}
