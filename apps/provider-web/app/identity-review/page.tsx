import Link from "next/link";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { providerApi, providerSessionCookie } from "../../src/lib/portal";
import { ReviewQueue } from "./review-queue";

export const dynamic = "force-dynamic";
export const metadata = { title: "Synthetic identity review", robots: { index: false, follow: false } };

export default async function IdentityReviewPage() {
  const session = (await cookies()).get(providerSessionCookie)?.value;
  if (!session) redirect("/sign-in");
  const res = await providerApi("/api/local-identity-review/reviewer", session);
  if (!res?.ok) notFound();
  return <main className="nh-shell provider-schedule">
    <Link href="/schedule">Back to the schedule</Link>
    <h1>Synthetic identity review</h1>
    <p>Review fictional references only. Do not submit or approve any real ID here.</p>
    <ReviewQueue />
  </main>;
}
