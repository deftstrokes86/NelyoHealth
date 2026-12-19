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

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Clinician sign-in | NelyoHealth",
  robots: { index: false, follow: false }
};

export default async function ClinicianSignInPage() {
  const mode = clinicianMfaEnabled() ? "mfa" : localClinicianSignInEnabled() ? "synthetic" : null;
  const awaitingAuthenticator =
    mode === "mfa" &&
    isClinicianMfaChallenge((await cookies()).get(clinicianMfaChallengeCookie)?.value);

  return (
    <main className="nh-shell provider-sign-in">
      <section
        className="nh-surface nh-surface--raised provider-panel"
        aria-labelledby="sign-in-title"
      >
        <header>
          <p className="provider-eyebrow">NelyoHealth · Clinician portal</p>
          <h1 id="sign-in-title">Clinician sign in</h1>
          <p>Use your assigned clinician account to view your schedule and document visits.</p>
        </header>
        {mode ? (
          <ClinicianSignInForm mode={mode} awaitingAuthenticator={awaitingAuthenticator} />
        ) : (
          <p role="status">Clinician sign-in is not configured in this environment.</p>
        )}
        <noscript>Enable JavaScript to use clinician sign-in.</noscript>
        <Link href="/">Back to provider home</Link>
      </section>
    </main>
  );
}
