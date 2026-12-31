"use client";

import { useEffect, useState, type FormEvent } from "react";

type ClinicState = "pending" | "active" | "suspended";
type Clinic = {
  id: string;
  fixtureCode: string;
  state: ClinicState;
  version: number;
  reviewedAt: string | null;
};
type Facility = { id: string; displayName: string; status: string; reviewState?: string };
type Staff = {
  membershipId: string;
  personId: string;
  membershipStatus: string;
  assignmentId: string;
  role: string;
  roleStatus: string;
  managed: boolean;
};
type Slot = {
  slotId: string;
  clinicianPersonId: string;
  startAt: string;
  endAt: string;
  status: string;
};
type Detail = Clinic & { facilities: Facility[]; staff: Staff[]; slots: Slot[] };
const card = { border: "1px solid #aab4c2", borderRadius: 12, padding: "1rem", marginBlock: 8 };
const form = { display: "grid", gap: 8, marginBlock: 12 };
const field = { display: "block", maxWidth: 480, width: "100%" };
const controls = { display: "flex", flexWrap: "wrap" as const, gap: 10, alignItems: "center" };
function message(status: number) {
  if (status === 409)
    return "The clinic changed, requires an independent reviewer, or the action conflicts with its current state. Refresh and try again.";
  if (status === 404 || status === 403 || status === 401)
    return "This clinic or action is unavailable to your account.";
  if (status === 400) return "Check the fixture code, reference or slot time.";
  return "Unable to complete the clinic request.";
}
function wat(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.valueOf())
    ? new Intl.DateTimeFormat("en-NG", {
        timeZone: "Africa/Lagos",
        dateStyle: "medium",
        timeStyle: "short"
      }).format(date) + " WAT"
    : "Unavailable";
}
function utcFromWat(value: string) {
  // Nigeria (WAT) is UTC+01:00 throughout the year; do not depend on
  // the operator browser's own time zone.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(value + ":00+01:00");
  return Number.isFinite(date.valueOf()) ? date.toISOString() : null;
}

