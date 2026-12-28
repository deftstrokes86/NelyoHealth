"use client";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
type Intake = {
  id: string;
  fixtureRef: string;
  reason: string;
  urgency: string;
  communication: string;
  state: string;
  shareAuthorized: boolean;
  version: number;
};
type Status = {
  profile: { preferredName: string; preferredLanguage: string; status: string } | null;
  intake: Intake | null;
  clinicalRulesApproved: false;
};
const copy: Record<string, string> = {
  "pending-review": "Awaiting assigned clinician review",
  "urgent-review": "Patient selected urgent concern; do not rely on this queue for timely help",
  "emergency-guidance": "Immediate external emergency guidance; routine booking unavailable",
  "cleared-for-rehearsal":
    "Routine fixture reviewed for local booking. This is not clinical clearance.",
  "in-person-guidance": "Reviewer selected in-person guidance; routine booking unavailable",
  withdrawn: "Sharing withdrawn; routine booking unavailable"
};
export default function CareIntake() {
  const [data, setData] = useState<Status | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [name, setName] = useState(""),
    [language, setLanguage] = useState("English"),
    [profileConsent, setProfileConsent] = useState(false);
  const [ref, setRef] = useState(""),
    [reason, setReason] = useState("general-concern"),
    [urgency, setUrgency] = useState(""),
    [communication, setCommunication] = useState("unsure"),
    [share, setShare] = useState(false);
  async function refresh() {
    const r = await fetch("/api/care-intake", { cache: "no-store" });
    if (!r.ok) {
      setError(
        r.status === 404
          ? "Complete synthetic identity review first, or the local rehearsal is unavailable."
          : "Unable to load your care intake."
      );
      setData(null);
      return;
    }
    const x = (await r.json()).data as Status;
    setData(x);
    setName(x.profile?.preferredName ?? "");
    setLanguage(x.profile?.preferredLanguage || "English");
  }
  useEffect(() => {
    void refresh().catch(() => setError("Unable to load your care intake."));
  }, []);
  async function send(action: string, command: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch("/api/care-intake", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, command })
      });
      if (!r.ok) {
        setError(
          r.status === 409
            ? "The record changed. Refresh and try again."
            : "The request was not accepted. Check your details and permissions."
        );
        return;
      }
      setNotice(
        action === "profile"
          ? "Profile saved."
          : action === "withdraw"
            ? "Sharing withdrawn."
            : "Synthetic intake submitted."
      );
      if (action === "submit") {
        setShare(false);
        setRef("");
      }
      await refresh();
    } catch {
      setError("Unable to reach the local service; no update confirmed.");
    } finally {
      setBusy(false);
    }
  }
  const form = (e: FormEvent) => e.preventDefault();
  return (
    <main className="mx-auto max-w-3xl px-6 py-12 flex flex-col gap-6">
      <Link href="/appointments">Back to appointments</Link>
      <h1 className="text-h4 font-semibold">Profile and care intake</h1>
      <p>
        Local synthetic rehearsal only. Enter fictional references, not real patient information.
        This does not provide medical advice or assess whether you are safe.
      </p>
      <section className="nh-alert nh-alert--danger" aria-label="Emergency guidance">
        <h2>Emergency or unsure?</h2>
        <p>
          Do not wait for this form, an appointment, or a payment. Seek immediate help from local
          emergency services or an emergency department. NelyoHealth is not an emergency dispatch
          service.
        </p>
        <Link href="/emergency">Open emergency guidance</Link>
      </section>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!data ? (
        <button className="nh-button" onClick={() => void refresh()} disabled={busy}>
          Refresh care intake
        </button>
      ) : (
        <>
          <section className="nh-surface nh-surface--raised p-5">
            <h2 className="font-semibold">Care profile</h2>
            <p>
              Register or update your existing synthetic patient record after identity review. This
              profile consent is separate from consultation consent.
            </p>
            <form
              onSubmit={(e) => {
                form(e);
                void send("profile", {
                  preferredName: name,
                  preferredLanguage: language,
                  acceptProfileConsent: profileConsent
                });
              }}
              className="flex flex-col gap-3"
            >
              <label>
                Synthetic preferred name
                <input
                  className="block w-full border rounded p-2"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="SYN-Test Patient"
                  required
                  maxLength={44}
                />
              </label>
              <label>
                Preferred language
                <select
                  className="block w-full border rounded p-2"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  {["English", "Yoruba", "Igbo", "Hausa", "Other"].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={profileConsent}
                  onChange={(e) => setProfileConsent(e.target.checked)}
                />{" "}
                I explicitly agree to the synthetic profile care-record consent
                (telemedicine/provider-data sharing); consultation participation is managed
                separately.
              </label>
              <button className="nh-button" type="submit" disabled={busy || !profileConsent}>
                Save care profile
              </button>
            </form>
          </section>
          {data.profile && (
            <section className="nh-surface nh-surface--raised p-5">
              <h2 className="font-semibold">Structured intake</h2>
              <p>
                Select the fictional situation. Routine booking remains unavailable until the
                assigned clinician reviews the synthetic routine fixture.
              </p>
              {data.intake && (
                <div className="border rounded p-3 my-3">
                  <p role="status">{copy[data.intake.state] ?? data.intake.state}</p>
                  <p>Revision {data.intake.version}</p>
                  {data.intake.shareAuthorized && (
                    <button
                      className="nh-button nh-button--secondary"
                      disabled={busy}
                      onClick={() => void send("withdraw", { version: data.intake!.version })}
                    >
                      Withdraw intake sharing
                    </button>
                  )}
                  {data.intake.state === "cleared-for-rehearsal" && (
                    <p>
                      <Link href="/appointments">Return to routine booking</Link>
                    </p>
                  )}
                </div>
              )}
              <form
                onSubmit={(e) => {
                  form(e);
                  void send("submit", {
                    fixtureRef: ref,
                    reason,
                    urgency,
                    communication,
                    shareWithReviewer: share,
                    version: data.intake?.version ?? 0
                  });
                }}
                className="flex flex-col gap-3"
              >
                <label>
                  Synthetic intake reference
                  <input
                    className="block w-full border rounded p-2"
                    value={ref}
                    onChange={(e) => setRef(e.target.value)}
                    placeholder="SYN-INTAKE-ABCDEFGH"
                    maxLength={19}
                    required
                  />
                </label>
                <label>
                  Reason for care
                  <select
                    className="block w-full border rounded p-2"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  >
                    {[
                      ["general-concern", "General concern"],
                      ["follow-up", "Follow-up"],
                      ["medication-question", "Medication question"],
                      ["other", "Other"]
                    ].map(([v, label]) => (
                      <option value={v} key={v}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Patient-reported urgency
                  <select
                    className="block w-full border rounded p-2"
                    value={urgency}
                    onChange={(e) => setUrgency(e.target.value)}
                    required
                  >
                    <option value="">Choose a fictional scenario</option>
                    <option value="routine">Routine request (not a medical assessment)</option>
                    <option value="urgent">Urgent concern</option>
                    <option value="emergency-or-unsure">Possible emergency or unsure</option>
                  </select>
                </label>
                {urgency === "emergency-or-unsure" && (
                  <p role="alert">
                    Seek immediate external emergency help. Do not wait for intake review.
                  </p>
                )}
                {urgency === "urgent" && (
                  <p role="alert">
                    Seek timely qualified assessment; do not rely on this queue. If you may be
                    experiencing an emergency or are unsure, seek immediate emergency help.
                  </p>
                )}
                <label>
                  Communication preference
                  <select
                    className="block w-full border rounded p-2"
                    value={communication}
                    onChange={(e) => setCommunication(e.target.value)}
                  >
                    <option value="video-capable">Video capable</option>
                    <option value="audio-or-text-needed">Audio or text support needed</option>
                    <option value="unsure">Unsure</option>
                  </select>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={share}
                    onChange={(e) => setShare(e.target.checked)}
                  />{" "}
                  I authorize sharing this fictional intake with the assigned clinician for review.
                </label>
                <button className="nh-button" type="submit" disabled={busy || !share || !urgency}>
                  Submit for review
                </button>
              </form>
            </section>
          )}
          <button
            className="nh-button nh-button--secondary"
            disabled={busy}
            onClick={() => void refresh()}
          >
            Refresh review status
          </button>
        </>
      )}
    </main>
  );
}
