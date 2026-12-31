import assert from "node:assert/strict";
import test from "node:test";
import { assessPilotReadiness, parseRegister } from "./stage12-pilot-review.mjs";
test("missing or duplicate register identifiers are rejected", () => {
  assert.throws(() => parseRegister("| APR-001 | wrong |", "APR", 20));
  assert.throws(() => parseRegister("| APR-001 | a |\n| APR-001 | b |", "APR", 2));
  assert.throws(() => parseRegister("empty", "APR", 20));
});
const approval = [
  "APR-001",
  "Clinical",
  "Scope",
  "Pilot",
  "Clinical Lead",
  "Not supplied",
  "Domain capacity",
  "Required evidence",
  "EVIDENCE-NOT-PRESENT",
  "None",
  "Review",
  "Expiry",
  "No",
  "Yes",
  "Yes",
  "Owner",
  "Next",
  "Risk",
  "Dependency",
  "Question"
];
const stop = [
  "STOP-001",
  "privacy stop",
  "critical",
  "trigger",
  "MANUAL-REVIEW-REQUIRED",
  ...Array(21).fill("draft")
];
test("green synthetic tests do not authorize real pilot activity", () => {
  const result = assessPilotReadiness({
    approvals: [approval],
    stops: [stop],
    invariantSummary: { checked: 25, openGates: [], localEvidenceGatePassed: true }
  });
  assert.equal(result.verdict, "PILOT-NO-GO");
  assert.deepEqual(result.pilotApprovalGaps, ["APR-001"]);
});
test("incomplete invariants, missing approval evidence and stop review stay visible", () => {
  const result = assessPilotReadiness({
    approvals: [[...approval.slice(0, 8), "APPROVED", "None", ...approval.slice(10)]],
    stops: [stop],
    invariantSummary: { checked: 24, openGates: ["INV-WFL-009"], localEvidenceGatePassed: false }
  });
  assert.equal(result.verdict, "PILOT-NO-GO");
  assert.equal(result.localAssurancePassed, false);
  assert.deepEqual(result.pilotApprovalGaps, ["APR-001"]);
  assert.deepEqual(result.invariantGaps, ["INV-WFL-009"]);
  assert.deepEqual(result.stopReviewRequired, ["STOP-001"]);
});
