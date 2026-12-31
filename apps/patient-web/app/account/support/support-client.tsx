"use client";

import { useEffect, useState, type FormEvent } from "react";

const labels = {
  "account-help": "Account assistance",
  "identity-review-help": "Identity review assistance",
  "lost-authenticator": "Lost authenticator assistance",
  "service-complaint": "Fictional service complaint routing"
};
type Kind = keyof typeof labels;
type Case = {
  id: string;
  kind: Kind;
  state: "open" | "triaged" | "awaiting-patient" | "handoff-ready" | "closed" | "cancelled";
  version: number;
  patientAcknowledged: boolean;
};

export function PatientSupport() {
  const [rows, setRows] = useState<Case[] | null>(null);
  const [kind, setKind] = useState<Kind>("account-help");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});

  async function refresh() {
    try {
      const response = await fetch("/api/patient-support", { cache: "no-store" });
      const result = await response.json();
      if (response.ok && Array.isArray(result.data)) setRows(result.data);
      else {
        setRows(null);
        setError("Support is not available for this account or workspace.");
      }
    } catch {
      setRows(null);
      setError("Unable to reach support.");
    }
  }
  useEffect(() => {
    void refresh();
  }, []);

  async function submit(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/patient-support", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      });
      if (!response.ok) {
        setError(
          response.status === 409
            ? "Another open case exists, the case changed, or required verification is missing. Refresh and try again."
            : "The support request was not accepted."
        );
      }
      setConfirmed({});
      await refresh();
    } catch {
      setError("The change could not be confirmed. Refresh before trying again.");
    } finally {
      setBusy(false);
    }
  }
  function request(event: FormEvent) {
    event.preventDefault();
    void submit({ kind });
  }

  return (
    <section
      aria-labelledby="support-heading"
      className="rounded-xl border border-border bg-background p-5"
    >
      <h2 id="support-heading" className="text-h5 font-semibold">
        Request help
      </h2>
      <p>
        Use this screen only while signed in. If you have lost access to your account, a separate
        secure recovery process is required and is not available in this rehearsal. These requests
        cannot unlock accounts. A fictional service complaint is routed to an operator;
        acknowledgement of the handoff does not resolve a real complaint.
      </p>
      <form onSubmit={request} className="my-4 flex flex-col gap-3">
        <label>
          Category
          <select
            className="block w-full rounded border p-2"
            value={kind}
            onChange={(e) => setKind(e.target.value as Kind)}
          >
            {Object.entries(labels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button
          className="nh-button nh-button--secondary"
          type="submit"
          disabled={busy || rows === null}
        >
          Create support request
        </button>
      </form>
      <button
        className="nh-button nh-button--secondary"
        onClick={() => {
          setError("");
          void refresh();
        }}
        disabled={busy}
      >
        Refresh my cases
      </button>
      {error && <p role="alert">{error}</p>}
      <h2 className="mt-5 text-h5 font-semibold">My cases</h2>
      {rows?.length === 0 && <p>No support requests yet.</p>}
      {rows?.map((row) => (
        <article key={row.id} className="my-3 rounded border border-border p-4">
          <h3 className="font-semibold">{labels[row.kind]}</h3>
          <p>
            {row.state.replaceAll("-", " ")} · revision {row.version}
          </p>
          {row.state === "awaiting-patient" && (
            <div className="my-3 flex flex-col gap-2">
              <label>
                <input
                  type="checkbox"
                  checked={Boolean(confirmed[row.id])}
                  onChange={(e) =>
                    setConfirmed((previous) => ({ ...previous, [row.id]: e.target.checked }))
                  }
                />{" "}
                I acknowledge this support handoff only. I do not grant consent to clinical data
                access or an authentication reset.
              </label>
              {row.kind === "lost-authenticator" && (
                <p>
                  A verified identity review and elevated authenticated session are required.
                  Recovery reset is not available here.
                </p>
              )}
              <button
                className="nh-button nh-button--secondary"
                disabled={busy || !confirmed[row.id]}
                onClick={() =>
                  void submit({ id: row.id, action: "acknowledge", version: row.version })
                }
              >
                Acknowledge support handoff
              </button>
            </div>
          )}
          {row.state !== "closed" && row.state !== "cancelled" && (
            <button
              className="nh-button nh-button--secondary"
              disabled={busy}
              onClick={() => void submit({ id: row.id, action: "cancel", version: row.version })}
            >
              Cancel support case
            </button>
          )}
        </article>
      ))}
    </section>
  );
}
