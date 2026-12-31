"use client";
import { useState } from "react";
export function DiagnosticAction({ appointmentId }: { appointmentId: string }) {
  const [testCode, setTest] = useState(""),
    [approved, setApproved] = useState(false),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  async function issue() {
    setBusy(true);
    try {
      const r = await fetch("/api/diagnostics", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ view: "clinician", command: { appointmentId, testCode, approved } })
      });
      setNotice(
        r.ok ? "Fictional diagnostic request issued." : "Request denied or test not configured."
      );
    } catch {
      setNotice("Connection unavailable; verify the request before retry.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h3>Fictional diagnostic order</h3>
      <label>
        Approved fixture test code{" "}
        <input value={testCode} onChange={(e) => setTest(e.target.value)} />
      </label>
      <label>
        <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} />
        Confirm fictional order during this encounter
      </label>
      <button disabled={busy || !approved || !testCode} onClick={() => void issue()}>
        Issue order
      </button>
      <p role="status">{notice}</p>
    </section>
  );
}
