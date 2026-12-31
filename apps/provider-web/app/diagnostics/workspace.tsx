"use client";
import { ProfessionalAccountPreferences } from "@nelyohealth/ui-foundation";
import { LaboratorySignIn } from "./sign-in";
import { useEffect, useState } from "react";
type Request = {
  requestId: string;
  branchId?: string;
  clinicalOrderRef?: string;
  consultationRef?: string;
  testCode: string;
  state: string;
  version: number;
  specimenRef?: string;
  criticalReviewRequired?: boolean;
  result?: string;
};
export function DiagnosticsWorkspace() {
  const [view, setView] = useState<"staff" | "clinician">("staff"),
    [requests, setRequests] = useState<Request[]>([]),
    [error, setError] = useState(""),
    [value, setValue] = useState<Record<string, string>>({}),
    [specimen, setSpecimen] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState(false);
  const [accessState, setAccessState] = useState<
    "unknown" | "authorized" | "denied" | "unavailable"
  >("unknown");
  async function load(v = view) {
    setRequests([]);
    const r = await fetch("/api/diagnostics?view=" + v, { cache: "no-store" });
    if (!r.ok) {
      if (v === "staff") setAccessState([401, 403].includes(r.status) ? "denied" : "unavailable");
      setError("This view is unavailable for your current role or tenant.");
      return;
    }
    if (v === "staff") setAccessState("authorized");
    setError("");
    setRequests((await r.json()).data.requests);
  }
  useEffect(() => {
    void load(view).catch(() => {
      setRequests([]);
      if (view === "staff") setAccessState("unavailable");
      setError("Connection unavailable.");
    });
  }, [view]);
  async function command(r: Request, action: string) {
    setBusy(true);
    try {
      const response = await fetch("/api/diagnostics", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          view: "staff",
          command: {
            requestId: r.requestId,
            branchId: r.branchId,
            version: r.version,
            action,
            specimenRef: ["collect", "reject", "result"].includes(action)
              ? specimen[r.requestId]
              : r.specimenRef,
            ...(action === "result" ? { result: value[r.requestId] } : {})
          }
        })
      });
      await load();
      if (!response.ok)
        setError("The action was denied or the request changed. Review the latest state.");
    } catch {
      setRequests([]);
      setAccessState("unavailable");
      setError("Connection unavailable. Reload before retrying.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="provider-shell">
      <h1>Diagnostics workspace</h1>
      <a href="/diagnostics/management">Fictional branch and credential management</a>
      <p>Local fictional records only. Clinical and payment services are not active.</p>
      <label>
        Workspace{" "}
        <select
          value={view}
          onChange={(e) => setView(e.target.value === "staff" ? "staff" : "clinician")}
        >
          <option value="staff">Laboratory work queue</option>
          <option value="clinician">Ordering clinician results</option>
        </select>
      </label>
      {view === "staff" && (
        <LaboratorySignIn
          view="staff"
          accessState={accessState}
          onSignedIn={() =>
            void load("staff").catch(() => {
              setRequests([]);
              setAccessState("unavailable");
            })
          }
        />
      )}
      {view === "staff" && accessState === "authorized" && (
        <ProfessionalAccountPreferences endpoint="/api/staff-settings?workspace=labStaff" />
      )}
      <p role="status">{error}</p>
      {requests.map((r) => (
        <article key={r.requestId} className="provider-card">
          <h2>{r.testCode}</h2>
          <p>{r.state}</p>
          {r.consultationRef && <p>Consultation: {r.consultationRef}</p>}
          {r.result && <p>Fictional result: {r.result}</p>}
          {view === "staff" && (
            <>
              {["booked", "recollection-required"].includes(r.state) && (
                <>
                  <p>Required specimen reference: {r.specimenRef}</p>
                  <label>
                    Confirm specimen reference{" "}
                    <input
                      value={specimen[r.requestId] ?? ""}
                      onChange={(e) => setSpecimen({ ...specimen, [r.requestId]: e.target.value })}
                    />
                  </label>
                  <button disabled={busy} onClick={() => void command(r, "collect")}>
                    Record collection
                  </button>
                </>
              )}
              {r.state === "collected" && (
                <>
                  <p>Required specimen reference: {r.specimenRef}</p>
                  <label>
                    Confirm specimen reference{" "}
                    <input
                      value={specimen[r.requestId] ?? ""}
                      onChange={(e) => setSpecimen({ ...specimen, [r.requestId]: e.target.value })}
                    />
                  </label>
                  <label>
                    Fictional result{" "}
                    <input
                      placeholder="SYN-RESULT-123"
                      value={value[r.requestId] ?? ""}
                      onChange={(e) => setValue({ ...value, [r.requestId]: e.target.value })}
                    />
                  </label>
                  <button disabled={busy} onClick={() => void command(r, "result")}>
                    Submit for independent review
                  </button>
                  <button disabled={busy} onClick={() => void command(r, "reject")}>
                    Reject specimen
                  </button>
                </>
              )}
              {r.state === "review" && (
                <button disabled={busy} onClick={() => void command(r, "review")}>
                  Verify result (qualified reviewer)
                </button>
              )}
              {r.state === "released" && (
                <button disabled={busy} onClick={() => void command(r, "correct")}>
                  Request independently reviewed correction
                </button>
              )}
              {r.state === "verified" &&
                (r.criticalReviewRequired ? (
                  <p role="status">
                    Critical fixture held for independently approved escalation; release blocked. No
                    live notification was sent.
                  </p>
                ) : (
                  <button disabled={busy} onClick={() => void command(r, "release")}>
                    Release to patient
                  </button>
                ))}
            </>
          )}
        </article>
      ))}
    </main>
  );
}
