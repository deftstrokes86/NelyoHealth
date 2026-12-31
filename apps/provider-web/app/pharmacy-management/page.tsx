"use client";
import {
  ProfessionalRecoveryLink,
  ProfessionalAuthenticatorInput
} from "@nelyohealth/ui-foundation";
import { ProfessionalAccountPreferences } from "@nelyohealth/ui-foundation";
import { useEffect, useState, type FormEvent } from "react";
import { SecureProfessionalForm } from "../../src/components/secure-professional-form";
type Branch = {
  id: string;
  name: string;
  branchLabel?: string;
  verified: boolean;
  status: string;
  onHand: number;
  reserved: number;
  unassignedOrders: number;
};
type Staff = {
  id: string;
  email: string;
  credential: string;
  employment: string;
  branches: string[];
  mfaReady: boolean;
  staffKind: string;
};
export default function PharmacyManagement() {
  const [step, setStep] = useState("loading"),
    [branches, setBranches] = useState<Branch[]>([]),
    [staff, setStaff] = useState<Staff[]>([]),
    [branch, setBranch] = useState(""),
    [person, setPerson] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [view, setView] = useState("overview"),
    [staffSearch, setStaffSearch] = useState(""),
    [staffFilter, setStaffFilter] = useState("all"),
    [branchFilter, setBranchFilter] = useState("all");
  const visibleStaff = staff.filter(
    (p) =>
      (staffFilter === "all" || p.staffKind === staffFilter || p.employment === staffFilter) &&
      [p.email, p.staffKind, p.employment].some((x) =>
        x.toLowerCase().includes(staffSearch.trim().toLowerCase())
      )
  );

  function clearAccess(status: number) {
    setBranches([]);
    setStaff([]);
    setBranch("");
    setPerson("");
    setConfirmed(false);
    if (status === 401 || status === 403) {
      if (step === "workspace")
        setError("Your session ended or your access changed. Sign in again.");
      setStep("sign-in");
    } else {
      setError("Workspace unavailable. Your private information is hidden.");
      setStep("unavailable");
    }
  }
  async function refresh() {
    const r = await fetch("/api/pharmacy-management", { cache: "no-store" });
    if (!r.ok) {
      clearAccess(r.status);
      return;
    }
    const data = (await r.json()).data;
    setBranches(data.branches);
    setStaff(data.staff);
    setBranch((prev) =>
      data.branches.some((x: Branch) => x.id === prev)
        ? prev
        : (data.branches.find((x: Branch) => x.verified)?.id ?? "")
    );
    setStep("workspace");
  }
  useEffect(() => {
    void refresh().catch(() => clearAccess(503));
  }, []);
  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch("/api/pharmacy-management", {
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
          r.status === 409
            ? "Staff or branch state changed; refresh and verify."
            : "Action not accepted."
        );
        return;
      }
      const data = await r.json();
      if (body.action === "start") setStep("authenticator");
      else if (body.action === "cancel-challenge") setStep("sign-in");
      else if (body.action === "sign-out") {
        setStep("sign-in");
        setBranches([]);
        setStaff([]);
      } else {
        if (data.data?.action)
          setNotice(
            "Staff action recorded; " +
              data.data.rerouted +
              " outstanding order(s) returned to their branch queue."
          );
        if (data.data?.verified === false)
          setNotice("Branch request recorded; verification required.");
        setConfirmed(false);
        await refresh();
      }
    } catch {
      if (step === "workspace") clearAccess(503);
      else setError("Unable to confirm action.");
    } finally {
      setBusy(false);
    }
  }
  const login = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void post(
      step === "authenticator"
        ? { action: "complete", code: f.get("code") }
        : { action: "start", email: f.get("email"), password: f.get("password") }
    );
  };
  const manage = (action: string) =>
    void post({
      action: "staff",
      command: { accountId: person, action, ...(action === "offboard" ? {} : { branchId: branch }) }
    });
  return (
    <main className="nh-shell provider-schedule pharmacy-console">
      <header className="ph-header">
        <span className="ph-eyebrow">NelyoHealth · Organization</span>
        <h1>Pharmacy head office</h1>
        <p>
          One organization, multiple branches. Synthetic only; professional and premises credential
          review remains with authorized reviewers. Management does not grant access to prescription
          contents.
        </p>
        <span className="ph-badge">Synthetic rehearsal · business oversight</span>
      </header>
      {step === "loading" && <p role="status">Opening secure head office…</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {step === "unavailable" && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setError("");
            void refresh().catch(() => clearAccess(503));
          }}
        >
          Retry workspace access
        </button>
      )}
      {(step === "sign-in" || step === "authenticator") && (
        <SecureProfessionalForm className="ph-login" onSubmit={login} busy={busy}>
          <h2>
            {step === "sign-in" ? "Secure administrator sign-in" : "Verify your authenticator"}
          </h2>
          {step === "sign-in" ? (
            <>
              <label>
                Email address
                <input type="email" name="email" autoComplete="username" required />
              </label>
              <label>
                Password
                <input type="password" name="password" autoComplete="current-password" required />
              </label>
            </>
          ) : (
            <ProfessionalAuthenticatorInput
              availabilityEndpoint={
                "/api/staff-settings?view=recovery-mode&workspace=pharmacyManagement"
              }
            />
          )}
          {step === "sign-in" && <ProfessionalRecoveryLink workspace="pharmacyManagement" />}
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
          <ProfessionalAccountPreferences endpoint="/api/staff-settings?workspace=pharmacyManagement" />
          <div className="ph-toolbar">
            <button disabled={busy} onClick={() => void post({ action: "sign-out" })}>
              Sign out
            </button>
            <button disabled={busy} onClick={() => void refresh().catch(() => clearAccess(503))}>
              Refresh head office
            </button>
          </div>
          <nav className="ph-nav" aria-label="Head office work areas">
            {[
              ["overview", "Overview"],
              ["branches", "Branches"],
              ["staff", "Staff access"]
            ].map(([id, label]) => (
              <button key={id} aria-pressed={view === id} onClick={() => setView(id)}>
                {label}
              </button>
            ))}
          </nav>
          <div className="ph-metrics" aria-label="Pharmacy network overview">
            <div className="ph-metric">
              <span>Branches</span>
              <strong>{branches.length}</strong>
            </div>
            <div className="ph-metric" data-tone="positive">
              <span>Verified branches</span>
              <strong>{branches.filter((b) => b.verified).length}</strong>
            </div>
            <div className="ph-metric">
              <span>Units on hand</span>
              <strong>{branches.reduce((n, b) => n + b.onHand, 0)}</strong>
            </div>
            <div className="ph-metric" data-tone="warning">
              <span>Unassigned orders</span>
              <strong>{branches.reduce((n, b) => n + b.unassignedOrders, 0)}</strong>
            </div>
          </div>
          <section className="provider-panel" hidden={view !== "overview" && view !== "branches"}>
            <h2>Branch oversight</h2>
            <p>
              Manage one store or the entire network with the same controls. Branch verification
              remains independent.
            </p>
            <label>
              Branch verification filter
              <select
                aria-label="Branch verification filter"
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
              >
                <option value="all">All branches</option>
                <option value="verified">Verified</option>
                <option value="pending">Verification pending</option>
              </select>
            </label>
            <p>
              {branches.length} branches · {branches.reduce((s, b) => s + b.onHand, 0)} units on
              hand · {branches.reduce((s, b) => s + b.reserved, 0)} reserved
            </p>
            <ul>
              {branches
                .filter(
                  (b) =>
                    branchFilter === "all" ||
                    (branchFilter === "verified" ? b.verified : !b.verified)
                )
                .map((b) => (
                  <li key={b.id}>
                    {b.name} · {b.verified ? "verified fixture" : "verification pending"} ·{" "}
                    {b.status} · stock {b.onHand} · reserved {b.reserved} · {b.unassignedOrders}{" "}
                    unassigned orders
                  </li>
                ))}
            </ul>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void post({
                  action: "branch",
                  command: {
                    name: f.get("name"),
                    latitude: Number(f.get("lat")),
                    longitude: Number(f.get("lon"))
                  }
                });
              }}
            >
              <label>
                Fictional branch name
                <input name="name" pattern="SYN-[A-Za-z0-9 -]{2,60}" required />
              </label>
              <label>
                Fictional latitude
                <input type="number" step="any" name="lat" defaultValue={0} required />
              </label>
              <label>
                Fictional longitude
                <input type="number" step="any" name="lon" defaultValue={0.01} required />
              </label>
              <button disabled={busy}>Request new branch verification</button>
            </form>
          </section>
          <section className="provider-panel" hidden={view !== "overview" && view !== "staff"}>
            <h2>Staff access</h2>
            <div className="ph-search">
              <label>
                Search staff
                <input
                  type="search"
                  value={staffSearch}
                  onChange={(e) => setStaffSearch(e.target.value)}
                  placeholder="Email or role"
                />
              </label>
              <label>
                Staff role and status
                <select
                  aria-label="Staff role and status"
                  value={staffFilter}
                  onChange={(e) => setStaffFilter(e.target.value)}
                >
                  <option value="all">All staff</option>
                  <option value="pharmacist">Pharmacists</option>
                  <option value="pharmacy-operations">Operations staff</option>
                  <option value="active">Active</option>
                  <option value="offboarded">Offboarded</option>
                </select>
              </label>
            </div>
            <p>
              Only independently reviewed and MFA-ready synthetic candidates can be assigned to
              their approved role. Removing access revokes that organization's sessions and leaves
              the personal account intact.
            </p>
            <ul>
              {visibleStaff.map((p) => (
                <li key={p.id}>
                  {p.email} · {p.staffKind} · {p.credential} · {p.employment} · {p.branches.length}{" "}
                  assigned branches · {p.mfaReady ? "MFA ready" : "MFA not ready"}
                </li>
              ))}
            </ul>
            <label>
              Staff member
              <select
                aria-label="Staff member"
                value={person}
                onChange={(e) => {
                  setPerson(e.target.value);
                  setConfirmed(false);
                }}
              >
                <option value="">Select staff</option>
                {staff.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.email}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Verified branch
              <select
                aria-label="Verified branch"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
              >
                {branches
                  .filter((b) => b.verified && b.status === "active")
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.branchLabel ?? b.name} ({b.id.slice(0, 8)})
                    </option>
                  ))}
              </select>
            </label>
            <button disabled={busy || !person || !branch} onClick={() => manage("assign")}>
              {staff.find((p) => p.id === person)?.staffKind === "pharmacy-operations"
                ? "Assign operations staff to branch"
                : "Assign pharmacist to branch"}
            </button>
            <button disabled={busy || !person || !branch} onClick={() => manage("remove-branch")}>
              Remove branch access
            </button>
            <label>
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />{" "}
              Confirm employment termination and revoke organization access immediately
            </label>
            <button disabled={busy || !person || !confirmed} onClick={() => manage("offboard")}>
              Offboard pharmacist
            </button>
          </section>
        </>
      )}
    </main>
  );
}
