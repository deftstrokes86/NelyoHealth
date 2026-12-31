"use client";
import {
  ProfessionalRecoveryLink,
  ProfessionalAuthenticatorInput
} from "@nelyohealth/ui-foundation";
import { ProfessionalAccountPreferences } from "@nelyohealth/ui-foundation";
import { useEffect, useState, useRef, type FormEvent } from "react";
import { SecureProfessionalForm } from "../../src/components/secure-professional-form";
import { InventoryOperationsPanel } from "./inventory-operations-panel";
type Branch = { branchId: string; name: string; branchLabel?: string };
type Stock = {
  sku: string;
  strength: string;
  dosageForm: string;
  onHand: number;
  reserved: number;
  unitPriceMinor: number;
  version: number;
  stockUpdatedAt: string;
};
type Order = {
  id: string;
  state: string;
  version: number;
  quantity: number;
  method: string;
  sku: string | null;
  deliveryCandidate?: string;
  instructions: string;
  prescriptionStatus: string;
  fulfilmentAuthorized: boolean;
  batchBlocked?: boolean;
};
export function PharmacyWorkspace({ clinical }: { clinical: boolean }) {
  const endpoint = clinical ? "/api/pharmacist" : "/api/pharmacy-operations";
  const [step, setStep] = useState("loading"),
    [branches, setBranches] = useState<Branch[]>([]),
    [branch, setBranch] = useState(""),
    [stock, setStock] = useState<Stock[]>([]),
    [orders, setOrders] = useState<Order[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [edit, setEdit] = useState<Stock | null>(null),
    [proof, setProof] = useState<Record<string, string>>({}),
    [inventoryRevision, setInventoryRevision] = useState(0),
    [view, setView] = useState("overview"),
    [stockQuery, setStockQuery] = useState(""),
    [stockSort, setStockSort] = useState("sku"),
    [orderQuery, setOrderQuery] = useState(""),
    [orderFilter, setOrderFilter] = useState("all");
  const activeOrders = orders.filter(
    (o) => !["received", "rejected", "cancelled", "delivery-failed"].includes(o.state)
  );
  const pending = orders.filter(
    (o) =>
      o.batchBlocked ||
      (clinical && ["submitted", "fixture-paid"].includes(o.state)) ||
      (!clinical && o.state === "fixture-paid" && o.fulfilmentAuthorized) ||
      o.state === "dispensed"
  ).length;
  const visibleStock = stock
    .filter((s) =>
      [s.sku, s.strength, s.dosageForm].some((x) =>
        x.toLowerCase().includes(stockQuery.toLowerCase().trim())
      )
    )
    .sort((a, b) =>
      stockSort === "quantity"
        ? a.onHand - b.onHand
        : stockSort === "price"
          ? a.unitPriceMinor - b.unitPriceMinor
          : a.sku.localeCompare(b.sku)
    );
  const visibleOrders = orders.filter(
    (o) =>
      (orderFilter === "all" ||
        (orderFilter === "active" && activeOrders.includes(o)) ||
        o.state === orderFilter) &&
      [o.sku ?? "", o.state, o.method].some((x) =>
        x.toLowerCase().includes(orderQuery.toLowerCase().trim())
      )
  );

  const refreshSeq = useRef(0);
  async function api(view: string, branchId?: string) {
    return fetch(endpoint + "?view=" + view + (branchId ? "&branch=" + branchId : ""), {
      cache: "no-store"
    });
  }
  function clearAccess(status: number) {
    refreshSeq.current++;
    setBranches([]);
    setBranch("");
    setStock([]);
    setOrders([]);
    setEdit(null);
    setProof({});
    if (status === 401 || status === 403) {
      if (step === "workspace")
        setError("Your session ended or your access changed. Sign in again.");
      setStep("sign-in");
    } else {
      setError("Workspace unavailable. Your private information is hidden.");
      setStep("unavailable");
    }
  }
  async function workspace() {
    const r = await api("branches");
    if (!r.ok) {
      clearAccess(r.status);
      return;
    }
    const data: Branch[] = (await r.json()).data;
    setBranches(data);
    setBranch((prev) => (data.some((x) => x.branchId === prev) ? prev : (data[0]?.branchId ?? "")));
    setStep("workspace");
  }
  async function refresh(b = branch) {
    if (!b) return;
    const request = ++refreshSeq.current;
    const [s, o] = await Promise.all([api("inventory", b), api("orders", b)]);
    if (request !== refreshSeq.current) return;
    if (!s.ok || !o.ok) {
      clearAccess(
        [401, 403].includes(s.status) ? s.status : [401, 403].includes(o.status) ? o.status : 503
      );
      return;
    }
    const [stocks, orderRows] = await Promise.all([s.json(), o.json()]);
    if (request !== refreshSeq.current) return;
    setStock(stocks.data);
    setOrders(orderRows.data);
    setInventoryRevision((x) => x + 1);
  }
  useEffect(() => {
    void workspace().catch(() => clearAccess(503));
  }, []);
  useEffect(() => {
    if (step === "workspace") void refresh(branch).catch(() => clearAccess(503));
  }, [branch, step]);
  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      });
      if (!r.ok) {
        if (step === "workspace" && [401, 403].includes(r.status)) {
          clearAccess(r.status);
          return;
        }
        setError(
          r.status === 409 ? "Order or stock changed; refresh and verify." : "Action not accepted."
        );
        return;
      }
      if (body.action === "start") setStep("authenticator");
      else if (body.action === "cancel-challenge") setStep("sign-in");
      else if (body.action === "complete") await workspace();
      else if (body.action === "sign-out") {
        refreshSeq.current++;
        setBranches([]);
        setStock([]);
        setOrders([]);
        setStep("sign-in");
      } else {
        setEdit(null);
        setProof({});
        await refresh();
      }
    } catch {
      if (step === "workspace") clearAccess(503);
      else setError("Unable to confirm action.");
    } finally {
      setBusy(false);
    }
  }
  function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void post(
      step === "authenticator"
        ? { action: "complete", code: f.get("code") }
        : { action: "start", email: f.get("email"), password: f.get("password") }
    );
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void post({
      action: "stock",
      branch,
      command: {
        sku: f.get("sku"),
        strength: f.get("strength"),
        dosageForm: f.get("form"),
        onHand: Number(f.get("count")),
        unitPriceMinor: Number(f.get("price")),
        version: edit?.version ?? 0,
        ...(!edit && Number(f.get("count")) > 0
          ? { openingBatch: f.get("openingBatch"), openingExpiry: f.get("openingExpiry") }
          : {})
      }
    });
  }
  const act = (o: Order, action: string) =>
    void post({
      action: "order",
      branch,
      orderId: o.id,
      command: {
        action,
        version: o.version,
        ...(action === "handoff" ? { code: proof[o.id] } : {})
      }
    });
  return (
    <main className="nh-shell provider-schedule pharmacy-console">
      <header className="ph-header">
        <span className="ph-eyebrow">NelyoHealth · Pharmacy</span>
        <h1>{clinical ? "Pharmacist workspace" : "Pharmacy operations workspace"}</h1>
        <p>
          {clinical
            ? "Review prescriptions, authorize fulfilment, and keep care moving."
            : "Maintain branch inventory and coordinate approved orders without clinical authority."}
        </p>
        <span className="ph-badge">Synthetic rehearsal · No live transactions</span>
      </header>
      {step === "loading" && <p role="status">Opening secure pharmacy workspace…</p>}
      {error && <p role="alert">{error}</p>}
      {step === "unavailable" && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setError("");
            void workspace().catch(() => clearAccess(503));
          }}
        >
          Retry workspace access
        </button>
      )}
      {(step === "sign-in" || step === "authenticator") && (
        <SecureProfessionalForm className="ph-login" onSubmit={login} busy={busy}>
          <h2>{step === "sign-in" ? "Secure sign-in" : "Verify your authenticator"}</h2>
          <p>Use your individual account; permissions are branch-specific.</p>
          {step === "sign-in" ? (
            <>
              <label>
                Email address
                <input name="email" type="email" autoComplete="username" required />
              </label>
              <label>
                Password
                <input name="password" type="password" autoComplete="current-password" required />
              </label>
            </>
          ) : (
            <ProfessionalAuthenticatorInput
              availabilityEndpoint={
                "/api/staff-settings?view=recovery-mode&workspace=" +
                (clinical ? "pharmacist" : "pharmacyOperations")
              }
            />
          )}
          {step === "sign-in" && (
            <ProfessionalRecoveryLink workspace={clinical ? "pharmacist" : "pharmacyOperations"} />
          )}
          <button disabled={busy}>{step === "sign-in" ? "Sign in" : "Verify authenticator"}</button>
          {step === "authenticator" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void post({ action: "cancel-challenge" })}
            >
              Start sign-in again
            </button>
          )}
        </SecureProfessionalForm>
      )}
      {step === "workspace" && (
        <>
          <ProfessionalAccountPreferences
            endpoint={
              "/api/staff-settings?workspace=" + (clinical ? "pharmacist" : "pharmacyOperations")
            }
          />
          <div className="ph-toolbar">
            <button onClick={() => void post({ action: "sign-out" })} disabled={busy}>
              Sign out
            </button>
            <label>
              Branch
              <select
                disabled={busy}
                value={branch}
                onChange={(e) => {
                  refreshSeq.current++;
                  setBranch(e.target.value);
                  setStock([]);
                  setOrders([]);
                  setEdit(null);
                  setProof({});
                  setStockQuery("");
                  setOrderQuery("");
                  setView("overview");
                }}
              >
                {branches.map((b) => (
                  <option key={b.branchId} value={b.branchId}>
                    {b.branchLabel ?? b.name} · {b.branchId.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
            <button onClick={() => void refresh().catch(() => clearAccess(503))} disabled={busy}>
              Refresh workspace
            </button>
          </div>
          <nav aria-label="Pharmacy work areas" className="ph-nav">
            {[
              ["overview", "Overview"],
              ["inventory", "Inventory"],
              ["batch", "Batch controls"],
              ["orders", "Orders"]
            ].map(([id, label]) => (
              <button key={id} aria-pressed={view === id} onClick={() => setView(id)}>
                {label}
              </button>
            ))}
          </nav>
          <div className="ph-metrics" aria-label="Branch overview">
            <div className="ph-metric">
              <span>Medication SKUs</span>
              <strong>{stock.length}</strong>
            </div>
            <div className="ph-metric">
              <span>Physical stock units</span>
              <strong>{stock.reduce((n, s) => n + s.onHand, 0)}</strong>
            </div>
            <div className="ph-metric" data-tone="positive">
              <span>Reserved units</span>
              <strong>{stock.reduce((n, s) => n + s.reserved, 0)}</strong>
            </div>
            <div className="ph-metric" data-tone="warning">
              <span>Orders requiring action</span>
              <strong>{pending}</strong>
            </div>
          </div>
          <section className="provider-panel" hidden={view !== "overview" && view !== "inventory"}>
            <h2>Inventory</h2>
            <p>
              Maintain the medication catalog and branch prices. Physical stock changes are recorded
              in the batch controls.
            </p>
            <form key={edit?.sku ?? "new"} onSubmit={save}>
              <label>
                Medication SKU
                <input name="sku" defaultValue={edit?.sku} readOnly={!!edit} required />
              </label>
              <label>
                Strength
                <input name="strength" defaultValue={edit?.strength} readOnly={!!edit} required />
              </label>
              <label>
                Dosage form
                <input name="form" defaultValue={edit?.dosageForm} readOnly={!!edit} required />
              </label>
              <label>
                On-hand units
                <input
                  type="number"
                  name="count"
                  min={0}
                  defaultValue={edit?.onHand ?? 0}
                  readOnly={!!edit}
                  required
                />
              </label>
              {!edit && (
                <>
                  <label>
                    Opening batch code
                    <input name="openingBatch" placeholder="SYN-LOT-001" />
                  </label>
                  <label>
                    Opening batch expiry
                    <input type="date" name="openingExpiry" />
                  </label>
                </>
              )}
              <label>
                Unit price in kobo
                <input
                  type="number"
                  name="price"
                  min={1}
                  defaultValue={edit?.unitPriceMinor}
                  required
                />
              </label>
              <button disabled={busy}>Save stock</button>
              <button type="button" onClick={() => setEdit(null)}>
                New medication
              </button>
            </form>
            <div className="ph-search">
              <label>
                Search medication
                <input
                  type="search"
                  value={stockQuery}
                  onChange={(e) => setStockQuery(e.target.value)}
                  placeholder="SKU, strength, or dosage form"
                />
              </label>
              <label>
                Sort inventory
                <select
                  aria-label="Sort inventory"
                  value={stockSort}
                  onChange={(e) => setStockSort(e.target.value)}
                >
                  <option value="sku">Medication SKU</option>
                  <option value="quantity">Lowest physical stock</option>
                  <option value="price">Lowest price</option>
                </select>
              </label>
            </div>
            {visibleStock.length === 0 && (
              <p className="ph-empty">
                {stock.length
                  ? "No medication matches your filters."
                  : "No medications yet. Create a SKU or record an opening batch."}
              </p>
            )}
            <ul>
              {visibleStock.map((s) => (
                <li key={s.sku}>
                  {s.sku} · {s.strength} · {s.dosageForm} · {s.onHand} on hand · {s.reserved}{" "}
                  reserved · ₦{(s.unitPriceMinor / 100).toFixed(2)}{" "}
                  <button onClick={() => setEdit(s)}>Edit {s.sku}</button>
                </li>
              ))}
            </ul>
          </section>
          <div hidden={view !== "overview" && view !== "batch"}>
            <InventoryOperationsPanel
              key={branch}
              endpoint={endpoint}
              branch={branch}
              clinical={clinical}
              revision={inventoryRevision}
              onChange={() => void refresh()}
            />
          </div>
          <section
            className="provider-panel ph-orders"
            hidden={view !== "overview" && view !== "orders"}
          >
            <h2>Prescription orders</h2>
            <p>
              {activeOrders.length} active orders. Review blocked inventory and approved handoffs
              before taking action.
            </p>
            <div className="ph-search">
              <label>
                Search orders
                <input
                  type="search"
                  value={orderQuery}
                  onChange={(e) => setOrderQuery(e.target.value)}
                  placeholder="SKU, status, fulfilment method"
                />
              </label>
              <label>
                Order status
                <select
                  aria-label="Order status"
                  value={orderFilter}
                  onChange={(e) => setOrderFilter(e.target.value)}
                >
                  <option value="all">All orders</option>
                  <option value="active">Active orders</option>
                  {[
                    "submitted",
                    "clarification",
                    "accepted",
                    "fixture-paid",
                    "dispensed",
                    "handed-off",
                    "received",
                    "delivery-failed",
                    "cancelled",
                    "rejected"
                  ].map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {visibleOrders.length === 0 && (
              <p className="ph-empty">
                {orders.length ? "No orders match your filters." : "No prescription orders yet."}
              </p>
            )}
            <ul>
              {visibleOrders.map((o) => (
                <li key={o.id}>
                  <h3>{o.sku ?? "Awaiting pharmacist authorization"}</h3>
                  {o.batchBlocked && (
                    <p role="alert">
                      Reserved batch blocked: stop fulfilment and request inventory reconciliation.
                    </p>
                  )}
                  <p>
                    {o.quantity} units · {o.method} · {o.state}
                  </p>
                  <span
                    className="ph-order-status"
                    data-alert={o.batchBlocked || o.state === "delivery-failed"}
                  >
                    {o.batchBlocked ? "Inventory review required" : o.state.replaceAll("-", " ")}
                  </span>
                  {clinical && (
                    <p>
                      {o.instructions} · prescription {o.prescriptionStatus}
                    </p>
                  )}
                  {!clinical && o.state === "fixture-paid" && !o.fulfilmentAuthorized && (
                    <p>Awaiting pharmacist fulfilment authorization.</p>
                  )}
                  {o.deliveryCandidate && (
                    <p>Selected delivery candidate: {o.deliveryCandidate} (not dispatched)</p>
                  )}
                  {clinical && o.state === "submitted" && (
                    <>
                      <button disabled={busy} onClick={() => act(o, "accept")}>
                        Accept prescription
                      </button>
                      <button disabled={busy} onClick={() => act(o, "clarify")}>
                        Request clarification
                      </button>
                      <button disabled={busy} onClick={() => act(o, "reject")}>
                        Reject order
                      </button>
                    </>
                  )}
                  {clinical && o.state === "clarification" && (
                    <button disabled={busy} onClick={() => act(o, "reject")}>
                      Reject order
                    </button>
                  )}
                  {clinical && o.state === "fixture-paid" && !o.batchBlocked && (
                    <button disabled={busy} onClick={() => act(o, "authorize-fulfilment")}>
                      Authorize staff fulfilment
                    </button>
                  )}
                  {o.state === "fixture-paid" && o.fulfilmentAuthorized && (
                    <p>Pharmacist authorization recorded.</p>
                  )}
                  {o.state === "fixture-paid" &&
                    !o.batchBlocked &&
                    (clinical || o.fulfilmentAuthorized) && (
                      <button disabled={busy} onClick={() => act(o, "dispense")}>
                        {clinical ? "Record fictional dispense" : "Record authorized preparation"}
                      </button>
                    )}
                  {o.state === "dispensed" && (
                    <>
                      <label>
                        Pickup proof code
                        <input
                          value={proof[o.id] ?? ""}
                          onChange={(e) => setProof((x) => ({ ...x, [o.id]: e.target.value }))}
                        />
                      </label>
                      <button disabled={busy || !proof[o.id]} onClick={() => act(o, "handoff")}>
                        Confirm pickup or courier handoff
                      </button>
                    </>
                  )}
                  {o.state === "handed-off" && (
                    <button disabled={busy} onClick={() => act(o, "delivery-failed")}>
                      Report failed delivery
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </main>
  );
}
