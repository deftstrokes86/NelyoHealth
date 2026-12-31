import { notFound } from "next/navigation";
import { ReferralWorkspace } from "./workspace";
export const metadata = {
  title: "Synthetic referrals and acute follow-up",
  robots: { index: false, follow: false }
};
export default async function ReferralPage({
  searchParams
}: {
  searchParams: Promise<{ appointment?: string }>;
}) {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.NELYO_LOCAL_REFERRALS !== "1" ||
    process.env.RENDER
  )
    notFound();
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