export function ClinicPanel({ canManage }: { canManage: boolean }) {
  const [rows, setRows] = useState<Clinic[] | null>(null);
  const [selected, setSelected] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [fixtureCode, setFixtureCode] = useState("");
  const [facilityCode, setFacilityCode] = useState("FAC-MAIN");
  const [addFacility, setAddFacility] = useState("");
  const [accountId, setAccountId] = useState("");
  const [clinician, setClinician] = useState("");
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");

  async function get<T>(id?: string, signal?: AbortSignal): Promise<T> {
    const response = await fetch(
      "/api/operator?view=clinics" + (id ? "&id=" + encodeURIComponent(id) : ""),
      { cache: "no-store", signal }
    );
    if (!response.ok) throw new Error(message(response.status));
    return (await response.json()).data as T;
  }
  async function refresh(preferred?: string) {
    setLoading(true);
    setError("");
    try {
      const items = await get<Clinic[]>();
      setRows(items);
      const target = preferred && items.some((r) => r.id === preferred) ? preferred : "";
      if (target) {
        setSelected(target);
        setDetail(await get<Detail>(target));
      } else {
        setSelected("");
        setDetail(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load clinics.");
      setRows(null);
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    let live = true;
    const abort = new AbortController();
    void (async () => {
      try {
        const items = await get<Clinic[]>(undefined, abort.signal);
        if (live) setRows(items);
      } catch (err) {
        if (live) setError(err instanceof Error ? err.message : "Unable to load clinics.");
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
      abort.abort();
    };
  }, []);
  useEffect(() => {
    if (!selected) {
      setDetail(null);
      return;
    }
    let live = true;
    const abort = new AbortController();
    setDetail(null);
    setLoading(true);
    void (async () => {
      try {
        const item = await get<Detail>(selected, abort.signal);
        if (live) setDetail(item);
      } catch (err) {
        if (live) setError(err instanceof Error ? err.message : "Unable to load clinic.");
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
      abort.abort();
    };
  }, [selected]);

  async function send(command: Record<string, unknown>, id?: string) {
    if (!canManage || busy || loading) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/operator", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "module-action",
          module: "clinics",
          ...(id ? { id } : {}),
          command
        })
      });
      if (!response.ok) {
        const explanation = message(response.status);
        if (
          response.status === 409 ||
          response.status === 404 ||
          response.status === 403 ||
          response.status === 401
        )
          await refresh(id);
        setError(explanation);
        return;
      }
      const result = (await response.json()).data as Clinic;
      await refresh(result.id ?? id);
      setNotice("Clinic operation saved.");
      if (!id) {
        setFixtureCode("");
        setFacilityCode("FAC-MAIN");
      }
      if (command.action === "add-facility") setAddFacility("");
      if (command.action === "assign-admin") setAccountId("");
      if (command.action === "open-slot") {
        setStarts("");
        setEnds("");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save clinic operation.");
    } finally {
      setBusy(false);
    }
  }
  function change(action: string, fields: Record<string, unknown> = {}) {
    if (!detail) return;
    void send({ action, version: detail.version, ...fields }, detail.id);
  }
  function register(event: FormEvent) {
    event.preventDefault();
    void send({ fixtureCode, facilityCode });
  }
  function submitSlot(event: FormEvent) {
    event.preventDefault();
    const startAt = utcFromWat(starts),
      endAt = utcFromWat(ends);
    if (!startAt || !endAt) {
      setError("Enter valid start and end times in WAT.");
      return;
    }
    change("open-slot", { clinicianPersonId: clinician, startAt, endAt });
  }
  const disabled = busy || loading;
  const active = detail?.state === "active";
  const clinicianOptions =
    detail?.staff.filter(
      (s) => s.role === "clinician" && s.roleStatus === "active" && s.membershipStatus === "active"
    ) ?? [];
  return (
    <section aria-labelledby="clinic-operations" style={{ marginBlock: 24 }}>
      <h2 id="clinic-operations">Partner clinics</h2>
      <p>
        New synthetic clinic registrations require another authorized operator to review and
        activate them. No real facility approval is implied.
      </p>
      <p>
        Manage synthetic clinic fixtures, facilities, non-clinical staff and appointment
        availability. No live partner or clinical credentials are created.
      </p>
      <button type="button" onClick={() => void refresh(selected)} disabled={disabled}>
        Refresh clinics
      </button>
      {loading && <p role="status">Loading clinic operations…</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!loading && rows?.length === 0 && <p>No partner clinics are registered.</p>}
      {rows && rows.length > 0 && (
        <label style={{ display: "block", marginBlock: 12 }}>
          Select partner clinic
          <select
            style={field}
            value={selected}
            onChange={(event) => {
              setError("");
              setNotice("");
              setSelected(event.target.value);
              setClinician("");
            }}
            disabled={disabled}
          >
            <option value="">Choose a clinic</option>
            {rows.map((row) => (
              <option value={row.id} key={row.id}>
                {row.fixtureCode} — {row.state}
              </option>
            ))}
          </select>
        </label>
      )}
      {canManage && (
        <form
          onSubmit={register}
          style={{ ...card, ...form }}
          aria-label="Register synthetic clinic"
        >
          <h3>Register partner clinic</h3>
          <label>
            Clinic fixture code
            <input
              style={field}
              value={fixtureCode}
              onChange={(e) => setFixtureCode(e.target.value.toUpperCase())}
              placeholder="SYN-CLINIC-DEMO1"
              pattern="SYN-CLINIC-[A-Z0-9]{4,16}"
              maxLength={27}
              required
              disabled={disabled}
            />
          </label>
          <label>
            First facility code
            <input
              style={field}
              value={facilityCode}
              onChange={(e) => setFacilityCode(e.target.value.toUpperCase())}
              pattern="FAC-[A-Z0-9]{3,16}"
              maxLength={20}
              required
              disabled={disabled}
            />
          </label>
          <button className="nh-button" disabled={disabled}>
            Register pending clinic
          </button>
          <small>Registration is pending; it does not make the clinic bookable.</small>
        </form>
      )}
      {detail && detail.id === selected && (
        <article
          className="nh-shell__state-card"
          style={card}
          aria-label={"Clinic " + detail.fixtureCode}
        >
          <h3>{detail.fixtureCode}</h3>
          <p>
            Status: <strong>{detail.state}</strong> · Version {detail.version}
          </p>
          <p>
            {detail.reviewedAt
              ? "Independent fixture review recorded"
              : "Independent fixture review not recorded"}
          </p>
          <p style={{ overflowWrap: "anywhere" }}>Clinic reference: {detail.id}</p>
          {canManage && (
            <div style={controls}>
              {active ? (
                <button disabled={disabled} onClick={() => change("suspend")}>
                  Suspend clinic (close open slots)
                </button>
              ) : (
                <button disabled={disabled} onClick={() => change("activate")}>
                  Review and activate clinic
                </button>
              )}
            </div>
          )}
          <section aria-label="Clinic facilities">
            <h4>Facilities ({detail.facilities.length})</h4>
            <ul>
              {detail.facilities.map((item) => (
                <li key={item.id}>
                  {item.displayName} — {item.status} · Review: {item.reviewState ?? "legacy"}
                  {canManage &&
                    active &&
                    ["pending", "suspended"].includes(item.reviewState ?? "") && (
                      <button
                        disabled={disabled}
                        onClick={() => change("activate-facility", { facilityId: item.id })}
                      >
                        Independently approve site
                      </button>
                    )}
                  {canManage && active && item.reviewState === "active" && (
                    <button
                      disabled={disabled}
                      onClick={() => change("suspend-facility", { facilityId: item.id })}
                    >
                      Suspend site
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {canManage && active && (
              <form
                style={form}
                onSubmit={(e) => {
                  e.preventDefault();
                  change("add-facility", { facilityCode: addFacility });
                }}
              >
                <label>
                  Additional facility code
                  <input
                    style={field}
                    value={addFacility}
                    onChange={(e) => setAddFacility(e.target.value.toUpperCase())}
                    placeholder="FAC-NORTH"
                    pattern="FAC-[A-Z0-9]{3,16}"
                    required
                    disabled={disabled}
                  />
                </label>
                <button disabled={disabled}>Submit facility for independent review</button>
              </form>
            )}
          </section>
          <section aria-label="Clinic staff">
            <h4>Staff roles ({detail.staff.length})</h4>
            {detail.staff.length === 0 && <p>No staff roles assigned.</p>}
            {detail.staff.map((item) => (
              <article key={item.assignmentId} style={card}>
                <p>
                  <strong>{item.role}</strong> · Membership {item.membershipStatus} · Role{" "}
                  {item.roleStatus}
                </p>
                <p style={{ overflowWrap: "anywhere" }}>Person reference: {item.personId}</p>
                {item.managed &&
                  canManage &&
                  active &&
                  (item.roleStatus === "active" && item.membershipStatus === "active" ? (
                    <button
                      disabled={disabled}
                      onClick={() => change("suspend-admin", { assignmentId: item.assignmentId })}
                    >
                      Suspend admin
                    </button>
                  ) : item.roleStatus === "suspended" && item.membershipStatus === "suspended" ? (
                    <button
                      disabled={disabled}
                      onClick={() =>
                        change("reactivate-admin", { assignmentId: item.assignmentId })
                      }
                    >
                      Reactivate admin
                    </button>
                  ) : null)}
              </article>
            ))}
            {canManage && active && (
              <form
                style={form}
                onSubmit={(e) => {
                  e.preventDefault();
                  change("assign-admin", { accountId });
                }}
              >
                <label>
                  Preseeded synthetic staff account reference
                  <input
                    style={field}
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value.trim())}
                    placeholder="Synthetic account UUID"
                    pattern="[0-9a-fA-F-]{36}"
                    required
                    disabled={disabled}
                  />
                </label>
                <button disabled={disabled}>Assign organization admin</button>
                <small>
                  Only previously unassigned synthetic staff qualify. Clinician roles must be
                  approved in clinician onboarding.
                </small>
              </form>
            )}
          </section>
          <section aria-label="Clinic appointment availability">
            <h4>Availability ({detail.slots.length})</h4>
            {detail.slots.length === 0 && <p>No appointment slots.</p>}
            {detail.slots.map((slot) => (
              <article key={slot.slotId} style={card}>
                <p>
                  {wat(slot.startAt)} – {wat(slot.endAt)}
                </p>
                <p>
                  Status: <strong>{slot.status}</strong>
                </p>
                <p style={{ overflowWrap: "anywhere" }}>
                  Clinician reference: {slot.clinicianPersonId}
                </p>
                {canManage && active && slot.status === "open" && (
                  <button
                    disabled={disabled}
                    onClick={() => change("close-slot", { slotId: slot.slotId })}
                  >
                    Close open slot
                  </button>
                )}
              </article>
            ))}
            {canManage && active && (
              <form style={form} onSubmit={submitSlot}>
                <label>
                  Active clinician
                  <select
                    style={field}
                    value={clinician}
                    onChange={(e) => setClinician(e.target.value)}
                    disabled={disabled || clinicianOptions.length === 0}
                    required
                  >
                    <option value="">Choose a clinician</option>
                    {clinicianOptions.map((c) => (
                      <option key={c.assignmentId} value={c.personId}>
                        {c.personId}
                      </option>
                    ))}
                  </select>
                </label>
                {clinicianOptions.length === 0 && (
                  <small>Approve a synthetic clinician for this clinic first.</small>
                )}
                <div style={controls}>
                  <label>
                    Slot starts (WAT)
                    <input
                      type="datetime-local"
                      style={field}
                      value={starts}
                      onChange={(e) => setStarts(e.target.value)}
                      required
                      disabled={disabled}
                    />
                  </label>
                  <label>
                    Slot ends (WAT)
                    <input
                      type="datetime-local"
                      style={field}
                      value={ends}
                      onChange={(e) => setEnds(e.target.value)}
                      required
                      disabled={disabled}
                    />
                  </label>
                </div>
                <button disabled={disabled || clinicianOptions.length === 0}>
                  Open appointment slot
                </button>
                <small>
                  Future 15–120 minute slot, maximum 90 days ahead. Booked appointments cannot be
                  closed here.
                </small>
              </form>
            )}
          </section>
        </article>
      )}
    </section>
  );
}
