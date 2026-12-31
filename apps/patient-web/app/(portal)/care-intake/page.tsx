"use client";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ClipboardList, RefreshCw, UserRound } from "lucide-react";
import styles from "./care-intake.module.css";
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
    [loading, setLoading] = useState(true),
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
    setLoading(true);
    setError("");
    try {
      const r = await fetch("/api/care-intake", { cache: "no-store" });
      if (!r.ok) {
        setData(null);
        setError(
          r.status === 404
            ? "Complete synthetic identity review first, or the local rehearsal is unavailable."
            : "Unable to load your care intake."
        );
        return;
      }
      const x = (await r.json()).data as Status;
      setData(x);
      setName(x.profile?.preferredName ?? "");
      setLanguage(x.profile?.preferredLanguage || "English");
    } catch {
      setData(null);
      setError("Unable to load your care intake. Please retry.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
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
  const profileActive = data?.profile?.status === "active";
  return (
    <div className={styles.page}>
      <Link href="/appointments" className={styles.back}>
        ← Back to appointments
      </Link>
      <header className={styles.intro}>
        <span>Your care journey</span>
        <h1>Profile and care intake</h1>
        <p>
          Local synthetic rehearsal only. Enter fictional references, not real patient information.
          This does not provide medical advice or assess whether you are safe.
        </p>
      </header>
      <ol className={styles.rail} aria-label="Care intake progress">
        <li aria-current={data && !profileActive ? "step" : undefined}>
          <span>{profileActive ? <CheckCircle2 size={20} aria-hidden /> : "1"}</span>
          <div>
            <strong>Care profile</strong>
            <p>
              {profileActive
                ? "Profile saved"
                : data?.profile
                  ? "Profile status needs review"
                  : "Complete your fictional profile"}
            </p>
          </div>
        </li>
        <li aria-current={profileActive && !data?.intake ? "step" : undefined}>
          <span>{data?.intake ? <CheckCircle2 size={20} aria-hidden /> : "2"}</span>
          <div>
            <strong>Structured intake</strong>
            <p>{data?.intake ? "Submitted" : "Share your fictional situation"}</p>
          </div>
        </li>
        <li aria-current={data?.intake ? "step" : undefined}>
          <span>3</span>
          <div>
            <strong>Review status</strong>
            <p>{data?.intake ? "Check your current result" : "Wait for assigned review"}</p>
          </div>
        </li>
      </ol>
      <section className={styles.emergency} aria-label="Emergency guidance">
        <AlertTriangle size={26} aria-hidden />
        <div>
          <h2>Emergency or unsure?</h2>
          <p>
            Do not wait for this form, an appointment, or a payment. Seek immediate help from local
            emergency services or an emergency department. NelyoHealth is not an emergency dispatch
            service.
          </p>
          <Link href="/emergency">Open emergency guidance</Link>
        </div>
      </section>
      {error && (
        <p className={styles.feedback} role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className={styles.feedback} role="status">
          {notice}
        </p>
      )}
      {loading && !data ? (
        <p role="status">Checking your care profile and intake…</p>
      ) : !data ? (
        <button
          className={styles.secondary}
          onClick={() => void refresh()}
          disabled={busy || loading}
        >
          <RefreshCw size={20} aria-hidden /> Refresh care intake
        </button>
      ) : (
        <>
          <section className={styles.card} id="profile" aria-labelledby="profile-heading">
            <div className={styles.cardHeader}>
              <span className={styles.kicker}>
                <UserRound size={20} aria-hidden /> Step 1 · Personal care identity
              </span>
              <h2 id="profile-heading">Care profile</h2>
              <p>
                Register or update your existing synthetic patient record after identity review.
                This profile consent is separate from consultation consent.
              </p>
            </div>
            {data.profile && !profileActive ? (
              <p role="status" className={styles.feedback}>
                Your care profile is not active. Check its status before starting an intake.
              </p>
            ) : (
              <form
                method="post"
                onSubmit={(e) => {
                  form(e);
                  void send("profile", {
                    preferredName: name,
                    preferredLanguage: language,
                    acceptProfileConsent: profileConsent
                  });
                }}
                className={styles.form}
              >
                <label>
                  Synthetic preferred name
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="SYN-Test Patient"
                    required
                    maxLength={44}
                  />
                </label>
                <label>
                  Preferred language
                  <select value={language} onChange={(e) => setLanguage(e.target.value)}>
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
                <button className={styles.primary} type="submit" disabled={busy || !profileConsent}>
                  Save care profile
                </button>
              </form>
            )}
          </section>
          {profileActive && (
            <section className={styles.card} aria-labelledby="structured-heading">
              <div className={styles.cardHeader}>
                <span className={styles.kicker}>
                  <ClipboardList size={20} aria-hidden /> Step 2 · Care request
                </span>
                <h2 id="structured-heading">Structured intake</h2>
                <p>
                  Select the fictional situation. Routine booking remains unavailable until the
                  assigned clinician reviews the synthetic routine fixture.
                </p>
              </div>
              {data.intake && (
                <div className={styles.status}>
                  <p role="status">{copy[data.intake.state] ?? data.intake.state}</p>
                  <p>Revision {data.intake.version}</p>
                  {data.intake.shareAuthorized && (
                    <button
                      className={styles.secondary}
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
                method="post"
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
                className={styles.form}
              >
                <label>
                  Synthetic intake reference
                  <input
                    value={ref}
                    onChange={(e) => setRef(e.target.value)}
                    placeholder="SYN-INTAKE-ABCDEFGH"
                    maxLength={19}
                    required
                  />
                </label>
                <label>
                  Reason for care
                  <select value={reason} onChange={(e) => setReason(e.target.value)}>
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
                  <select value={urgency} onChange={(e) => setUrgency(e.target.value)} required>
                    <option value="">Choose a fictional scenario</option>
                    <option value="routine">Routine request (not a medical assessment)</option>
                    <option value="urgent">Urgent concern</option>
                    <option value="emergency-or-unsure">Possible emergency or unsure</option>
                  </select>
                </label>
                {urgency === "emergency-or-unsure" && (
                  <p role="alert" className={styles.urgent}>
                    Seek immediate external emergency help. Do not wait for intake review.
                  </p>
                )}
                {urgency === "urgent" && (
                  <p role="alert" className={styles.urgent}>
                    Seek timely qualified assessment; do not rely on this queue. If you may be
                    experiencing an emergency or are unsure, seek immediate emergency help.
                  </p>
                )}
                <label>
                  Communication preference
                  <select value={communication} onChange={(e) => setCommunication(e.target.value)}>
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
                <button
                  className={styles.primary}
                  type="submit"
                  disabled={busy || !share || !urgency}
                >
                  Submit for review
                </button>
              </form>
            </section>
          )}
          <button
            className={styles.secondary}
            disabled={busy || loading}
            onClick={() => void refresh()}
          >
            Refresh review status
          </button>
        </>
      )}
    </div>
  );
}
