import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ShieldCheck, ClipboardList, FileHeart, HeartHandshake } from "lucide-react";
import { createPatientApiClient } from "@nelyohealth/api-client";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
import { consentCentreEnabled } from "../../../src/lib/portal-navigation";
import { ConsultationConsent } from "../../(portal)/appointments/consultation-consent";
import styles from "./consents.module.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Consent & sharing — NelyoHealth",
  robots: { index: false, follow: false }
};
type IntakePermission = "unavailable" | "not-submitted" | "granted" | "withdrawn";
async function intakePermission(id: string): Promise<IntakePermission> {
  try {
    const response = await fetch(nestApiBaseUrl() + "/api/local-patient-intake/patient", {
      headers: { "x-nelyo-session": id },
      cache: "no-store",
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return "unavailable";
    const { data } = await response.json();
    if (!data || !Object.hasOwn(data, "intake")) return "unavailable";
    if (data.intake === null) return "not-submitted";
    return data.intake.shareAuthorized === true
      ? "granted"
      : data.intake.shareAuthorized === false
        ? "withdrawn"
        : "unavailable";
  } catch {
    return "unavailable";
  }
}
const intakeLabels: Record<IntakePermission, string> = {
  unavailable: "Sharing status is unavailable",
  "not-submitted": "No intake sharing submitted",
  granted: "Intake sharing authorized",
  withdrawn: "Intake sharing not authorized"
};
export default async function ConsentCentre() {
  if (!consentCentreEnabled(process.env)) redirect("/account");
  const id = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!id) redirect("/sign-in");
  const result = await createPatientApiClient({ baseUrl: nestApiBaseUrl(), sessionToken: id })
    .getSessionContext()
    .catch(() => null);
  if (result?.status === 401 || result?.status === 403) redirect("/sign-in?reason=session-ended");
  if (
    !result?.data ||
    result.data.workspace !== "personal" ||
    result.data.persona.actorRole !== "patient"
  )
    redirect("/account");
  const consultation = process.env.NELYO_LOCAL_SYNTHETIC_ID_REVIEW === "1";
  const intake = process.env.NELYO_LOCAL_PATIENT_INTAKE === "1";
  const records = process.env.NELYO_LOCAL_CLINICAL_RECORDS === "1";
  const caregiver = process.env.NELYO_LOCAL_CARE_COORDINATION === "1";
  const share = intake ? await intakePermission(id) : null;
  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <span>YOUR ACCOUNT · PRIVACY</span>
        <h1>Consent &amp; sharing</h1>
        <p>
          Understand who can access your care and decide what you share. Each permission is
          separate; giving one never grants the others.
        </p>
        <a href="/account/consents" className={styles.refresh}>
          Refresh permissions
        </a>
      </header>
      <p className={styles.notice}>
        <ShieldCheck size={24} aria-hidden /> Development rehearsal only: these controls apply to
        fictional care, not real medical information.
      </p>
      <div className={styles.cards}>
        {consultation && (
          <section className={styles.card} aria-labelledby="consultation-scope">
            <div className={styles.title}>
              <ShieldCheck aria-hidden />
              <div>
                <h2 id="consultation-scope">Consultations</h2>
                <p>Assigned clinician only, after authorized identity review.</p>
              </div>
            </div>
            <ConsultationConsent />
          </section>
        )}
        {intake && share && (
          <section className={styles.card} aria-labelledby="intake-scope">
            <div className={styles.title}>
              <ClipboardList aria-hidden />
              <div>
                <h2 id="intake-scope">Intake sharing</h2>
                <p>
                  Fictional intake details for the assigned reviewer. Separate from general
                  consultation permission.
                </p>
              </div>
            </div>
            <p role="status" className={styles.state}>
              {intakeLabels[share]}
            </p>
            <Link href="/care-intake" className={styles.link}>
              Review or withdraw intake sharing
            </Link>
          </section>
        )}
        {records && (
          <section className={styles.card} aria-labelledby="record-scope">
            <div className={styles.title}>
              <FileHeart aria-hidden />
              <div>
                <h2 id="record-scope">Visit records &amp; conversation</h2>
                <p>
                  Decisions are specific to each visit. Review the actual permission history and
                  manage sharing in care history.
                </p>
              </div>
            </div>
            <Link href="/clinical-records" className={styles.link}>
              Manage visit permissions
            </Link>
          </section>
        )}
        {caregiver && (
          <section className={styles.card} aria-labelledby="caregiver-scope">
            <div className={styles.title}>
              <HeartHandshake aria-hidden />
              <div>
                <h2 id="caregiver-scope">Care coordination</h2>
                <p>
                  Relationships and authorized coordination have their own scope. They do not give
                  general clinical access.
                </p>
              </div>
            </div>
            <Link href="/care-coordination" className={styles.link}>
              Review care relationships
            </Link>
          </section>
        )}
      </div>
      <Link href="/account" className={styles.link}>
        Back to your account
      </Link>
    </div>
  );
}
