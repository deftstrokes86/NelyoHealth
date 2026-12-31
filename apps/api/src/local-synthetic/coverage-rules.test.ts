import assert from "node:assert/strict";
import { test } from "vitest";
import { applyCoverageCommand, type CoverageCase, type CoverageActor } from "./coverage-rules.js";
const now = "2026-12-31T04:00:00Z";
const origin: CoverageCase = {
  caseId: "case",
  tenant: "care-org",
  payer: "payer-org",
  patient: "patient",
  service: "service",
  version: 1,
  eligibility: "unknown",
  eligibilityUntil: null,
  priorAuth: "not-requested",
  claim: "none",
  claimAmountMinor: null,
  approvedAmountMinor: null,
  remittanceRef: null,
  requestedBy: null,
  claimSubmittedBy: null,
  history: []
};
const payer: CoverageActor = {
  actor: "reviewer",
  tenant: "care-org",
  payer: "payer-org",
  patient: "patient",
  role: "payer-reviewer",
  active: true
};
const provider: CoverageActor = { ...payer, actor: "requester", role: "provider" };
const finance: CoverageActor = { ...payer, actor: "finance", role: "finance" };
const cmd = (c: CoverageCase, action: string, extra = {}, key = action) => ({
  action,
  expectedVersion: c.version,
  idempotencyKey: key,
  ...extra
});
function advance(c: CoverageCase, a: CoverageActor, x: ReturnType<typeof cmd>) {
  const r = applyCoverageCommand(c, a, x, now);
  assert.equal(r.status, "applied");
  assert.equal(r.clinicalAccess, false);
  assert.equal(r.fundingSecured, false);
  assert.equal(r.livePayment, false);
  return r.case!;
}
test("eligibility, prior authorization, claim and remittance are separate fixture facts", () => {
  let c = advance(
    origin,
    payer,
    cmd(origin, "verify-eligibility", { validUntil: "2027-01-02T00:00:00Z" })
  );
  assert.equal(c.priorAuth, "not-requested");
  c = advance(c, provider, cmd(c, "request-authorization"));
  assert.equal(
    applyCoverageCommand(
      c,
      { ...payer, actor: provider.actor },
      cmd(c, "approve-authorization"),
      now
    ).status,
    "denied"
  );
  c = advance(c, payer, cmd(c, "approve-authorization"));
  assert.equal(c.claim, "none");
  assert.equal(
    applyCoverageCommand(
      c,
      provider,
      cmd(c, "submit-claim", { amountMinor: 1000, completedServiceFixture: false }),
      now
    ).status,
    "denied"
  );
  c = advance(
    c,
    provider,
    cmd(c, "submit-claim", { amountMinor: 1000, completedServiceFixture: true })
  );
  assert.equal(
    applyCoverageCommand(c, payer, cmd(c, "adjudicate", { approvedAmountMinor: 1001 }), now).status,
    "denied"
  );
  c = advance(c, payer, cmd(c, "adjudicate", { approvedAmountMinor: 800 }));
  assert.equal(
    applyCoverageCommand(
      c,
      finance,
      cmd(c, "record-remittance", { amountMinor: 799, remittanceRef: "SYN-REMIT" }),
      now
    ).status,
    "denied"
  );
  c = advance(
    c,
    finance,
    cmd(c, "record-remittance", { amountMinor: 800, remittanceRef: "SYN-REMIT" })
  );
  assert.equal(c.claim, "remittance-recorded");
  assert.equal(c.history.length, 6);
});
test("foreign payer/patient, expired coverage and stale/replayed commands fail closed", () => {
  const input = cmd(origin, "verify-eligibility", { validUntil: "2027-01-02T00:00:00Z" });
  assert.equal(
    applyCoverageCommand(origin, { ...payer, payer: "other" }, input, now).status,
    "denied"
  );
  const c = advance(origin, payer, input);
  assert.equal(applyCoverageCommand(c, payer, input, now).status, "replay");
  assert.equal(
    applyCoverageCommand(c, payer, { ...input, validUntil: "2027-01-03T00:00:00Z" }, now).status,
    "conflict"
  );
  assert.equal(
    applyCoverageCommand(c, provider, cmd(c, "request-authorization"), "2027-01-02T00:00:00Z")
      .status,
    "denied"
  );
  assert.equal(
    applyCoverageCommand(c, { ...provider, patient: "other" }, cmd(c, "request-authorization"), now)
      .status,
    "denied"
  );
});
