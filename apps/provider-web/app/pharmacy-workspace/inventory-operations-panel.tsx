"use client";
import { useEffect, useState, type FormEvent } from "react";
type Stock = {
  id: string;
  sku: string;
  version: number;
  reorderPoint: number;
  onHand: number;
  reserved: number;
  available: number;
  blocked: number;
  stale: number;
  nearExpiry: number;
  reconciliation: "matched" | "review-required";
};
type Lot = {
  id: string;
  inventoryId: string;
  sku: string;
  batchCode: string;
  expiry: string;
  onHand: number;
  reserved: number;
  quarantined: boolean;
  version: number;
  supplier: string | null;
};
type Supplier = { id: string; name: string; reference: string; active: boolean };
type Transfer = {
  id: string;
  sourceBranch: string;
  destinationBranch: string;
  sku: string;
  batchCode: string;
  quantity: number;
  state: string;
  version: number;
};
type Count = {
  id: string;
  batchId: string;
  batchCode: string;
  sku: string;
  expected: number;
  observed: number;
  state: string;
  reason: string;
  countedByMe: boolean;
};
type State = {
  stock: Stock[];
  lots: Lot[];
  suppliers: Supplier[];
  transfers: Transfer[];
  targets: { id: string; sku: string; branch: string }[];
  counts: Count[];
  movements: { id: string; batchCode: string; kind: string; delta: number; at: string }[];
};
export function InventoryOperationsPanel({
  endpoint,
  branch,
  clinical,
  revision,
  onChange
}: {
  endpoint: string;
  branch: string;
  clinical: boolean;
  revision: number;
  onChange: () => void;
}) {
  const [data, setData] = useState<State | null>(null),
    [sku, setSku] = useState(""),
    [batch, setBatch] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [view, setView] = useState("all"),
    [query, setQuery] = useState(""),
    [healthFilter, setHealthFilter] = useState("all"),
    [sort, setSort] = useState("expiry"),
    [supplierFilter, setSupplierFilter] = useState("all"),
    [countFilter, setCountFilter] = useState("all"),
    [transferFilter, setTransferFilter] = useState("all"),
    [selectedStocks, setSelectedStocks] = useState<string[]>([]),
    [selectedLots, setSelectedLots] = useState<string[]>([]),
    [bulkPoint, setBulkPoint] = useState(""),
    [bulkStockConfirmed, setBulkStockConfirmed] = useState(false),
    [bulkLotConfirmed, setBulkLotConfirmed] = useState(false),
    [stockVersions, setStockVersions] = useState<Record<string, number>>({}),
    [lotVersions, setLotVersions] = useState<Record<string, number>>({});
  const toggle = (values: string[], id: string) =>
    values.includes(id) ? values.filter((x) => x !== id) : [...values, id];
  const stockSelectionCurrent = selectedStocks.every((id) =>
    data?.stock.some((s) => s.id === id && s.version === stockVersions[id])
  );
  const lotSelectionCurrent = selectedLots.every((id) =>
    data?.lots.some((l) => l.id === id && l.version === lotVersions[id] && !l.quarantined)
  );
  const matches = (value: string) => value.toLowerCase().includes(query.trim().toLowerCase());
  const show = (key: string) => view === "all" || view === key;
  const visibleStock = (data?.stock ?? [])
    .filter(
      (s) =>
        matches(s.sku) &&
        (healthFilter === "all" ||
          (healthFilter === "low" && s.available <= s.reorderPoint) ||
          (healthFilter === "blocked" && s.blocked > 0) ||
          (healthFilter === "near" && s.nearExpiry > 0) ||
          (healthFilter === "stale" && s.stale > 0) ||
          (healthFilter === "reconciliation" && s.reconciliation === "review-required"))
    )
    .sort((a, b) => (sort === "quantity" ? a.available - b.available : a.sku.localeCompare(b.sku)));
  const visibleLots = (data?.lots ?? [])
    .filter(
      (l) =>
        matches(l.sku + " " + l.batchCode) &&
        (healthFilter !== "blocked" ||
          l.quarantined ||
          l.expiry <= new Date().toISOString().slice(0, 10))
    )
    .sort((a, b) =>
      sort === "quantity"
        ? a.onHand - b.onHand
        : sort === "sku"
          ? a.sku.localeCompare(b.sku)
          : a.expiry.localeCompare(b.expiry)
    );

  async function load() {
    if (!branch) return;
    const r = await fetch(endpoint + "?view=inventory-advanced&branch=" + branch, {
      cache: "no-store"
    });
    if (!r.ok) {
      setData(null);
      setError("Detailed inventory unavailable.");
      return;
    }
    const d: State = (await r.json()).data;
    setData(d);
    setSku((x) => (d.stock.some((s) => s.id === x) ? x : (d.stock[0]?.id ?? "")));
    setBatch((x) => (d.lots.some((s) => s.id === x) ? x : (d.lots[0]?.id ?? "")));
  }
  useEffect(() => {
    void load().catch(() => setError("Unable to load stock ledger."));
  }, [branch, revision]);
  async function command(action: string, params: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "inventory-advanced",
          branch,
          command: { action, ...params }
        })
      });
      if (!r.ok) {
        setError(
          r.status === 409
            ? "Stock or command changed. Refresh and reconcile."
            : "Action not accepted."
        );
        return;
      }
      const result = (await r.json()).data;
      setNotice(
        "Inventory command recorded: " +
          result.state +
          (result.count ? " · " + result.count + " items" : "")
      );
      if (action.startsWith("bulk-")) {
        setSelectedStocks([]);
        setSelectedLots([]);
        setBulkStockConfirmed(false);
        setBulkLotConfirmed(false);
      }

      await load();
      onChange();
    } catch {
      setError("Unable to confirm inventory command.");
    } finally {
      setBusy(false);
    }
  }
  const inv = data?.stock.find((s) => s.id === sku),
    lot = data?.lots.find((s) => s.id === batch);
  const form =
    (action: string, fn: (f: FormData) => Record<string, unknown>) =>
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      void command(action, fn(new FormData(e.currentTarget)));
    };
  return (
    <section className="provider-panel">
      <h2>Batch inventory control</h2>
      <p>
        Fictional inventory only. Expired or quarantined batches cannot be offered or dispensed.
        Stock movements are recorded rather than silently overwriting counts.
      </p>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <button disabled={busy} onClick={() => void load()}>
        Refresh batch ledger
      </button>
      {data && (
        <>
          <nav className="ph-nav" aria-label="Inventory work areas">
            {[
              ["all", "All inventory"],
              ["health", "Stock health"],
              ["suppliers", "Suppliers"],
              ["receipts", "Receipts"],
              ["batches", "Batch register"],
              ["transfers", "Transfers"],
              ["counts", "Reconciliation"],
              ["ledger", "Movement ledger"]
            ].map(([id, label]) => (
              <button key={id} aria-pressed={view === id} onClick={() => setView(id)}>
                {label}
              </button>
            ))}
          </nav>
          <div className="ph-search">
            <label>
              Search stock and batches
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Medication SKU or lot code"
              />
            </label>
            <label>
              Stock health filter
              <select
                aria-label="Stock health filter"
                value={healthFilter}
                onChange={(e) => setHealthFilter(e.target.value)}
              >
                <option value="all">All stock</option>
                <option value="low">Low stock</option>
                <option value="blocked">Blocked stock</option>
                <option value="near">Near expiry</option>
                <option value="stale">Stale observation</option>
                <option value="reconciliation">Reconciliation required</option>
              </select>
            </label>
            <label>
              Sort batch and stock results
              <select
                aria-label="Sort batch and stock results"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
              >
                <option value="expiry">Earliest expiry</option>
                <option value="sku">Medication SKU</option>
                <option value="quantity">Lowest quantity</option>
              </select>
            </label>
          </div>
          <div className="ph-subpanel" hidden={!show("health")}>
            <h3>Stock health and alerts</h3>
            {data.stock.length === 0 && <p>Add a medication SKU first.</p>}
            <ul>
              {visibleStock.map((s) => (
                <li key={s.id}>
                  <label className="ph-list-select">
                    <input
                      type="checkbox"
                      aria-label={"Select inventory " + s.sku}
                      checked={selectedStocks.includes(s.id)}
                      onChange={() => {
                        setSelectedStocks((x) => toggle(x, s.id));
                        setStockVersions((x) => ({ ...x, [s.id]: s.version }));
                        setBulkStockConfirmed(false);
                      }}
                    />
                    <span>
                      {s.sku}: {s.available} available · {s.reserved} reserved · {s.blocked} blocked
                      · {s.stale} stale observation · {s.nearExpiry} near expiry{" "}
                      {s.available <= s.reorderPoint && <strong> Low-stock alert</strong>}
                      {s.reconciliation === "review-required" && (
                        <strong> Reconciliation required — availability blocked</strong>
                      )}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {visibleStock.length === 0 && (
              <p className="ph-empty">No stock matches these filters.</p>
            )}
            {selectedStocks.length > 0 && (
              <div className="ph-bulk">
                <strong>
                  {selectedStocks.length} medication SKU(s) selected · bulk reorder threshold
                </strong>
                {!stockSelectionCurrent && (
                  <p role="alert">Selection changed. Clear and select again before applying.</p>
                )}
                <label>
                  Bulk reorder threshold
                  <input
                    type="number"
                    min={0}
                    value={bulkPoint}
                    onChange={(e) => setBulkPoint(e.target.value)}
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={bulkStockConfirmed}
                    onChange={(e) => setBulkStockConfirmed(e.target.checked)}
                  />{" "}
                  Confirm threshold update for selected SKUs.
                </label>
                <button
                  disabled={
                    busy || !bulkStockConfirmed || bulkPoint === "" || !stockSelectionCurrent
                  }
                  onClick={() =>
                    void command("bulk-reorder", {
                      point: Number(bulkPoint),
                      confirmed: true,
                      entries: data.stock
                        .filter((s) => selectedStocks.includes(s.id))
                        .map((s) => ({ id: s.id, version: stockVersions[s.id] }))
                    })
                  }
                >
                  Apply bulk reorder threshold
                </button>
                <button
                  className="ph-secondary"
                  onClick={() => {
                    setSelectedStocks([]);
                    setBulkStockConfirmed(false);
                  }}
                >
                  Clear stock selection
                </button>
              </div>
            )}
          </div>
          <div className="ph-subpanel" hidden={!show("suppliers")}>
            <h3>Supplier directory</h3>
            <label>
              Supplier status
              <select
                aria-label="Supplier status"
                value={supplierFilter}
                onChange={(e) => setSupplierFilter(e.target.value)}
              >
                <option value="all">All suppliers</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </label>
            <form
              onSubmit={form("supplier-add", (f) => ({
                name: f.get("name"),
                reference: f.get("reference")
              }))}
            >
              <label>
                Fictional supplier name
                <input name="name" placeholder="SYN-Supplier" required />
              </label>
              <label>
                Supplier reference
                <input name="reference" placeholder="SYN-SUP-001" required />
              </label>
              <button disabled={busy}>Add supplier</button>
            </form>
            <ul>
              {data.suppliers
                .filter(
                  (s) =>
                    supplierFilter === "all" || (supplierFilter === "active" ? s.active : !s.active)
                )
                .map((s) => (
                  <li key={s.id}>
                    {s.name} · {s.reference} · {s.active ? "active" : "inactive"}{" "}
                    {s.active && (
                      <button
                        disabled={busy}
                        onClick={() => void command("supplier-disable", { supplierId: s.id })}
                      >
                        Disable {s.name}
                      </button>
                    )}
                  </li>
                ))}
            </ul>
          </div>
          <div className="ph-subpanel" hidden={!show("receipts")}>
            <h3>Receive and replenish stock</h3>
            <p>
              Choose a catalog item and an active supplier. Batch code, expiry and quantity are
              required.
            </p>
            <label>
              Inventory SKU
              <select
                aria-label="Inventory SKU"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
              >
                {data.stock.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.sku}
                  </option>
                ))}
              </select>
            </label>
            {inv && (
              <>
                <form
                  key={inv.id + ":" + inv.version}
                  onSubmit={form("reorder", (f) => ({
                    inventoryId: inv.id,
                    version: inv.version,
                    point: Number(f.get("point"))
                  }))}
                >
                  <label>
                    Low-stock threshold
                    <input
                      name="point"
                      type="number"
                      min={0}
                      defaultValue={inv.reorderPoint}
                      required
                    />
                  </label>
                  <button disabled={busy}>Set reorder threshold</button>
                </form>
                <form
                  onSubmit={form("receive", (f) => ({
                    inventoryId: inv.id,
                    version: inv.version,
                    batchCode: f.get("batch"),
                    expiry: f.get("expiry"),
                    supplierId: f.get("supplier"),
                    quantity: Number(f.get("qty"))
                  }))}
                >
                  <label>
                    Receipt batch code
                    <input name="batch" placeholder="SYN-LOT-002" required />
                  </label>
                  <label>
                    Receipt expiry
                    <input name="expiry" type="date" required />
                  </label>
                  <label>
                    Receipt supplier
                    <select name="supplier" required>
                      <option value="">Select active supplier</option>
                      {data.suppliers
                        .filter((s) => s.active)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Receipt quantity
                    <input type="number" name="qty" min={1} required />
                  </label>
                  <button disabled={busy}>Record batch receipt</button>
                </form>
              </>
            )}
          </div>
          <div
            className="ph-subpanel"
            hidden={!(show("batches") || show("transfers") || show("counts"))}
          >
            <h3>Batch register, transfer and stocktake</h3>
            <p>
              Choose a batch to quarantine, count or move to another branch. Reservations are
              protected.
            </p>
            <ul>
              {visibleLots.map((l) => (
                <li key={l.id}>
                  <label className="ph-list-select">
                    <input
                      type="checkbox"
                      aria-label={"Select batch " + l.batchCode}
                      disabled={l.quarantined}
                      checked={selectedLots.includes(l.id)}
                      onChange={() => {
                        setSelectedLots((x) => toggle(x, l.id));
                        setLotVersions((x) => ({ ...x, [l.id]: l.version }));
                        setBulkLotConfirmed(false);
                      }}
                    />
                    <span>
                      {l.sku} · {l.batchCode} · expiry {l.expiry} · {l.onHand} on hand ·{" "}
                      {l.reserved} reserved · {l.supplier ?? "opening balance"}{" "}
                      {l.quarantined && "· quarantined"}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {visibleLots.length === 0 && <p className="ph-empty">No batches match your filters.</p>}
            {selectedLots.length > 0 && (
              <div className="ph-bulk">
                <strong>{selectedLots.length} batch(es) selected</strong>
                {!lotSelectionCurrent && (
                  <p role="alert">
                    Batch selection changed. Clear and select again before quarantine.
                  </p>
                )}
                <p>
                  Quarantine removes the selected lots from availability and blocks affected orders.
                  It does not delete stock.
                </p>
                <label>
                  <input
                    type="checkbox"
                    checked={bulkLotConfirmed}
                    onChange={(e) => setBulkLotConfirmed(e.target.checked)}
                  />{" "}
                  Confirm quarantine for these selected batches.
                </label>
                <button
                  className="ph-danger"
                  disabled={busy || !bulkLotConfirmed || !lotSelectionCurrent}
                  onClick={() =>
                    void command("bulk-quarantine", {
                      confirmed: true,
                      entries: data.lots
                        .filter((l) => selectedLots.includes(l.id))
                        .map((l) => ({ id: l.id, version: lotVersions[l.id] }))
                    })
                  }
                >
                  Quarantine selected batches
                </button>
                <button
                  className="ph-secondary"
                  onClick={() => {
                    setSelectedLots([]);
                    setBulkLotConfirmed(false);
                  }}
                >
                  Clear batch selection
                </button>
              </div>
            )}
            <label>
              Batch selected
              <select
                aria-label="Batch selected"
                value={batch}
                onChange={(e) => setBatch(e.target.value)}
              >
                {data.lots.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.sku} / {l.batchCode}
                  </option>
                ))}
              </select>
            </label>
            {lot && (
              <>
                <button
                  disabled={busy || lot.quarantined}
                  onClick={() =>
                    void command("quarantine", { batchId: lot.id, version: lot.version })
                  }
                >
                  Quarantine selected batch
                </button>
                <form
                  onSubmit={form("count", (f) => ({
                    batchId: lot.id,
                    version: lot.version,
                    observed: Number(f.get("observed")),
                    reason: f.get("reason")
                  }))}
                >
                  <label>
                    Observed physical count
                    <input name="observed" type="number" min={0} required />
                  </label>
                  <label>
                    Count reason
                    <select name="reason">
                      <option value="routine-count">Routine count</option>
                      <option value="damage">Damage</option>
                      <option value="expiry">Expiry</option>
                      <option value="variance">Variance</option>
                    </select>
                  </label>
                  <button disabled={busy}>Submit stocktake</button>
                </form>
                {data.targets.filter((t) => t.sku === lot.sku).length === 0 ? (
                  <p>
                    No matching SKU at another verified branch. Standalone pharmacies do not need
                    transfers.
                  </p>
                ) : (
                  <form
                    onSubmit={form("transfer-send", (f) => ({
                      batchId: lot.id,
                      version: lot.version,
                      destinationInventoryId: f.get("destination"),
                      quantity: Number(f.get("qty"))
                    }))}
                  >
                    <label>
                      Destination branch SKU
                      <select name="destination" required>
                        {data.targets
                          .filter((t) => t.sku === lot.sku)
                          .map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.branch} / {t.sku}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label>
                      Transfer quantity
                      <input name="qty" type="number" min={1} required />
                    </label>
                    <button disabled={busy}>Record transfer dispatch</button>
                  </form>
                )}
              </>
            )}
          </div>
          <div className="ph-subpanel" hidden={!show("transfers")}>
            <h3>Transfers</h3>
            <label>
              Transfer status
              <select
                aria-label="Transfer status"
                value={transferFilter}
                onChange={(e) => setTransferFilter(e.target.value)}
              >
                {["all", "in-transit", "received", "returned"].map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
            {data.transfers.length === 0 && (
              <p className="ph-empty">
                No transfers yet. Standalone branches can disregard this view.
              </p>
            )}
            <ul>
              {data.transfers
                .filter((t) => transferFilter === "all" || t.state === transferFilter)
                .map((t) => (
                  <li key={t.id}>
                    {t.sku} / {t.batchCode} · {t.quantity} units · {t.state}
                    {t.state === "in-transit" && t.destinationBranch === branch && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          void command("transfer-receive", { transferId: t.id, version: t.version })
                        }
                      >
                        Confirm physical transfer receipt
                      </button>
                    )}
                    {t.state === "in-transit" && t.sourceBranch === branch && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          void command("transfer-return", { transferId: t.id, version: t.version })
                        }
                      >
                        Confirm stock physically returned
                      </button>
                    )}
                  </li>
                ))}
            </ul>
          </div>
          <div className="ph-subpanel" hidden={!show("counts")}>
            <h3>Stocktake and reconciliation</h3>
            <label>
              Count status
              <select
                aria-label="Count status"
                value={countFilter}
                onChange={(e) => setCountFilter(e.target.value)}
              >
                {["all", "pending", "reconciled", "rejected", "stale"].map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
            {data.counts.length === 0 && <p className="ph-empty">No stocktakes recorded.</p>}
            <ul>
              {data.counts
                .filter((c) => countFilter === "all" || c.state === countFilter)
                .map((c) => (
                  <li key={c.id}>
                    {c.sku} / {c.batchCode}: expected {c.expected}, observed {c.observed} ·{" "}
                    {c.state} · {c.reason}
                    {clinical && c.state === "pending" && !c.countedByMe && (
                      <>
                        <button
                          disabled={busy}
                          onClick={() => void command("review-count", { countId: c.id })}
                        >
                          Approve count reconciliation
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => void command("reject-count", { countId: c.id })}
                        >
                          Reject count
                        </button>
                      </>
                    )}
                    {c.state === "pending" && c.countedByMe && (
                      <span> · independent review required</span>
                    )}
                  </li>
                ))}
            </ul>
          </div>
          <div className="ph-subpanel" hidden={!show("ledger")}>
            <h3>Stock movement ledger</h3>
            <p>Reference-only history of physical stock changes. Entries are not editable.</p>
            {data.movements.length === 0 && (
              <p className="ph-empty">No recorded stock movements.</p>
            )}
            <ul>
              {data.movements.map((m) => (
                <li key={m.id}>
                  {m.batchCode} · {m.kind} · delta {m.delta} · {new Date(m.at).toLocaleString()}
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </section>
  );
}
