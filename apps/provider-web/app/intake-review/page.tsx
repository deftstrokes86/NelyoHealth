import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { providerApi, providerSessionCookie } from "../../src/lib/portal";
import { IntakeQueue } from "./intake-queue";
import styles from "../identity-review/identity-queue.module.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Synthetic intake review",
  robots: { index: false, follow: false }
};
export default async function IntakeReviewPage() {
  const session = (await cookies()).get(providerSessionCookie)?.value;
  if (!session) redirect("/sign-in");
  const response =
    process.env.NELYO_DEPLOYMENT_ENV === "local" &&
    process.env.NELYO_LOCAL_PATIENT_INTAKE === "1" &&
    !process.env.RENDER
      ? await providerApi("/api/local-patient-intake/reviewer", session)
      : null;
  if (response?.status === 401) redirect("/sign-in");
  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <Link href="/schedule">Back to clinician schedule</Link>
        <h1>Synthetic intake review</h1>
        <p>
          Assigned elevated clinician only. These are fictional choices, not validated clinical
          triage. No automated declaration that an emergency is absent.
        </p>
      </header>
      {response?.ok ? (
        <IntakeQueue />
      ) : (
        <section className={styles.queue} aria-label="Intake access">
          <p role="alert">Intake review unavailable to this account.</p>
          <Link className={styles.secondary} href="/intake-review">
            Try again
          </Link>
        </section>
      )}
    </main>
  );
}
