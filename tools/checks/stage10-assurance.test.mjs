import assert from "node:assert/strict";
import test from "node:test";
import { auditEvidence } from "./stage10-assurance.mjs";

const manifest = [
  {
    id: "INV-WFL-001",
    level: "local-evidence",
    specs: [{ file: "tests/integration/identity.spec.ts", title: "one account" }]
  },
  { id: "INV-WFL-002", level: "approval-gated", specs: [] }
];
const testReport = (status = "passed", testStatus = "passed") => ({
  success: status === "passed",
  testResults: [
    {
      name: "/fixture/tests/integration/identity.spec.ts",
      status,
      assertionResults: [{ title: "enforces one account", status: testStatus }]
    }
  ]
});
test("counts only observed passing test assertions and keeps approval gates open", () => {
  const result = auditEvidence(manifest, ["INV-WFL-001", "INV-WFL-002"], [testReport()]);
  assert.equal(result.ok, true);
  assert.deepEqual(result.openGates, ["INV-WFL-002"]);
  assert.equal(result.rows[0].verified, true);
});
test("rejects missing, skipped, failed and similarly named evidence", () => {
  for (const reports of [
    [],
    [testReport("passed", "skipped")],
    [testReport("failed")],
    [
      {
        ...testReport(),
        testResults: [
          {
            ...testReport().testResults[0],
            name: "/fixture/tests/integration/other-identity.spec.ts"
          }
        ]
      }
    ]
  ]) {
    assert.equal(auditEvidence(manifest, ["INV-WFL-001", "INV-WFL-002"], reports).ok, false);
  }
});
test("rejects incomplete or duplicate invariant coverage", () => {
  assert.equal(
    auditEvidence(manifest.slice(0, 1), ["INV-WFL-001", "INV-WFL-002"], [testReport()]).ok,
    false
  );
  assert.equal(
    auditEvidence([...manifest, manifest[0]], ["INV-WFL-001", "INV-WFL-002"], [testReport()]).ok,
    false
  );
});
