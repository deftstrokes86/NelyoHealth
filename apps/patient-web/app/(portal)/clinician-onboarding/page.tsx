"use client";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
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
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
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
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!application) return;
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
      setMessage("The result could not be confirmed. Refresh before trying again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-6 py-12">
      <header>
        <h1 className="text-h4 font-semibold">Clinician onboarding</h1>
        <p className="text-body-sm text-muted-foreground">
          Synthetic local rehearsal. Never submit a real licence number, document, patient or staff
          information.
        </p>
      </header>
      <nav aria-label="Account navigation" className="flex flex-wrap gap-3">
        <Link href="/dashboard" className="underline">
          Back to dashboard
        </Link>
        <Link href="/account" className="underline">
          Account and authenticator
        </Link>
        <Link href="/sign-in" className="underline">
          Sign in
        </Link>
      </nav>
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
      {message && <p role="status">{message}</p>}
      {application && (
        <section
          aria-labelledby="application-status"
          className="rounded border p-4 flex flex-col gap-4"
        >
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
          {(application.state === "not-submitted" || application.state === "needs-information") && (
            <form onSubmit={submit} className="flex flex-col gap-3">
              <label>
                Synthetic credential reference
                <input
                  className="block rounded border p-2 w-full"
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
                  className="block rounded border p-2 w-full"
                  value={specialty}
                  onChange={(e) =>
                    setSpecialty(
                      e.target.value === "family-medicine" ? "family-medicine" : "general-practice"
                    )
                  }
                >
                  <option value="general-practice">General practice</option>
                  <option value="family-medicine">Family medicine</option>
                </select>
              </label>
              <button className="nh-button" disabled={busy} type="submit">
                {application.state === "needs-information"
                  ? "Resubmit corrected application"
                  : "Submit synthetic application"}
              </button>
            </form>
          )}
        </section>
      )}
    </main>
  );
}
