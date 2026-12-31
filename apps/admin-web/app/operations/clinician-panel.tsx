"use client";
import { useCallback, useEffect, useState } from "react";

type State = "submitted" | "needs-information" | "rejected" | "approved" | "suspended";
type Application = {
  id: string;
  state: State;
  version: number;
  credentialRef: string;
  specialty: "general-practice" | "family-medicine";
  updatedAt: string;
  credentialExpiredAt: string | null;
};
const labels: Record<State, string> = {
  submitted: "Awaiting review",
  "needs-information": "Correction requested",
  rejected: "Rejected",
  approved: "Approved",
  suspended: "Suspended"
};
const choices = {
  submitted: [
    ["request-information", "fixture-correction-needed", "Request correction"],
    ["reject", "fixture-ineligible", "Reject synthetic application"],
    ["approve", "fixture-verified", "Approve synthetic credentials"]
  ],
  approved: [
    ["suspend", "fixture-compliance-suspension", "Suspend clinical access"],
    ["expire", "fixture-credential-expired", "Record verified fixture expiry"]
  ],
  suspended: [["reinstate", "fixture-compliance-cleared", "Reinstate clinical access"]],
  rejected: [],
  "needs-information": []
} satisfies Record<State, string[][]>;

export function ClinicianPanel({ canManage }: { canManage: boolean }) {
  const [rows, setRows] = useState<Application[] | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmSuspend, setConfirmSuspend] = useState<{
    id: string;
    action: string;
    reason: string;
  } | null>(null);
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/operator?view=clinicians", { cache: "no-store" });
      if (!response.ok) {
        setRows(null);
        setMessage("Clinician applications are unavailable.");
        return;
      }
      const body = await response.json();
      setRows(body.data as Application[]);
    } catch {
      setRows(null);
      setMessage("Could not load the clinician queue.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function change(row: Application, action: string, reason: string) {
    setBusy(true);
    setMessage("");
    setConfirmSuspend(null);
    try {
      const response = await fetch("/api/operator", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "module-action",
          module: "clinicians",
          id: row.id,
          command: { version: row.version, action, reason }
        })
      });
      if (response.ok) {
        setMessage("Clinician application updated.");
      } else if (response.status === 409) {
        setMessage(
          "This application changed or an eligibility prerequisite is incomplete. Review the current state."
        );
      } else {
        setMessage("The change was not accepted.");
      }
      await load();
    } catch {
      setMessage("Could not confirm the change. Refresh before trying again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="clinician-onboarding-title" style={{ marginBlock: 24 }}>
      <h2 id="clinician-onboarding-title">Clinician applications</h2>
      <p>
        Local rehearsal only. Review fictional credentials, not real licences or medical records.
      </p>
      <p>
        Approval requires a verified fixture identity and a pre-enrolled clinician authenticator.
        Suspension revokes clinical sessions and closes open slots; existing bookings need
        operational handling.
      </p>
      <button
        type="button"
        onClick={() => {
          setMessage("");
          void load();
        }}
        disabled={busy}
      >
        Refresh clinician applications
      </button>
      {message && <p role="status">{message}</p>}
      {rows?.length === 0 && <p>No synthetic applications.</p>}
      {rows && (
        <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 12 }}>
          {rows.map((row) => (
            <li
              key={row.id}
              className="nh-shell__state-card"
              style={{ border: "1px solid #aab4c2", borderRadius: 12, padding: 16 }}
            >
              <h3>Fixture {row.credentialRef}</h3>
              <p>
                {row.specialty.replace(/-/g, " ")} ·{" "}
                {row.credentialExpiredAt ? "Credential expired" : labels[row.state]} · revision{" "}
                {row.version}
              </p>
              {canManage && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
                  {choices[row.state]?.map(([action, reason, label]) => (
                    <button
                      key={action}
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        ["suspend", "expire"].includes(action)
                          ? setConfirmSuspend({ id: row.id, action, reason })
                          : void change(row, action, reason)
                      }
                    >
                      {label}
                    </button>
                  ))}
                  {confirmSuspend?.id === row.id && (
                    <div role="group" aria-label="Confirm clinician access suspension">
                      <p>
                        Revoke this clinician's access to the target clinic and close unbooked
                        availability?
                      </p>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void change(row, confirmSuspend.action, confirmSuspend.reason)
                        }
                      >
                        Confirm suspension
                      </button>{" "}
                      <button type="button" onClick={() => setConfirmSuspend(null)}>
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
