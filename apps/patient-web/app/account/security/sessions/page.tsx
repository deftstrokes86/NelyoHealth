import { notFound, redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createPatientApiClient } from "@nelyohealth/api-client";
import { nestApiBaseUrl } from "../../../../src/lib/api-base";
import { SESSION_COOKIE_NAME } from "../../../../src/lib/session-cookie";
import { SessionReview } from "./session-review";
export const metadata = {
  title: "Sessions & devices — NelyoHealth",
  robots: { index: false, follow: false }
};
export default async function Page() {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.RENDER ||
    process.env.NELYO_LOCAL_SESSION_REVIEW !== "1"
  )
    notFound();
  const id = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!id) redirect("/sign-in");
  const response = await createPatientApiClient({ baseUrl: nestApiBaseUrl(), sessionToken: id })
    .getSessionContext()
    .catch(() => null);
  if (response?.status === 401 || response?.status === 403)
    redirect("/sign-in?reason=session-ended");
  if (
    response?.data &&
    (response.data.workspace !== "personal" || response.data.persona.actorRole !== "patient")
  )
    redirect("/account");
  return <SessionReview />;
}
