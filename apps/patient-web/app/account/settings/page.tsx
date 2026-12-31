import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createPatientApiClient } from "@nelyohealth/api-client";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
import { localAccountSettingsEnabled } from "../../../src/lib/account-settings";
import { SettingsClient } from "./settings-client";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Account settings — NelyoHealth",
  robots: { index: false, follow: false }
};
export default async function SettingsPage() {
  if (!localAccountSettingsEnabled()) redirect("/account");
  const id = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!id) redirect("/sign-in");
  const r = await createPatientApiClient({ baseUrl: nestApiBaseUrl(), sessionToken: id })
    .getSessionContext()
    .catch(() => null);
  if (r?.status === 401 || r?.status === 403) redirect("/sign-in?reason=session-ended");
  if (r?.data && (r.data.workspace !== "personal" || r.data.persona.actorRole !== "patient"))
    redirect("/account");
  return <SettingsClient />;
}
