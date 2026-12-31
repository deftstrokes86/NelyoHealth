"use client";
import { ProfessionalAccountPreferences } from "@nelyohealth/ui-foundation";
import { LaboratorySignIn } from "../sign-in";
import { useEffect, useState, type FormEvent } from "react";
type Dashboard = {
  reviewer: boolean;
  branches: { branch_id: string; provider_display_name: string; verified: boolean }[];
  roster: {
    branch_id: string;
    account_id: string;
    verified: boolean;
    qualified_reviewer: boolean;
  }[];
  slots: {
    slot_id: string;
    branch_id: string;
    test_code: string;
    starts_at: string;
    price_minor: number;
    enabled: boolean;
  }[];
  catalog: {
    code: string;
    display_name: string;
    enabled: boolean;
    self_request_allowed: boolean;
  }[];
  facilities: { id: string; display_name: string }[];
};
export function Management() {
  const [data, setData] = useState<Dashboard | null>(null),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const [accessState, setAccessState] = useState<
    "unknown" | "authorized" | "denied" | "unavailable"
  >("unknown");
  async function load() {
    const r = await fetch("/api/diagnostics?view=management", { cache: "no-store" });
    if (!r.ok) {
      setNotice("Management is unavailable for this role.");
      setAccessState([401, 403].includes(r.status) ? "denied" : "unavailable");
      setData(null);
      return;
    }
    setData((await r.json()).data);
    setAccessState("authorized");
    setNotice("");
  }
  useEffect(() => {
    void load().catch(() => {
      setData(null);
      setAccessState("unavailable");
      setNotice("Connection unavailable.");
    });
  }, []);
  async function submit(command: Record<string, unknown>) {
    setBusy(true);
    setNotice("");
    try {
      const r = await fetch("/api/diagnostics", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ view: "management", command })
      });
      setNotice(
        r.ok ? "Fixture change saved." : "Change denied or conflicts with current settings."
      );
      await load();
    } catch {
      setData(null);
      setAccessState("unavailable");
      setNotice("Connection unavailable. Check the saved state before retrying.");
    } finally {
      setBusy(false);
    }
  }
  const form = (
    e: FormEvent<HTMLFormElement>,
    action: string,
    convert: (v: FormData) => Record<string, unknown>
  ) => {
    e.preventDefault();
    void submit({ action, ...convert(new FormData(e.currentTarget)) });
  };
  return (
    <main className="provider-shell">
      <h1>Laboratory fixture management</h1>
      <p>
        Approved fictional catalogues, branch credentials and appointment slots only. This is not
        clinical licensing or real provider verification.
      </p>
      <LaboratorySignIn
        view="management"
        accessState={accessState}
        onSignedIn={() =>
          void load().catch(() => {
            setData(null);
            setAccessState("unavailable");
          })
        }
      />
      <p role="status">{notice}</p>
      {data && (
        <>
          <ProfessionalAccountPreferences endpoint="/api/staff-settings?workspace=labManagement" />
          {data.reviewer ? (
            <form
              onSubmit={(e) =>
                form(e, "catalog", (v) => ({
                  code: v.get("code"),
                  displayName: v.get("name"),
                  selfRequestAllowed: v.has("self"),
                  enabled: v.has("enabled")
                }))
              }
            >
              <h2>Fixture test catalogue</h2>
              <label>
                Test code <input required name="code" placeholder="SYN-LAB-TEST" />
              </label>
              <label>
                Name <input required name="name" placeholder="SYN-Demo test" />
              </label>
              <label>
                <input name="self" type="checkbox" />
                Synthetic self-request eligible
              </label>
              <label>
                <input name="enabled" type="checkbox" />
                Enabled fixture
              </label>
              <button disabled={busy}>Save catalogue fixture</button>
            </form>
          ) : (
            <form
              onSubmit={(e) =>
                form(e, "branch-request", (v) => ({
                  branchId: v.get("branch"),
                  displayName: v.get("name"),
                  latitude: Number(v.get("lat")),
                  longitude: Number(v.get("lng"))
                }))
              }
            >
              <h2>Request a branch fixture</h2>
              <label>
                Existing facility{" "}
                <select name="branch" required>
                  {data.facilities.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.display_name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Display name <input required name="name" placeholder="SYN-Lab" />
              </label>
              <label>
                Fictional latitude <input name="lat" required type="number" step="any" />
              </label>
              <label>
                Fictional longitude <input name="lng" required type="number" step="any" />
              </label>
              <button disabled={busy}>Request review</button>
            </form>
          )}
          <h2>Branches</h2>
          {data.branches.map((b) => (
            <article className="provider-card" key={b.branch_id}>
              <h3>{b.provider_display_name}</h3>
              <p>{b.verified ? "Verified fixture" : "Awaiting fixture review"}</p>
              {data.reviewer ? (
                <button
                  disabled={busy}
                  onClick={() =>
                    void submit({
                      action: "branch-review",
                      branchId: b.branch_id,
                      verified: !b.verified
                    })
                  }
                >
                  {b.verified ? "Suspend fixture" : "Verify fixture"}
                </button>
              ) : (
                <>
                  <form
                    onSubmit={(e) =>
                      form(e, "staff-request", (v) => ({
                        branchId: b.branch_id,
                        accountId: v.get("account")
                      }))
                    }
                  >
                    <label>
                      Existing lab technician account UUID <input required name="account" />
                    </label>
                    <button disabled={busy}>Request credential review</button>
                  </form>
                  <form
                    onSubmit={(e) =>
                      form(e, "slot", (v) => ({
                        branchId: b.branch_id,
                        testCode: v.get("test"),
                        startsAt: new Date(String(v.get("start"))).toISOString(),
                        priceMinor: Number(v.get("price")),
                        enabled: v.has("enabled")
                      }))
                    }
                  >
                    <label>
                      Fixture test{" "}
                      <select required name="test">
                        {data.catalog
                          .filter((c) => c.enabled)
                          .map((c) => (
                            <option key={c.code}>{c.code}</option>
                          ))}
                      </select>
                    </label>
                    <label>
                      Appointment <input name="start" required type="datetime-local" />
                    </label>
                    <label>
                      Fixture price in kobo{" "}
                      <input name="price" required type="number" min={1} step={1} />
                    </label>
                    <label>
                      <input type="checkbox" name="enabled" />
                      Available
                    </label>
                    <button disabled={busy || !b.verified}>Add fixture slot</button>
                  </form>
                </>
              )}
              {data.roster
                .filter((x) => x.branch_id === b.branch_id)
                .map((x) => (
                  <div key={x.account_id}>
                    <p>
                      {x.account_id} —{" "}
                      {x.verified
                        ? x.qualified_reviewer
                          ? "Verified reviewer fixture"
                          : "Verified technician fixture"
                        : "Pending or suspended"}
                    </p>
                    {data.reviewer && (
                      <>
                        <button
                          disabled={busy}
                          onClick={() =>
                            void submit({
                              action: "staff-review",
                              branchId: b.branch_id,
                              accountId: x.account_id,
                              verified: true,
                              qualifiedReviewer: false
                            })
                          }
                        >
                          Verify technician
                        </button>
                        <button
                          disabled={busy}
                          onClick={() =>
                            void submit({
                              action: "staff-review",
                              branchId: b.branch_id,
                              accountId: x.account_id,
                              verified: true,
                              qualifiedReviewer: true
                            })
                          }
                        >
                          Verify reviewer fixture
                        </button>
                        <button
                          disabled={busy}
                          onClick={() =>
                            void submit({
                              action: "staff-review",
                              branchId: b.branch_id,
                              accountId: x.account_id,
                              verified: false,
                              qualifiedReviewer: false
                            })
                          }
                        >
                          Suspend
                        </button>
                      </>
                    )}
                  </div>
                ))}
              {data.slots
                .filter((x) => x.branch_id === b.branch_id)
                .map((x) => (
                  <p key={x.slot_id}>
                    {x.test_code} · {new Date(x.starts_at).toLocaleString()} · {x.price_minor} kobo
                    · {x.enabled ? "Enabled" : "Disabled"}
                  </p>
                ))}
            </article>
          ))}
        </>
      )}
    </main>
  );
}
