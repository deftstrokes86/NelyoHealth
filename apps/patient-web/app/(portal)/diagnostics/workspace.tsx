"use client";
import { useEffect, useState } from "react";
type Request = {
  requestId: string;
  testCode: string;
  state: string;
  version: number;
  priceMinor: number | null;
  shareWithClinician: boolean;
  clinicianOrdered: boolean;
  providerDisplayName?: string;
  appointmentTime?: string;
  specimenRef?: string;
  result?: string;
  resultVersion?: number;
  correctionPending?: boolean;
};
type Offer = {
  token: string;
  providerDisplayName: string;
  appointmentTime: string;
  priceMinor: number;
};
const money = (v: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(v / 100);
export function DiagnosticsWorkspace() {
  const [requests, setRequests] = useState<Request[]>([]),
    [catalog, setCatalog] = useState<{ code: string; display_name: string }[]>([]),
    [code, setCode] = useState(""),
    [offers, setOffers] = useState<Offer[]>([]),
    [selected, setSelected] = useState(""),
    [lat, setLat] = useState("0"),
    [lng, setLng] = useState("0"),
    [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function load() {
    const r = await fetch("/api/diagnostics", { cache: "no-store" });
    if (!r.ok) {
      setError("Diagnostics are unavailable for this account.");
      return;
    }
    const d = (await r.json()).data;
    setRequests(d.requests);
    setCatalog(d.catalog);
    setCode((old) => old || d.catalog[0]?.code || "");
  }
  useEffect(() => {
    void load().catch(() => setError("Unable to load diagnostic requests."));
  }, []);
  async function send(action: string, command: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/diagnostics", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, command })
      });
      if (!r.ok) {
        setError(
          r.status === 409
            ? "The request changed. Refresh and try again."
            : "The request could not be confirmed."
        );
        setOffers([]);
        await load();
        return;
      }
      const data = (await r.json()).data;
      if (action === "discover") {
        setOffers(data.offers);
        setSelected(String(command.requestId));
        if (!data.offers.length) setError("No verified fictional appointments within 4 km.");
      } else {
        setOffers([]);
        await load();
      }
    } catch {
      setError("Connection unavailable. Reload to check the saved state before retrying.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto max-w-4xl space-y-6 p-4">
      <h1 className="text-h3 font-semibold">Laboratory and diagnostics</h1>
      <p>
        Local fictional rehearsal only. No real clinical testing, payment, or home collection is
        available.
      </p>
      <p role="status" aria-live="polite">
        {error}
      </p>
      <section className="rounded border p-4 space-y-3">
        <h2 className="font-semibold">Request an eligible fictional test</h2>
        <label>
          Test{" "}
          <select value={code} onChange={(e) => setCode(e.target.value)}>
            {catalog.map((x) => (
              <option key={x.code} value={x.code}>
                {x.display_name}
              </option>
            ))}
          </select>
        </label>
        <button
          className="nh-button nh-button--primary"
          disabled={!code || busy}
          onClick={() => void send("request", { testCode: code })}
        >
          Request test
        </button>
      </section>
      <section className="rounded border p-4 space-y-3">
        <h2 className="font-semibold">Fictional location for matching</h2>
        <label>
          Latitude{" "}
          <input type="number" step="any" value={lat} onChange={(e) => setLat(e.target.value)} />
        </label>
        <label>
          Longitude{" "}
          <input type="number" step="any" value={lng} onChange={(e) => setLng(e.target.value)} />
        </label>
        <label>
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />{" "}
          Allow the fictional location to be used for this search
        </label>
        <p>
          Location is not saved. Exact laboratory location stays protected before simulated booking.
        </p>
      </section>
      <section aria-label="Diagnostic requests" className="space-y-3">
        {requests.map((r) => (
          <article key={r.requestId} className="rounded border p-4 space-y-2">
            <h2 className="font-semibold">{r.testCode}</h2>
            <p>Status: {r.state}</p>
            {r.priceMinor !== null && <p>Fixture total: {money(r.priceMinor)}</p>}
            {r.providerDisplayName && (
              <p>
                {r.providerDisplayName} ·{" "}
                {r.appointmentTime && new Date(r.appointmentTime).toLocaleString()}
              </p>
            )}
            {r.specimenRef && (
              <p>
                Specimen reference: <code>{r.specimenRef}</code>
              </p>
            )}
            {r.result && (
              <p>
                Reviewed fictional result (version {r.resultVersion}): {r.result}
                {r.correctionPending ? " · Correction pending independent review." : ""}
              </p>
            )}
            {r.state === "requested" && (
              <button
                className="nh-button nh-button--secondary"
                disabled={busy || !consent}
                onClick={() =>
                  void send("discover", {
                    requestId: r.requestId,
                    latitude: Number(lat),
                    longitude: Number(lng),
                    locationAuthorized: true
                  })
                }
              >
                Find laboratories within 4 km
              </button>
            )}
            {r.state === "selected" && (
              <button
                className="nh-button nh-button--primary"
                disabled={busy}
                onClick={() =>
                  void send("command", {
                    requestId: r.requestId,
                    version: r.version,
                    action: "fixture-pay"
                  })
                }
              >
                Simulate payment and book
              </button>
            )}
            {["requested", "selected"].includes(r.state) && (
              <button
                disabled={busy}
                className="nh-button nh-button--secondary"
                onClick={() =>
                  void send("command", {
                    requestId: r.requestId,
                    version: r.version,
                    action: "cancel"
                  })
                }
              >
                Cancel request
              </button>
            )}
            {r.clinicianOrdered && (
              <button
                disabled={busy}
                className="nh-button nh-button--secondary"
                onClick={() =>
                  void send("command", {
                    requestId: r.requestId,
                    version: r.version,
                    action: "share",
                    share: !r.shareWithClinician
                  })
                }
              >
                {r.shareWithClinician
                  ? "Withdraw clinician sharing"
                  : "Allow ordering clinician to view result"}
              </button>
            )}
            {selected === r.requestId &&
              offers.map((o) => (
                <div key={o.token} className="rounded border p-3">
                  <p>
                    {o.providerDisplayName} · {money(o.priceMinor)} ·{" "}
                    {new Date(o.appointmentTime).toLocaleString()}
                  </p>
                  <button
                    disabled={busy}
                    className="nh-button nh-button--primary"
                    onClick={() =>
                      void send("command", {
                        requestId: r.requestId,
                        version: r.version,
                        action: "select",
                        token: o.token
                      })
                    }
                  >
                    Select appointment
                  </button>
                </div>
              ))}
          </article>
        ))}
      </section>
    </main>
  );
}
