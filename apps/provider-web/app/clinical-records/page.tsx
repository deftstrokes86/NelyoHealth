import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { providerSessionCookie } from "../../src/lib/portal";
import { ClinicalReleaseWorkspace } from "./workspace";
export const metadata = {
  title: "Fictional clinical release",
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
  if (!(await cookies()).get(providerSessionCookie)?.value) redirect("/sign-in");
  return <ClinicalReleaseWorkspace />;
}
