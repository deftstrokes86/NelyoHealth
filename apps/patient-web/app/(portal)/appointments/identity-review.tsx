"use client";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ShieldCheck, RefreshCw, CheckCircle2 } from "lucide-react";
import styles from "./identity-review.module.css";
const labels = {
  "not-submitted": "No identity review submitted.",
  submitted: "Submitted. Booking unlocks after approval.",
  "needs-information": "The reviewer needs more information. Submit a replacement test reference.",
  approved: "Identity review approved."
} as const;
type Review = { state: keyof typeof labels; version: number };
export function IdentityReview({
  showAppointmentsLink = false
}: {
  showAppointmentsLink?: boolean;
}) {
  const [review, setReview] = useState<Review | null>(null),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [notice, setNotice] = useState("");
  const router = useRouter();
  async function refresh() {
    setLoading(true);
    setMessage("");
    setNotice("");
    try {
      const res = await fetch("/api/identity-review", { cache: "no-store" });
      if (!res.ok) {
        setReview(null);
        setMessage("Identity review status is unavailable.");
        return;
      }
      const { data } = (await res.json()) as { data: Review };
      if (!data || !(data.state in labels)) throw Error();
      setReview(data);
      if (data.state === "approved") router.refresh();
    } catch {
      setReview(null);
      setMessage("Identity review status is unavailable. Please retry.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review || busy) return;
    const form = event.currentTarget,
      evidence = new FormData(form).get("evidence");
    setBusy(true);
    setMessage("");
    setNotice("");
    try {
      const res = await fetch("/api/identity-review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ evidence, version: review.version })
      });
      if (res.status === 409) {
        await refresh();
        setMessage("The review changed. Check the current status before trying again.");
      } else if (res.ok) {
        form.reset();
        await refresh();
        setNotice("Your fictional reference was submitted.");
      } else setMessage("Submission was not confirmed. Use an invented SYN-ID reference only.");
    } catch {
      setMessage("Submission was not confirmed. Refresh status before retrying.");
    } finally {
      setBusy(false);
    }
  }
  const current = review?.state === "approved" ? 3 : review?.state === "submitted" ? 2 : 1;
  return (
    <section aria-label="Local synthetic identity review" className={styles.panel}>
      <header className={styles.heading}>
        <span className={styles.icon}>
          <ShieldCheck size={25} aria-hidden />
        </span>
        <div>
          <span className={styles.kicker}>Your secure account</span>
          <h2>Identity review</h2>
          <p>
            {review?.state === "approved"
              ? "Your fictional identity review is approved. You can continue to available booking options."
              : "Booking is unavailable until an approved identity review is complete."}
          </p>
        </div>
      </header>
      <ol className={styles.steps} aria-label="Identity review progress">
        {["Submit reference", "Assigned review", "Decision"].map((label, i) => (
          <li key={label} aria-current={review && current === i + 1 ? "step" : undefined}>
            <span>
              {review && current > i + 1 ? <CheckCircle2 size={18} aria-hidden /> : i + 1}
            </span>
            <strong>{label}</strong>
          </li>
        ))}
      </ol>
      {loading && !review && <p role="status">Checking your identity review…</p>}
      {review && (
        <div className={styles.status}>
          <p role="status">{labels[review.state]}</p>
          <p>Review version {review.version}</p>
        </div>
      )}
      {message && (
        <p role="alert" className={styles.feedback}>
          {message}
        </p>
      )}
      {notice && (
        <p role="status" className={styles.feedback}>
          {notice}
        </p>
      )}
      {(review?.state === "not-submitted" || review?.state === "needs-information") && (
        <form method="post" onSubmit={submit} className={styles.form}>
          <label htmlFor="synthetic-evidence">Synthetic ID reference</label>
          <input
            id="synthetic-evidence"
            name="evidence"
            pattern="SYN-ID-[A-Z0-9]{8}"
            maxLength={15}
            required
            autoComplete="off"
            placeholder="SYN-ID-CASE0001"
          />
          <p>
            Use an invented reference such as SYN-ID-CASE0001. Do not enter real ID information.
          </p>
          <button type="submit" disabled={busy || loading} className={styles.primary}>
            Submit for review
          </button>
        </form>
      )}
      {review?.state === "approved" && showAppointmentsLink && (
        <Link className={styles.primary} href="/appointments">
          Open appointments
        </Link>
      )}
      <button
        type="button"
        disabled={busy || loading}
        className={styles.secondary}
        onClick={() => void refresh()}
      >
        <RefreshCw size={18} aria-hidden /> Refresh review status
      </button>
    </section>
  );
}
