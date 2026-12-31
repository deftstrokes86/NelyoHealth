"use client";
import { ProfessionalAccountPreferences } from "@nelyohealth/ui-foundation";
import styles from "./operator-entry.module.css";
import { NotificationsPanel } from "./notifications-panel";
import { FinancePanel } from "./finance-panel";
import { AppointmentPanel } from "./appointment-panel";
import { PatientPanel } from "./patient-panel";
import { ClinicianPanel } from "./clinician-panel";
import { ClinicPanel } from "./clinic-panel";
import { useEffect, useState, type FormEvent } from "react";
type Exception = {
  id: string;
  kind: string;
  state: "open" | "acknowledged" | "escalated" | "resolved";
  owner: "unassigned" | "mine" | "assigned" | "unavailable";
  version: number;
  updatedAt: string;
};
type Access = { accountId: string; displayName: string; capabilities: string[] };
type Dashboard = {
  exceptionCounts: Record<string, number>;
  activeOperators: number;
  scope: string;
};
const names: Record<string, string> = {
  "booking-handoff": "Booking handoff",
  "notification-delivery": "Notification delivery",
  "identity-review-routing": "Identity review routing"
};
export default function OperationsPage() {
  const [rows, setRows] = useState<Exception[] | null>(null),
    [stage, setStage] = useState<"loading" | "password" | "code" | "queue" | "unavailable">(
      "loading"
    );
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [code, setCode] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [capabilities, setCapabilities] = useState<string[]>([]);
  const [accountId, setAccountId] = useState("");
  const [sessionEnded, setSessionEnded] = useState(false);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [staff, setStaff] = useState<Access[] | null>(null);
  const [grant, setGrant] = useState<Record<string, string>>({});
  async function refresh() {
    try {
      const r = await fetch("/api/operator?view=access", { cache: "no-store" });
      if (r.ok) {
        const access = (await r.json()).data;
        const caps = access.capabilities as string[];
        setAccountId(access.accountId);
        setSessionEnded(false);
        setCapabilities(caps);
        async function read(view: string, cap: string) {
          if (!caps.includes(cap)) return null;
          const result = await fetch("/api/operator?view=" + view, { cache: "no-store" });
          return result.ok ? (await result.json()).data : null;
        }
        const [cases, metrics, operators] = await Promise.all([
          read("exceptions", "exceptions.read"),
          read("dashboard", "dashboard.read"),
          read("permissions", "permissions.read")
        ]);
        setRows(cases);
        setDashboard(metrics);
        setStaff(operators);
        setStage("queue");
      } else if (r.status === 401 || r.status === 403 || r.status === 404) {
        if (accountId) setSessionEnded(true);
        setAccountId("");
        setRows(null);
        setCapabilities([]);
        setDashboard(null);
        setStaff(null);
        setStage("password");
      } else {
        setRows(null);
        setStage("unavailable");
      }
    } catch {
      setStage("unavailable");
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/operator", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      });
      if (!r.ok) {
        setError(
          r.status === 409
            ? "This case changed. Refresh the queue and try again."
            : "Request was not accepted. Check your credentials or try again."
        );
        return;
      }
      if (body.action === "start") {
        setPassword("");
        setStage("code");
      } else if (body.action === "complete") {
        setCode("");
        await refresh();
      } else if (body.action === "cancel") {
        setCode("");
        setStage("password");
      } else if (body.action === "sign-out") {
        setSessionEnded(false);
        setAccountId("");
        setRows(null);
        setCapabilities([]);
        setDashboard(null);
        setStaff(null);
        setStage("password");
      } else await refresh();
    } catch {
      setError("Unable to reach the service.");
    } finally {
      setBusy(false);
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void send(
      stage === "password" ? { action: "start", email, password } : { action: "complete", code }
    );
  };
  return (
    <main
      className={stage === "queue" ? "nh-shell" : styles.entry}
      style={
        stage === "queue" ? { maxWidth: 960, margin: "0 auto", padding: "2rem 1rem" } : undefined
      }
    >
      <header className={stage === "queue" ? undefined : styles.intro}>
        {stage !== "queue" && (
          <>
            <a href="/" className={styles.back}>
              ← Back to professional entry
            </a>
            <span className={styles.kicker}>NelyoHealth · Restricted operations</span>
          </>
        )}
        <h1>Operations control centre</h1>
        <p>
          Restricted local rehearsal. No patient records or clinical decision controls are included.
        </p>
        {stage !== "queue" && (
          <div className={styles.thread} aria-hidden>
            <span />
            <span />
            <span />
            <span />
          </div>
        )}
      </header>
      {stage === "loading" && <p role="status">Loading…</p>}
      {stage === "unavailable" && (
        <section>
          <p role="status">The local operator service is unavailable.</p>
          <button type="button" onClick={() => void refresh()}>
            Try again
          </button>
        </section>
      )}
      {(stage === "password" || stage === "code") && (
        <section aria-labelledby="operator-login" className={styles.signIn}>
          <h2 id="operator-login">Operator sign-in</h2>
          {sessionEnded && (
            <p role="status">
              Your session ended or your access changed. Sign in again to verify your operator
              permissions.
            </p>
          )}
          <p>
            {stage === "password"
              ? "Use your assigned operator credentials."
              : "Enter a fresh code from your enrolled authenticator."}
          </p>
          <form onSubmit={submit} className={styles.form}>
            {stage === "password" ? (
              <>
                <label>
                  Email address
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="username"
                    required
                    style={{ display: "block", width: "100%" }}
                  />
                </label>
                <label>
                  Password
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                    style={{ display: "block", width: "100%" }}
                  />
                </label>
              </>
            ) : (
              <label>
                Authenticator code
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))}
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  style={{ display: "block", width: "100%" }}
                />
              </label>
            )}
            <button className={styles.primary} disabled={busy}>
              {stage === "password" ? "Continue" : "Verify and sign in"}
            </button>
            {stage === "code" && (
              <button
                className={styles.secondary}
                type="button"
                disabled={busy}
                onClick={() => void send({ action: "cancel" })}
              >
                Cancel
              </button>
            )}
          </form>
        </section>
      )}
      {error && (
        <p role="alert" className={stage === "queue" ? undefined : styles.error}>
          {error}
        </p>
      )}
      {stage === "queue" && (
        <section aria-label="Operator workspace">
          <ProfessionalAccountPreferences endpoint="/api/staff-settings" />
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <button onClick={() => void refresh()} disabled={busy}>
              Refresh workspace
            </button>
            <button onClick={() => void send({ action: "sign-out" })} disabled={busy}>
              Sign out
            </button>
          </div>
          {dashboard && (
            <section aria-labelledby="dashboard">
              <h2 id="dashboard">Operations overview</h2>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))",
                  gap: 12
                }}
              >
                {[
                  ["Open exceptions", dashboard.exceptionCounts.open],
                  ["In review", dashboard.exceptionCounts.acknowledged],
                  ["Escalated, not resolved", dashboard.exceptionCounts.escalated],
                  ["Resolved", dashboard.exceptionCounts.resolved],
                  ["Active operators", dashboard.activeOperators]
                ].map(([label, val]) => (
                  <article
                    key={label}
                    className="nh-shell__state-card"
                    style={{ padding: 16, border: "1px solid #aab4c2", borderRadius: 12 }}
                  >
                    <h3>{label}</h3>
                    <p style={{ fontSize: 32, fontWeight: 700, margin: 0 }}>{val}</p>
                  </article>
                ))}
              </div>
            </section>
          )}
          <section aria-labelledby="capabilities">
            <h2 id="capabilities">Your access</h2>
            <ul>
              {capabilities.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </section>
          {staff && (
            <section aria-labelledby="permissions">
              <h2 id="permissions">Operator permissions</h2>
              <p>
                Grant or revoke separate local operations capabilities. Self-grants and delegation
                of permission administration are blocked.
              </p>
              {staff.map((person) => (
                <article
                  key={person.accountId}
                  className="nh-shell__state-card"
                  style={{ padding: 16, border: "1px solid #aab4c2", marginBottom: 8 }}
                >
                  <h3>{person.displayName}</h3>
                  <p>{person.capabilities.join(", ") || "No grants"}</p>
                  {capabilities.includes("permissions.manage") &&
                    person.accountId !== accountId && (
                      <label>
                        Capability
                        <select
                          aria-label={"Capability for " + person.displayName}
                          value={grant[person.accountId] ?? ""}
                          onChange={(e) =>
                            setGrant((prev) => ({ ...prev, [person.accountId]: e.target.value }))
                          }
                        >
                          <option value="">Choose a capability</option>
                          {[
                            "dashboard.read",
                            "exceptions.read",
                            "exceptions.manage",
                            "clinicians.read",
                            "clinicians.manage",
                            "clinics.read",
                            "clinics.manage",
                            "patients.read",
                            "patients.manage",
                            "appointments.read",
                            "appointments.manage",
                            "finance.read",
                            "finance.manage",
                            "notifications.read",
                            "notifications.manage"
                          ].map((c) => (
                            <option key={c}>{c}</option>
                          ))}
                        </select>
                        <button
                          disabled={busy || !grant[person.accountId]}
                          onClick={() =>
                            void send({
                              action: "grant-capability",
                              id: person.accountId,
                              capability: grant[person.accountId]
                            })
                          }
                        >
                          Grant
                        </button>
                        <button
                          disabled={busy || !grant[person.accountId]}
                          onClick={() =>
                            void send({
                              action: "revoke-capability",
                              id: person.accountId,
                              capability: grant[person.accountId]
                            })
                          }
                        >
                          Revoke
                        </button>
                      </label>
                    )}
                </article>
              ))}
            </section>
          )}
        </section>
      )}
      {stage === "queue" && (
        <div style={{ display: "grid", gap: 24 }}>
          {capabilities.includes("clinicians.read") && (
            <ClinicianPanel canManage={capabilities.includes("clinicians.manage")} />
          )}
          {capabilities.includes("clinics.read") && (
            <ClinicPanel canManage={capabilities.includes("clinics.manage")} />
          )}
          {capabilities.includes("patients.read") && (
            <PatientPanel canManage={capabilities.includes("patients.manage")} />
          )}
          {capabilities.includes("appointments.read") && (
            <AppointmentPanel canManage={capabilities.includes("appointments.manage")} />
          )}
          {capabilities.includes("finance.read") && (
            <FinancePanel canManage={capabilities.includes("finance.manage")} />
          )}
          {capabilities.includes("notifications.read") && (
            <NotificationsPanel canManage={capabilities.includes("notifications.manage")} />
          )}
        </div>
      )}
      {stage === "queue" && rows && (
        <section aria-labelledby="exceptions">
          <h2 id="exceptions">Synthetic exceptions</h2>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <button onClick={() => void refresh()} disabled={busy}>
              Refresh queue
            </button>
          </div>
          <p>
            {rows.filter((r) => r.state !== "resolved").length} active cases ·{" "}
            {rows.filter((r) => r.state === "resolved").length} resolved
          </p>
          <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 16 }}>
            {rows.map((row) => (
              <li
                key={row.id}
                className="nh-shell__state-card"
                style={{ padding: "1rem", border: "1px solid #aab4c2", borderRadius: 12 }}
              >
                <h3>{names[row.kind] ?? "Operational exception"}</h3>
                <p>
                  State: {row.state} · Owner: {row.owner === "mine" ? "You" : row.owner} · Revision{" "}
                  {row.version}
                </p>
                <p>Last updated: {new Date(row.updatedAt).toLocaleString()}</p>
                {row.state === "open" && capabilities.includes("exceptions.manage") && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void send({
                        action: "acknowledge",
                        reason: "investigation-started",
                        id: row.id,
                        version: row.version
                      })
                    }
                  >
                    Claim and acknowledge
                  </button>
                )}
                {row.state === "acknowledged" &&
                  row.owner === "mine" &&
                  capabilities.includes("exceptions.manage") && (
                    <>
                      <button
                        disabled={busy}
                        onClick={() =>
                          void send({
                            action: "resolve",
                            reason: "fixture-verified",
                            id: row.id,
                            version: row.version
                          })
                        }
                      >
                        Resolve verified fixture
                      </button>{" "}
                      <button
                        disabled={busy}
                        onClick={() =>
                          void send({
                            action: "escalate",
                            reason: "requires-owner-follow-up",
                            id: row.id,
                            version: row.version
                          })
                        }
                      >
                        Escalate without closing
                      </button>
                    </>
                  )}
                {row.state === "escalated" &&
                  row.owner !== "mine" &&
                  capabilities.includes("exceptions.manage") && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void send({
                          action: "accept-handoff",
                          reason: "owner-handoff-accepted",
                          id: row.id,
                          version: row.version
                        })
                      }
                    >
                      Accept escalated handoff
                    </button>
                  )}
                {row.state === "acknowledged" &&
                  (row.owner === "unavailable" || row.owner === "unassigned") &&
                  capabilities.includes("exceptions.manage") && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void send({
                          action: "reclaim",
                          reason: "previous-owner-unavailable",
                          id: row.id,
                          version: row.version
                        })
                      }
                    >
                      Reclaim unavailable assignment
                    </button>
                  )}
              </li>
            ))}
          </ul>
          {rows.length === 0 && <p>No cases in this queue.</p>}
        </section>
      )}
    </main>
  );
}
