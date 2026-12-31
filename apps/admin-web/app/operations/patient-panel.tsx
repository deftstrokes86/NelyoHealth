"use client";

import { useEffect, useState } from "react";

type Case = {
  id: string;
  kind: "account-help" | "identity-review-help" | "lost-authenticator" | "service-complaint";
  state: "open" | "triaged" | "awaiting-patient" | "handoff-ready" | "closed" | "cancelled";
  version: number;
  patientAcknowledged: boolean;
  updatedAt: string;
  recoveryResetAvailable: false;
};

const caseLabels: Record<Case["kind"], string> = {
  "account-help": "Account assistance",
  "identity-review-help": "Identity review assistance",
  "lost-authenticator": "Lost authenticator handoff",
  "service-complaint": "Fictional service complaint handoff (not a resolution)"
};

export function PatientPanel({ canManage }: { canManage: boolean }) {
  const [cases, setCases] = useState<Case[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      const r = await fetch("/api/operator?view=patients", { cache: "no-store" });
      if (!r.ok) {
        setCases(null);
        setError("Patient support is unavailable for this workspace.");
        return;
      }
      const result = await r.json();
      if (!Array.isArray(result.data)) {
        setCases(null);
        setError("Patient support is unavailable.");
        return;
      }
      setCases(result.data);
    } catch {
      setCases(null);
      setError("Unable to load support cases.");
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function update(row: Case, action: "triage" | "route" | "close") {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/operator", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "module-action",
          module: "patients",
          id: row.id,
          command: { action, version: row.version }
        })
      });
      if (!response.ok) {
        setError(
          response.status === 409
            ? "The case changed or a required independent identity review or patient acknowledgement is missing."
            : "This support action was not accepted."
        );
      }
      await refresh();
    } catch {
      setError("The case change could not be confirmed. Refresh before trying again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="patient-support-heading">
      <h2 id="patient-support-heading">Patient account support</h2>
      <p>
        Patient-created synthetic cases only. Operators can triage and route support, then close a
        handoff after the patient acknowledges it. This does not change clinical consent, approve
        identities, reveal medical records, or disable authenticators.
      </p>
      <button
        onClick={() => {
          setError("");
          void refresh();
        }}
        disabled={busy}
      >
        Refresh patient support
      </button>
      {error && <p role="alert">{error}</p>}
      {cases?.length === 0 && <p>No patient support cases in this workspace.</p>}
      {cases?.map((row) => (
        <article
          key={row.id}
          style={{ border: "1px solid #d7dce5", borderRadius: 8, padding: 12, margin: "12px 0" }}
        >
          <h3>{caseLabels[row.kind]}</h3>
          <p>
            Case {row.id} · {row.state.replaceAll("-", " ")} · revision {row.version}
          </p>
          <p>Patient acknowledgement: {row.patientAcknowledged ? "Recorded" : "Not recorded"}</p>
          {row.kind === "lost-authenticator" && (
            <p>
              Recovery reset unavailable. Routing requires the independent reviewer’s existing
              approved identity record; the patient must acknowledge with an elevated personal
              session.
            </p>
          )}
          {canManage && row.state === "open" && (
            <button disabled={busy} onClick={() => void update(row, "triage")}>
              Triage support case
            </button>
          )}
          {canManage && row.state === "triaged" && (
            <button disabled={busy} onClick={() => void update(row, "route")}>
              Route support handoff
            </button>
          )}
          {canManage && row.state === "handoff-ready" && (
            <button disabled={busy} onClick={() => void update(row, "close")}>
              Close support case
            </button>
          )}
        </article>
      ))}
    </section>
  );
}
