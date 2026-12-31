import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import { createPatientApiClient } from "@nelyohealth/api-client";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { PatientSupport } from "./support-client";
import styles from "./support.module.css";
export const metadata = {
  title: "Account support — NelyoHealth",
  robots: { index: false, follow: false }
};
export const dynamic = "force-dynamic";
export default async function AccountSupportPage() {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.NELYO_LOCAL_PATIENT_SUPPORT !== "1" ||
    process.env.RENDER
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
    <div className={styles.page}>
      <header className={styles.hero}>
        <span>YOUR ACCOUNT · SUPPORT</span>
        <h1>Account support</h1>
        <p>
          Get help with your account, follow your request, and see what needs your attention next.
        </p>
        <Link href="/account">Back to account</Link>
      </header>
      <p className={styles.notice}>
        Local synthetic support rehearsal. Do not enter real personal, medical, identity or sign-in
        details.
      </p>
      <PatientSupport />
    </div>
  );
}
