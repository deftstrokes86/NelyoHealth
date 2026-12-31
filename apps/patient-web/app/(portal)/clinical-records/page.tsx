import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
import { ClinicalRecordsWorkspace } from "./workspace";
export const metadata = {
  title: "Fictional care history",
  robots: { index: false, follow: false }
};
export const dynamic = "force-dynamic";
export default async function Page() {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.NELYO_LOCAL_CLINICAL_RECORDS !== "1" ||
    process.env.RENDER
  )
    notFound();
  if (!(await cookies()).get(SESSION_COOKIE_NAME)?.value) redirect("/sign-in");
  return <ClinicalRecordsWorkspace />;
}
