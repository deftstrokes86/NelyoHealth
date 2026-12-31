import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { providerApi, providerSessionCookie } from "../../src/lib/portal";
import { ReviewQueue } from "./review-queue";
import styles from "./identity-queue.module.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Synthetic identity review",
  robots: { index: false, follow: false }
};
export default async function IdentityReviewPage() {
  const session = (await cookies()).get(providerSessionCookie)?.value;
  if (!session) redirect("/sign-in");
  const res =
    process.env.NELYO_DEPLOYMENT_ENV === "local" &&
    process.env.NELYO_LOCAL_SYNTHETIC_ID_REVIEW === "1" &&
    !process.env.RENDER
      ? await providerApi("/api/local-identity-review/reviewer", session)
      : null;
  if (res?.status === 401) redirect("/sign-in");
  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <Link href="/schedule">Back to the schedule</Link>
        <h1>Synthetic identity review</h1>
        <p>
          Review assigned fictional references only. Do not submit or approve any real identity
          information here.
        </p>
      </header>
      {res?.ok ? (
        <ReviewQueue />
      ) : (
        <section className={styles.queue} aria-label="Review access">
          <p role="alert">This review workspace is unavailable for your current account.</p>
          <p>Return to the schedule or retry after your assigned access has been confirmed.</p>
          <Link href="/identity-review" className={styles.secondary}>
            Try again
          </Link>
        </section>
      )}
    </main>
  );
}
