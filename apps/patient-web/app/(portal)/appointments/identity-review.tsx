"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

const labels = {
  "not-submitted": "No identity review submitted.",
  submitted: "Submitted. Booking unlocks after approval.",
  "needs-information": "The reviewer needs more information. Submit a replacement test reference.",
  approved: "Identity review approved."
} as const;
type Review = { state: keyof typeof labels; version: number };

export function IdentityReview() {
  const [review, setReview] = useState<Review | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function refresh() {
    try {
      const res = await fetch("/api/identity-review", { cache: "no-store" });
      if (!res.ok) { setMessage("Identity review status is unavailable."); return; }
      const { data } = await res.json() as { data: Review };
      setReview(data);
      setMessage("");
      if (data.state === "approved") router.refresh();
    } catch {
      setMessage("Identity review status is unavailable.");
    }
  }

  useEffect(() => { void refresh(); }, []); // Initial read; refresh is also available on demand.

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review || busy) return;
    const evidence = new FormData(event.currentTarget).get("evidence");
    setBusy(true);
    try {
      const res = await fetch("/api/identity-review", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ evidence, version: review.version })
      });
      if (res.status === 409) {
        await refresh();
        setMessage("The review changed. Check the current status before trying again.");
      } else if (res.ok) {
        await refresh();
      } else {
        setMessage("Submission was not confirmed. Use an invented SYN-ID reference only.");
      }
    } catch {
      setMessage("Submission was not confirmed. Refresh status before retrying.");
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Local synthetic identity review" className="flex flex-col gap-2">
    <p>Booking is unavailable until an approved identity review is complete.</p>
    {review && <p role="status">{labels[review.state]}</p>}
    {message && <p role="status">{message}</p>}
    {(review?.state === "not-submitted" || review?.state === "needs-information") && (
      <form onSubmit={submit} className="flex flex-col gap-2">
        <label htmlFor="synthetic-evidence">Synthetic ID reference</label>
        <input id="synthetic-evidence" name="evidence" pattern="SYN-ID-[A-Z0-9]{8}"
          maxLength={15} required autoComplete="off" className="rounded border p-2" />
        <p>Use an invented reference such as SYN-ID-CASE0001. Do not enter real ID information.</p>
        <button type="submit" disabled={busy} className="underline">Submit for review</button>
      </form>
    )}
    <button type="button" disabled={busy} onClick={() => void refresh()} className="underline">
      Refresh review status
    </button>
  </section>;
}
