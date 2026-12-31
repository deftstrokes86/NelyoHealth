import { notFound } from "next/navigation";
import { MyReferralWorkspace } from "./workspace";
export const metadata = { title: "Synthetic referrals", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export default function Page() {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.NELYO_LOCAL_REFERRALS !== "1" ||
    process.env.RENDER
  )
    notFound();
  return <MyReferralWorkspace />;
}
