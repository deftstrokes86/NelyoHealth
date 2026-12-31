"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, useTransition, type FormEvent } from "react";

export function VisitActions({
  appointmentId,
  canStart,
  canComplete
}: {
  appointmentId: string;
  canStart: boolean;
  canComplete: boolean;
}) {
  const router = useRouter();
  const helpId = useId();
  const [busy, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [status, setStatus] = useState<"idle" | "signed" | "started" | "expired" | "error">("idle");
  const [error, setError] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => setHydrated(true), []);
  const pending = busy || refreshing;

  async function submit(event: FormEvent<HTMLFormElement>, action: "start" | "complete") {
    event.preventDefault();
    if (pending || !hydrated || blocked) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setStatus("idle");
    setError("");

    const payload =
      action === "complete"
        ? {
            privateNote: form.get("privateNote"),
            patientSummary: form.get("patientSummary"),
            nextSteps: form.get("nextSteps"),
            approvedForPatient: form.get("reviewed") === "on"
          }
        : {};
    try {
      const response = await fetch(`/api/appointments/${appointmentId}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (response.ok) {
        setStatus(action === "complete" ? "signed" : "started");
        startRefresh(() => router.refresh());
      } else if (response.status === 401) {
        setStatus("expired");
      } else {
        if (response.status !== 422 && response.status !== 429) setBlocked(true);
        setStatus("error");
        setError(
          response.status === 422
            ? "Enter a clinical note, patient summary, and next steps (1–4,000 characters each)."
            : response.status === 429
              ? "Too many requests. Please wait before trying again."
              : "We couldn’t confirm the update. Refresh the schedule before trying again."
        );
      }
    } catch {
      setBlocked(true);
      setStatus("error");
      setError("We couldn’t confirm the update. Refresh the schedule before trying again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="provider-actions" aria-busy={pending}>
      {status === "signed" && <p role="status">Visit signed and summary released.</p>}
      {status === "started" && <p role="status">Visit started.</p>}
      {status === "expired" && (
        <p role="alert">
          Your session ended. <Link href="/sign-in">Sign in again</Link> to continue.
        </p>
      )}
      {status === "error" && (
        <p className="provider-error" role="alert">
          {error}{" "}
          <a className="provider-link-button" href="/schedule">
            Refresh schedule
          </a>
        </p>
      )}
      {canStart && status !== "started" && (
        <form
          method="post"
          action={`/api/appointments/${appointmentId}/start`}
          onSubmit={(event) => void submit(event, "start")}
        >
          <button
            className="nh-button nh-button--primary"
            type="submit"
            disabled={!hydrated || pending || blocked || status === "expired"}
          >
            {pending ? "Please wait…" : "Start visit"}
          </button>
        </form>
      )}
      {canComplete && status !== "signed" && (
        <form
          className="provider-form provider-visit-form"
          method="post"
          action={`/api/appointments/${appointmentId}/complete`}
          onSubmit={(event) => void submit(event, "complete")}
        >
          <fieldset disabled={!hydrated || pending || blocked} className="provider-form">
            <legend>Document the visit</legend>
            <label className="nh-field">
              <span className="nh-field__label">Private clinical note</span>
              <textarea
                name="privateNote"
                className="nh-field__input"
                rows={4}
                maxLength={4000}
                required
                autoComplete="off"
                aria-describedby={helpId}
              />
              <span className="nh-field__hint" id={helpId}>
                Not shared with the patient.
              </span>
            </label>
            <label className="nh-field">
              <span className="nh-field__label">Patient summary</span>
              <textarea
                name="patientSummary"
                className="nh-field__input"
                rows={3}
                maxLength={4000}
                required
                autoComplete="off"
              />
            </label>
            <label className="nh-field">
              <span className="nh-field__label">Next steps</span>
              <textarea
                name="nextSteps"
                className="nh-field__input"
                rows={3}
                maxLength={4000}
                required
                autoComplete="off"
              />
            </label>
            <label className="provider-consent">
              <input type="checkbox" name="reviewed" required />
              <span>I’ve reviewed the follow-up and approve sharing it with this patient.</span>
            </label>
            <div>
              <button
                className="nh-button nh-button--primary"
                type="submit"
                disabled={!hydrated || pending || blocked || status === "expired"}
              >
                {pending ? "Please wait…" : "Sign and complete visit"}
              </button>
            </div>
          </fieldset>
        </form>
      )}
    </div>
  );
}
