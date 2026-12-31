import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeVitest, assessTechnicalEvidence } from "./stage30-release-evidence.mjs";
const ok = (tests, files = 10) =>
  `Test Files  ${files} passed (${files})\n      Tests  ${tests} passed (${tests})\n`;
test("requires an actual complete passing summary and rejects skips and failures", () => {
  assert.equal(summarizeVitest(ok(318)).passed, 318);
  for (const bad of [
    "",
    "Tests  318 passed | 4 skipped (322)",
    "Tests  1 failed | 318 passed (319)",
    "Tests  318 passed (318)\nFAIL unrelated"
  ])
    assert.throws(() => summarizeVitest(bad));
});
test("technical evidence never grants release permission", () => {
  const reviews = {
    unit: ok(318, 41),
    integration: ok(239, 54),
    contract: ok(7, 2),
    recovery: { status: "passed", migrationCount: 63, fixtureCount: 3, tableCount: 120 },
    browser: ["caregiver", "finance", "diagnostics", "clinical-records", "operator"]
  };
  const result = assessTechnicalEvidence(reviews);
  assert.equal(result.localEvidenceComplete, true);
  assert.equal(result.pilotVerdict, "PILOT-NO-GO");
  assert.equal(result.mainMergeAuthorized, false);
  assert.equal(assessTechnicalEvidence({ ...reviews, browser: [] }).localEvidenceComplete, false);
  assert.equal(
    assessTechnicalEvidence({ ...reviews, integration: ok(229, 54) }).localEvidenceComplete,
    false
  );
  assert.equal(
    assessTechnicalEvidence({ ...reviews, integration: ok(239, 53) }).localEvidenceComplete,
    false
  );
});
