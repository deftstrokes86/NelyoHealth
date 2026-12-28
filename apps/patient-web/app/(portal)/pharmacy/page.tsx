"use client";
import { useEffect, useState } from "react";
type Rx = { id: string; name: string; quantity: string };
type Offer = {
  token: string;
  providerDisplayName: string;
  quantity: number;
  totalPriceMinor: number;
  expiresAt: string;
  pickupAvailable: boolean;
  deliveryAvailable: boolean;
};
type Hold = {
  id: string;
  prescriptionId: string;
  providerDisplayName: string;
  totalPriceMinor: number;
  state: string;
  method: string;
  expiresAt: string;
  orderId?: string;
  batchBlocked?: boolean;
  orderState?: string;
  orderVersion?: number;
  deliveryCandidate?: string;
};
const money = (minor: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(minor / 100);
export default function PharmacyPage() {
  const [prescriptions, setPrescriptions] = useState<Rx[]>([]),
    [holds, setHolds] = useState<Hold[]>([]),
    [selected, setSelected] = useState(""),
    [offers, setOffers] = useState<Offer[] | null>(null),
    [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [available, setAvailable] = useState(false),
    [candidate, setCandidate] = useState<Record<string, string>>({}),
    [pickupCode, setPickupCode] = useState<Record<string, string>>({}),
    [offerFilter, setOfferFilter] = useState("all"),
    [offerSort, setOfferSort] = useState("price"),
    [historyFilter, setHistoryFilter] = useState("all");
  const visibleOffers = (offers ?? [])
    .filter(
      (o) =>
        offerFilter === "all" ||
        (offerFilter === "pickup" ? o.pickupAvailable : o.deliveryAvailable)
    )
    .sort((a, b) =>
      offerSort === "price"
        ? a.totalPriceMinor - b.totalPriceMinor
        : a.providerDisplayName.localeCompare(b.providerDisplayName)
    );
  const visibleHolds = holds.filter(
    (h) =>
      historyFilter === "all" ||
      (historyFilter === "active"
        ? h.state === "reserved" || ["dispensed", "handed-off"].includes(h.orderState ?? "")
        : h.state !== "reserved" && !["dispensed", "handed-off"].includes(h.orderState ?? ""))
  );
  const steps = ["submitted", "accepted", "fixture-paid", "dispensed", "handed-off", "received"];

  async function load() {
    const r = await fetch("/api/pharmacy", { cache: "no-store" });
    if (!r.ok) {
      setAvailable(false);
      setError("Pharmacy rehearsal is unavailable for this account.");
      return;
    }
    const data = (await r.json()).data;
    setPrescriptions(data.prescriptions);
    setHolds(data.holds);
    setAvailable(true);
    setSelected((prev) =>
      data.prescriptions.some((x: Rx) => x.id === prev) ? prev : (data.prescriptions[0]?.id ?? "")
    );
  }
  useEffect(() => {
    void load()
      .catch(() => setError("Unable to load prescriptions."))
      .finally(() => setBusy(false));
  }, []);
  async function command(action: string, body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/pharmacy", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, command: body })
      });
      if (!r.ok) {
        setError(
          r.status === 409
            ? "Availability or price changed. Search again."
            : "This request could not be confirmed."
        );
        setOffers(null);
        return;
      }
      if (action === "discover") setOffers((await r.json()).data);
      else {
        const result = await r.json();
        if (result.data?.pickupCode && typeof body.holdId === "string")
          setPickupCode((x) => ({ ...x, [String(body.holdId)]: result.data.pickupCode }));
        if (body.action === "receive" && typeof body.holdId === "string")
          setPickupCode((x) => ({ ...x, [String(body.holdId)]: "" }));
        setOffers(null);
        await load();
      }
    } catch {
      setError("Unable to confirm this request.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="ph-patient">
      <header className="ph-patient-hero">
        <span className="ph-tag">NelyoHealth · Pharmacy</span>
        <h1>Prescription pharmacy search</h1>
        <p>
          Find eligible stock nearby, choose a pickup or delivery option, and track your
          prescription from review to receipt.
        </p>
        <span className="ph-tag">Fictional rehearsal · No real charges or dispatch</span>
      </header>
      <div className="ph-steps" aria-label="How pharmacy fulfilment works">
        <div className="ph-step">
          <strong>1 · Find stock</strong>
          <span>Search verified pharmacies within 4 km.</span>
        </div>
        <div className="ph-step">
          <strong>2 · Review & reserve</strong>
          <span>Compare prices and authorize sharing.</span>
        </div>
        <div className="ph-step">
          <strong>3 · Receive</strong>
          <span>Follow pharmacist approval and secure handover.</span>
        </div>
      </div>
      {busy && !available && <p role="status">Loading your prescriptions…</p>}
      {error && <p role="alert">{error}</p>}
      {available && (
        <section className="ph-patient-card">
          <h2 className="text-xl font-semibold">Your prescriptions</h2>
          {prescriptions.length === 0 ? (
            <p>No eligible fictional prescriptions.</p>
          ) : (
            <>
              <label>
                Prescription{" "}
                <select
                  value={selected}
                  onChange={(e) => {
                    setSelected(e.target.value);
                    setOffers(null);
                  }}
                >
                  {prescriptions.map((rx) => (
                    <option key={rx.id} value={rx.id}>
                      {rx.name} · {rx.quantity} units
                    </option>
                  ))}
                </select>
              </label>
              <p>
                Search verified stock within 4 km of the fictional location. Exact branch and pickup
                details stay protected.
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />{" "}
                I authorize this fictional location search.
              </label>
              <button
                type="button"
                disabled={busy || !consent || !selected}
                onClick={() =>
                  void command("discover", {
                    prescriptionId: selected,
                    latitude: 0,
                    longitude: 0,
                    locationAuthorized: true
                  })
                }
              >
                Find pharmacies within 4 km
              </button>
              {offers && (
                <section>
                  <h2 className="text-xl font-semibold">Available pharmacies</h2>
                  {offers.length === 0 ? (
                    <p>No verified pharmacy matched this prescription and stock within 4 km.</p>
                  ) : (
                    <>
                      <div className="ph-controls">
                        <label>
                          Fulfilment option
                          <select
                            aria-label="Fulfilment option"
                            value={offerFilter}
                            onChange={(e) => setOfferFilter(e.target.value)}
                          >
                            <option value="all">All options</option>
                            <option value="pickup">Pickup</option>
                            <option value="delivery">Delivery</option>
                          </select>
                        </label>
                        <label>
                          Sort pharmacy offers
                          <select
                            aria-label="Sort pharmacy offers"
                            value={offerSort}
                            onChange={(e) => setOfferSort(e.target.value)}
                          >
                            <option value="price">Lowest price</option>
                            <option value="name">Pharmacy name</option>
                          </select>
                        </label>
                      </div>
                      {visibleOffers.length === 0 && (
                        <p className="ph-empty">No offers match the selected fulfilment option.</p>
                      )}
                      <ul className="ph-offers">
                        {visibleOffers.map((o) => (
                          <li key={o.token} className="rounded border p-4">
                            <h3 className="font-semibold">{o.providerDisplayName}</h3>
                            <p className="ph-price">
                              {o.quantity} units · {money(o.totalPriceMinor)}
                            </p>
                            <p>
                              Stock available at search. Quote expires{" "}
                              {new Date(o.expiresAt).toLocaleTimeString()}.
                            </p>
                            {o.pickupAvailable && (
                              <button
                                disabled={busy}
                                onClick={() =>
                                  void command("reserve", { token: o.token, method: "pickup" })
                                }
                              >
                                Reserve for pharmacy pickup
                              </button>
                            )}
                            {o.deliveryAvailable && (
                              <button
                                disabled={busy}
                                onClick={() =>
                                  void command("reserve", { token: o.token, method: "delivery" })
                                }
                              >
                                Reserve for delivery
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </section>
              )}
            </>
          )}
          <section>
            <h2 className="text-xl font-semibold">Stock reservations</h2>
            <button disabled={busy} onClick={() => void load()}>
              Refresh order status
            </button>
            <label>
              Reservation history
              <select
                aria-label="Reservation history"
                value={historyFilter}
                onChange={(e) => setHistoryFilter(e.target.value)}
              >
                <option value="all">All reservations</option>
                <option value="active">Active</option>
                <option value="closed">Closed</option>
              </select>
            </label>
            {holds.length === 0 ? (
              <p>No reservations yet.</p>
            ) : (
              <ul>
                {visibleHolds.map((h) => (
                  <li key={h.id} className="rounded border p-4">
                    <h3>{h.providerDisplayName}</h3>
                    <p>
                      {money(h.totalPriceMinor)} · {h.method} · {h.state}
                    </p>
                    {h.orderState && <p>Order status: {h.orderState}</p>}
                    {h.orderState && (
                      <div className="ph-timeline" aria-label="Order progress">
                        {steps.map((state, index) => (
                          <span key={state} data-done={index <= steps.indexOf(h.orderState!)}>
                            {state.replaceAll("-", " ")}
                          </span>
                        ))}
                      </div>
                    )}
                    {pickupCode[h.id] && (
                      <p className="ph-proof">
                        One-time fictional pickup code (save before leaving):{" "}
                        <code aria-label="Fictional pickup code">{pickupCode[h.id]}</code>
                      </p>
                    )}

                    {h.batchBlocked && (
                      <p role="alert">
                        Reserved stock needs pharmacy review. Do not proceed until availability is
                        reconfirmed.
                      </p>
                    )}
                    {h.state === "reserved" && !h.orderId && !h.batchBlocked && (
                      <>
                        {h.method === "delivery" && (
                          <label>
                            Delivery candidate (mock only; no app launched)
                            <select
                              value={candidate[h.id] ?? ""}
                              onChange={(e) =>
                                setCandidate((x) => ({ ...x, [h.id]: e.target.value }))
                              }
                            >
                              <option value="">Select candidate</option>
                              <option value="uber">Uber</option>
                              <option value="bolt">Bolt</option>
                              <option value="indrive">inDrive</option>
                            </select>
                          </label>
                        )}
                        <button
                          disabled={busy || (h.method === "delivery" && !candidate[h.id])}
                          onClick={() =>
                            void command("order", {
                              holdId: h.id,
                              action: "share",
                              version: 0,
                              ...(h.method === "delivery" ? { candidate: candidate[h.id] } : {})
                            })
                          }
                        >
                          Authorize prescription sharing with selected pharmacy
                        </button>
                      </>
                    )}
                    {h.orderState === "accepted" && !h.batchBlocked && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          void command("order", {
                            holdId: h.id,
                            action: "fixture-pay",
                            version: h.orderVersion
                          })
                        }
                      >
                        Simulate order payment (no charge)
                      </button>
                    )}
                    {["fixture-paid", "dispensed"].includes(h.orderState ?? "") && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          void command("order", {
                            holdId: h.id,
                            action: "recover-proof",
                            version: h.orderVersion
                          })
                        }
                      >
                        Replace lost pickup code
                      </button>
                    )}
                    {h.orderState === "handed-off" && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          void command("order", {
                            holdId: h.id,
                            action: "receive",
                            version: h.orderVersion
                          })
                        }
                      >
                        Confirm medication received
                      </button>
                    )}
                    {h.orderState === "delivery-failed" && (
                      <p>
                        Delivery failed. Support reconciliation required; no automatic stock return.
                      </p>
                    )}
                    {h.state === "reserved" &&
                      !["fixture-paid", "dispensed", "handed-off"].includes(h.orderState ?? "") && (
                        <>
                          <p>
                            Expires {new Date(h.expiresAt).toLocaleTimeString()}. No payment
                            collected or medication released.
                          </p>
                          <button
                            disabled={busy}
                            onClick={() => void command("release", { holdId: h.id })}
                          >
                            Release reservation
                          </button>
                        </>
                      )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </section>
      )}
    </main>
  );
}
