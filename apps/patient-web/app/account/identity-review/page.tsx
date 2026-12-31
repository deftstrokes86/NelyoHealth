import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createPatientApiClient } from "@nelyohealth/api-client";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
import { IdentityReview } from "../../(portal)/appointments/identity-review";
export const metadata = {
  title: "Identity review — NelyoHealth",
  robots: { index: false, follow: false }
};
export default async function Page() {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.RENDER ||
    process.env.NELYO_LOCAL_SYNTHETIC_ID_REVIEW !== "1"
  )
    redirect("/account");
  const id = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!id) redirect("/sign-in");
  const response = await createPatientApiClient({ baseUrl: nestApiBaseUrl(), sessionToken: id })
    .getSessionContext()
    .catch(() => null);
  if (response?.status === 401 || response?.status === 403)
    redirect("/sign-in?reason=session-ended");
  if (
    !response?.data ||
    response.data.workspace !== "personal" ||
    response.data.persona.actorRole !== "patient"
  )
    redirect("/account");
  return (
    <div className="grid gap-4">
      <h1 className="text-h3 font-semibold">Your identity and access</h1>
      <IdentityReview showAppointmentsLink />
    </div>
  );
}
