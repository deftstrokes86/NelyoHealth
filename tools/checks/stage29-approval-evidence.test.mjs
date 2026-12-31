import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseRegister } from "./stage12-pilot-review.mjs";
import { reviewEvidenceMetadata } from "./stage29-approval-evidence.mjs";
const rows = parseRegister(readFileSync("docs/governance/approval-register.md", "utf8"), "APR", 20);
const row = rows[0];
const record = {
  approvalId: row[0],
  scope: row[3],
  approverRole: row[4],
  approverRef: "fixture-reviewer",
  submittedByRef: "fixture-submitter",
  evidenceRef: "fixture-evidence",
  reviewedAt: "2026-12-01T00:00:00Z",
  expiresAt: "2027-01-01T00:00:00Z",
  conditions: "fixture-only"
};
const at = "2026-12-31T00:00:00Z";
test("historical approvals remain blocked even with structurally complete synthetic evidence", () => {
  const result = reviewEvidenceMetadata(rows, [record], at);
  assert.equal(result.verdict, "PILOT-NO-GO");
  assert.equal(result.completeMetadata, 1);
  assert.equal(result.missingMetadata, 37);
  assert.equal(result.authorized, false);
});
test("rejects duplicates, wrong scope or authority, missing evidence and expiry", () => {
  for (const candidate of [
    { ...record, scope: "other" },
    { ...record, approverRole: "other" },
    { ...record, approverRef: record.submittedByRef },
    { ...record, evidenceRef: "" },
    { ...record, expiresAt: at },
    { ...record, reviewedAt: "2027-01-01T00:00:00Z" }
  ])
    assert.equal(reviewEvidenceMetadata(rows, [candidate], at).completeMetadata, 0);
  assert.throws(() => reviewEvidenceMetadata(rows, [record, record], at));
  assert.throws(() => reviewEvidenceMetadata(rows, [{ ...record, approvalId: "APR-999" }], at));
});
