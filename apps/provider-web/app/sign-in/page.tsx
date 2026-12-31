import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import {
  clinicianMfaChallengeCookie,
  clinicianMfaEnabled,
  isClinicianMfaChallenge,
  localClinicianSignInEnabled
} from "../../src/lib/portal";
import { ClinicianSignInForm } from "./sign-in-form";
import styles from "./entry-auth.module.css";
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Clinician sign-in | NelyoHealth",
  robots: { index: false, follow: false }
};
export default async function ClinicianSignInPage({
  searchParams
}: {
  searchParams?: Promise<{ reason?: string }>;
}) {
  const query = await searchParams;
  const mode = clinicianMfaEnabled() ? "mfa" : localClinicianSignInEnabled() ? "synthetic" : null;
  const awaitingAuthenticator =
    mode === "mfa" &&
    isClinicianMfaChallenge((await cookies()).get(clinicianMfaChallengeCookie)?.value);
  return (
    <main className={styles.login}>
      <section className={styles.formSection} aria-labelledby="sign-in-title">
        <Link className={styles.back} href="/">
          <span aria-hidden>←</span> Back to provider home
        </Link>
        <header>
          <span className={styles.kicker}>Clinician access</span>
          <h1 id="sign-in-title">Clinician sign in</h1>
          <p>Use your assigned clinician account to view your schedule and document visits.</p>
        </header>
        {query?.reason === "session-ended" && (
          <p role="status">
            Your session ended or your access changed. Sign in again to verify your assigned role.
          </p>
        )}
        {mode ? (
          <ClinicianSignInForm mode={mode} awaitingAuthenticator={awaitingAuthenticator} />
        ) : (
          <p role="status">Clinician sign-in is not configured in this environment.</p>
        )}
        <noscript>Enable JavaScript to use clinician sign-in.</noscript>
      </section>
      <aside className={styles.story}>
        <div className={styles.brand}>
          <svg
            width="28"
            height="28"
            viewBox="0 0 28 28"
            aria-hidden
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M5 7l9 7 9-7M14 14v9" />
            <circle cx="5" cy="7" r="3" />
            <circle cx="23" cy="7" r="3" />
            <circle cx="14" cy="14" r="3" />
            <circle cx="14" cy="23" r="3" />
          </svg>{" "}
          NelyoHealth
        </div>
        <h2>Focus on the person in your care.</h2>
        <p>
          The clinician workspace is designed to keep authorized information, schedules, and care
          decisions connected.
        </p>
        <div className={styles.thread} aria-hidden>
          <span />
          <span />
          <span />
          <span />
        </div>
        <div className={styles.storyFooter}>
          <svg
            width="26"
            height="26"
            viewBox="0 0 28 28"
            aria-hidden
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M14 3l9 4v7c0 5-4 8-9 11-5-3-9-6-9-11V7l9-4z" />
            <path d="M10 14l3 3 5-6" />
          </svg>
          <span>Assigned roles and verified access protect private clinical information.</span>
        </div>
      </aside>
    </main>
  );
}
