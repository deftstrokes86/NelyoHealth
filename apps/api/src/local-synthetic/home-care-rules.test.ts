import assert from "node:assert/strict";
import { test } from "vitest";
import { applyFixtureVisitCommand, type Visit, type Authority } from "./home-care-rules.js";
const base: Visit = {
  id: "visit-1",
  tenant: "tenant-1",
  patient: "patient-1",
  state: "requested",
  version: 1,
  assignedWorker: null,
  history: []
};
const office: Authority = {
  actor: "coordinator",
  tenant: "tenant-1",
  patient: "patient-1",
  role: "coordinator",
  active: true,
  consentCurrent: true,
  credentialCurrent: true,
  scopeApproved: true
};
const worker: Authority = { ...office, actor: "worker-1", role: "worker" };
const supervisor: Authority = { ...office, actor: "supervisor-1", role: "supervisor" };
const command = (v: Visit, a: string, key = a, extra = {}) => ({
  action: a,
  expectedVersion: v.version,
  idempotencyKey: key,
  ...extra
});
function advance(v: Visit, a: Authority, c: ReturnType<typeof command>): Visit {
  const r = applyFixtureVisitCommand(v, a, c);
  assert.equal(r.status, "applied");
  return r.visit!;
}
test("nonclinical fixture scheduling, assignment, check-in, completion and independent review", () => {
  let v = advance(base, office, command(base, "schedule"));
  v = advance(v, office, command(v, "request-assignment"));
  assert.equal(
    applyFixtureVisitCommand(
      v,
      office,
      command(v, "assign", "assign", {
        workerRef: worker.actor,
        workerTenant: "other",
        workerCredentialVerified: true
      })
    ).status,
    "denied"
  );
  v = advance(
    v,
    office,
    command(v, "assign", "assign", {
      workerRef: worker.actor,
      workerTenant: office.tenant,
      workerCredentialVerified: true
    })
  );
  assert.equal(
    applyFixtureVisitCommand(v, { ...worker, actor: "wrong" }, command(v, "en-route")).status,
    "denied"
  );
  assert.equal(
    applyFixtureVisitCommand(v, { ...worker, credentialCurrent: false }, command(v, "en-route"))
      .status,
    "denied"
  );
  for (const a of ["en-route", "check-in", "start", "complete"])
    v = advance(v, worker, command(v, a));
  v = advance(v, office, command(v, "request-review"));
  assert.equal(
    applyFixtureVisitCommand(v, { ...supervisor, actor: worker.actor }, command(v, "close")).status,
    "denied"
  );
  v = advance(v, supervisor, command(v, "close"));
  assert.equal(v.state, "closed");
  assert.equal(v.history.length, 9);
});
test("revoked consent, wrong tenant, version conflict and duplicate replay fail closed", () => {
  assert.equal(
    applyFixtureVisitCommand(base, { ...office, consentCurrent: false }, command(base, "schedule"))
      .status,
    "denied"
  );
  assert.equal(
    applyFixtureVisitCommand(base, { ...office, tenant: "other" }, command(base, "schedule"))
      .status,
    "denied"
  );
  const v = advance(base, office, command(base, "schedule"));
  assert.equal(applyFixtureVisitCommand(v, office, command(base, "schedule")).status, "replay");
  assert.equal(
    applyFixtureVisitCommand(v, office, command(base, "schedule", "new")).status,
    "conflict"
  );
  assert.equal(
    applyFixtureVisitCommand(v, office, command(v, "request-assignment", "schedule")).status,
    "conflict"
  );
});
test("incident routing never requires funding or infers clinical resolution", () => {
  let v = advance(base, office, command(base, "schedule"));
  v = advance(
    v,
    { ...office, scopeApproved: false, consentCurrent: false, credentialCurrent: false },
    command(v, "incident")
  );
  assert.equal(v.state, "incident-open");
  assert.equal(applyFixtureVisitCommand(v, supervisor, command(v, "close")).status, "denied");
  assert.equal(applyFixtureVisitCommand(v, office, command(v, "cancel")).status, "denied");
});
test("a missed visit can be reassigned without restoring revoked worker authority", () => {
  let v = advance(base, office, command(base, "schedule"));
  v = advance(v, office, command(v, "request-assignment"));
  v = advance(
    v,
    office,
    command(v, "assign", "assign", {
      workerRef: worker.actor,
      workerTenant: office.tenant,
      workerCredentialVerified: true
    })
  );
  v = advance(v, office, command(v, "missed"));
  v = advance(
    v,
    office,
    command(v, "assign", "reassign", {
      workerRef: "worker-2",
      workerTenant: office.tenant,
      workerCredentialVerified: true
    })
  );
  assert.equal(applyFixtureVisitCommand(v, worker, command(v, "en-route")).status, "denied");
  assert.equal(
    applyFixtureVisitCommand(v, { ...office, consentCurrent: false }, command(base, "schedule"))
      .status,
    "denied"
  );
  assert.equal(v.history.filter((h) => h.action === "assign").length, 2);
});
