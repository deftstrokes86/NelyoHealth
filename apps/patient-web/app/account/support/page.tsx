import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
import { PatientSupport } from "./support-client";

export const metadata = { title: "Account support — NelyoHealth" };
// The local opt-in is determined at request time, not in the static build.
export const dynamic = "force-dynamic";
const title = "Account support";
const back = "Back to account";
const warning =
  "Local synthetic support rehearsal. Do not enter real personal, medical, identity or sign-in details.";

export default async function AccountSupportPage() {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.NELYO_LOCAL_PATIENT_SUPPORT !== "1" ||
    process.env.RENDER
  )
    notFound();
  const cookieStore = await cookies();
  if (!cookieStore.get(SESSION_COOKIE_NAME)?.value) redirect("/sign-in");
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-5 px-6 py-12">
      <Link href="/account" className="nh-button nh-button--secondary">
        {back}
      </Link>
      <h1 className="text-h4 font-semibold">{title}</h1>
      <p>{warning}</p>
      <PatientSupport />
    </main>
  );
}
