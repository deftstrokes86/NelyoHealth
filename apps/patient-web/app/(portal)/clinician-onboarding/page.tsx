"use client";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ClipboardCheck, ShieldCheck } from "lucide-react";
import styles from "../../account/consents/consents.module.css";
import formStyles from "../../account/settings/settings.module.css";
type Application = {
  state:
    | "not-submitted"
    | "submitted"
    | "needs-information"
    | "approved"
    | "suspended"
    | "rejected";
  version: number;
  credentialRef?: string;
  credentialExpiredAt?: string | null;
  specialty?: "general-practice" | "family-medicine";
};
const explanations: Record<Application["state"], string> = {
  "not-submitted": "You can submit a synthetic clinician credential for review.",
  submitted: "Your fictional application is awaiting the operator's decision.",
  "needs-information": "A correction is required. Submit a revised synthetic reference.",
  approved:
    "Your local clinician application was approved. Sign in to the clinician portal using the separately provisioned clinician authenticator.",
  suspended:
    "Clinical access to the configured clinic has been suspended. Existing booked care is handled by operations.",
  rejected: "Your fictional application was rejected."
};
export default function ClinicianOnboardingPage() {
  const [application, setApplication] = useState<Application | null>(null),
    [message, setMessage] = useState("");
  const [credentialRef, setCredentialRef] = useState(""),
    [specialty, setSpecialty] = useState<"general-practice" | "family-medicine">(
      "general-practice"
    );
  const [busy, setBusy] = useState(true);
  const load = useCallback(async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/clinician-onboarding", { cache: "no-store" });
      if (response.status === 401) {
        setApplication(null);
        setMessage("Sign in with your patient authenticator before continuing.");
        return;
      }
      if (!response.ok) {
        setApplication(null);
        setMessage(
          "This local rehearsal is unavailable. A verified synthetic account and configured local clinic are required."
        );
        return;
      }
      const data = (await response.json()).data as Application;
      setApplication(data);
      setCredentialRef(data.credentialRef ?? "");
      setSpecialty(data.specialty ?? "general-practice");
    } catch {
      setApplication(null);
      setMessage("Could not read application status.");
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!application || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/clinician-onboarding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: application.version, credentialRef, specialty })
      });
      if (response.ok) setMessage("Application submitted.");
      else if (response.status === 409)
        setMessage("This application changed. Review its latest state before trying again.");
      else
        setMessage(
          "Application not accepted. Check the synthetic reference or your account eligibility."
        );
      await load();
    } catch {
      setApplication(null);
      setMessage("The result could not be confirmed. Refresh before trying again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div id="clinician-application" className={styles.page}>
      <header className={styles.hero}>
        <span>YOUR ACCOUNT · PROFESSIONAL ACCESS</span>
        <h1>Clinician onboarding</h1>
        <p>
          Follow your application from submission to independent review. Only approved, separately
          provisioned credentials grant clinical access.
        </p>
        <Link href="/account" className={styles.refresh}>
          Account and authenticator
        </Link>
      </header>
      <p className={styles.notice}>
        <ShieldCheck size={24} aria-hidden />
        Synthetic local rehearsal. Never submit a real licence number, document, patient or staff
        information.
      </p>
      <section className={styles.card} aria-labelledby="application-review">
        <div className={styles.title}>
          <ClipboardCheck aria-hidden />
          <div>
            <h2 id="application-review">Application review</h2>
            <p>Keep track of the current decision and any correction required.</p>
          </div>
        </div>
        <button
          className="nh-button nh-button--secondary"
          type="button"
          disabled={busy}
          onClick={() => {
            setMessage("");
            void load();
          }}
        >
          Refresh application status
        </button>
        {message && (
          <p role="status" className={styles.state}>
            {message}
          </p>
        )}
        {!application && (
          <p role="status">
            {busy ? "Checking your application…" : "Application status not confirmed."}
          </p>
        )}
        {application && (
          <section aria-labelledby="application-status" className={styles.state}>
            <h2 id="application-status" className="font-semibold capitalize">
              {application.state.replace(/-/g, " ")}
            </h2>
            <p>{explanations[application.state]}</p>
            {application.credentialExpiredAt && (
              <p>
                Your fixture credential is expired; independent review is required before clinical
                access resumes.
              </p>
            )}
            {application.credentialRef && <p>Reference: {application.credentialRef}</p>}
            <ol className={formStyles.contacts} aria-label="Application progress">
              <li>
                <strong>1. Submit fixture details</strong>
                <span>
                  {application.state === "not-submitted"
                    ? "Your next step"
                    : "Submitted for independent review"}
                </span>
              </li>
              <li>
                <strong>2. Independent review</strong>
                <span>
                  {application.state === "needs-information"
                    ? "Correction required"
                    : application.state === "not-submitted"
                      ? "Awaiting submission"
                      : application.state === "submitted"
                        ? "Awaiting decision"
                        : "Decision recorded"}
                </span>
              </li>
              <li>
                <strong>3. Professional access</strong>
                <span>
                  {application.state === "approved" && !application.credentialExpiredAt
                    ? "Approved review; separate clinician sign-in required"
                    : "Clinical access is not confirmed by this application"}
                </span>
              </li>
            </ol>
          </section>
        )}
        {application &&
          (application.state === "not-submitted" || application.state === "needs-information") && (
            <form method="post" onSubmit={submit} aria-label="Synthetic clinician application">
              <fieldset disabled={busy} className={formStyles.fields}>
                <label>
                  Synthetic credential reference
                  <input
                    type="text"
                    value={credentialRef}
                    onChange={(e) => setCredentialRef(e.target.value.toUpperCase())}
                    pattern="SYN-LIC-[A-Z0-9]{8}"
                    placeholder="SYN-LIC-AB123456"
                    maxLength={16}
                    required
                  />
                </label>
                <label>
                  Synthetic specialty
                  <select
                    value={specialty}
                    onChange={(e) =>
                      setSpecialty(
                        e.target.value === "family-medicine"
                          ? "family-medicine"
                          : "general-practice"
                      )
                    }
                  >
                    <option value="general-practice">General practice</option>
                    <option value="family-medicine">Family medicine</option>
                  </select>
                </label>
                <button className="nh-button nh-button--primary" disabled={busy} type="submit">
                  {application.state === "needs-information"
                    ? "Resubmit corrected application"
                    : "Submit synthetic application"}
                </button>
              </fieldset>
            </form>
          )}
        <nav aria-label="Account navigation" className={formStyles.actions}>
          <Link href="/dashboard" className={styles.link}>
            Back to dashboard
          </Link>
          <Link href="/account" className={styles.link}>
            Account and authenticator
          </Link>
        </nav>
      </section>
    </div>
  );
}
