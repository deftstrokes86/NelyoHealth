import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { providerSessionCookie } from "../../src/lib/portal";
import { ReferralWorkspace } from "./workspace";
export const metadata = {
  title: "Synthetic referrals and acute follow-up",
  robots: { index: false, follow: false }
};
export const dynamic = "force-dynamic";
export default async function ReferralPage({
  searchParams
}: {
  searchParams: Promise<{ appointment?: string }>;
}) {
  if (!(await cookies()).get(providerSessionCookie)?.value) redirect("/sign-in");
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.NELYO_LOCAL_REFERRALS !== "1" ||
    process.env.RENDER
  )
    redirect("/schedule");
  const appointment = (await searchParams).appointment;
  return (
    <ReferralWorkspace
      appointment={
        appointment && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(appointment)
          ? appointment
          : undefined
      }
    />
  );
}
