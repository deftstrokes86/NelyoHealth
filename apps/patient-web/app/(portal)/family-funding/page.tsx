import { notFound } from "next/navigation";
import FamilyFundingWorkspace from "./workspace";

export const metadata = {
  title: "Family and diaspora funding rehearsal",
  robots: { index: false, follow: false }
};
export const dynamic = "force-dynamic";

export default function FamilyFundingPage() {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.NELYO_LOCAL_FAMILY_FUNDING !== "1"
  )
    notFound();
  return <FamilyFundingWorkspace />;
}
