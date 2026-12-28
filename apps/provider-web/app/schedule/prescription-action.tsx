"use client";
import { useState, type FormEvent } from "react";
export function PrescriptionAction({ appointmentId }: { appointmentId: string }) {
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [error, setError] = useState("");
  async function issue(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const r = await fetch("/api/pharmacy-prescription", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          appointmentId,
          sku: f.get("sku"),
          quantity: Number(f.get("quantity")),
          approved: f.get("approved") === "on"
        })
      });
      if (r.ok) setNotice("Fictional prescription signed and available to the patient.");
      else
        setError(
          r.status === 409
            ? "Prescription already exists or the encounter changed."
            : "Prescription not accepted. Check assignment, consent and active visit."
        );
    } catch {
      setError("Unable to confirm prescription.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="provider-panel">
      <h3>Signed fictional prescription</h3>
      <p>Demonstration only. No real medicine, dosing or pharmacy release.</p>
      <form onSubmit={(e) => void issue(e)}>
        <label>
          Fictional medication SKU{" "}
          <input
            name="sku"
            required
            pattern="SYN-MED-[A-Z0-9-]{2,40}"
            placeholder="SYN-MED-EXAMPLE"
          />
        </label>
        <label>
          Quantity <input type="number" name="quantity" min={1} max={1000} required />
        </label>
        <label>
          <input type="checkbox" name="approved" required /> I authorize signing this fictional
          prescription.
        </label>
        <button className="nh-button nh-button--secondary" disabled={busy}>
          Sign fictional prescription
        </button>
      </form>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
