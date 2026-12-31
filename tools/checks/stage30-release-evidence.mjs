import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
export function summarizeVitest(log) {
  if (typeof log !== "string" || /^\s*FAIL\s/m.test(log) || /Failed Tests\s+[1-9]/.test(log))
    throw Error("Test failure or unavailable evidence");
  const files = [...log.matchAll(/^\s*Test Files\s+(\d+) passed \((\d+)\)\s*$/gm)];
  const tests = [...log.matchAll(/^\s*Tests\s+(\d+) passed \((\d+)\)\s*$/gm)];
  if (
    files.length !== 1 ||
    tests.length !== 1 ||
    /^(?:\s*Test Files|\s*Tests).*(?:failed|skipped)/m.test(log)
  )
    throw Error("Incomplete or ambiguous test summary");
  if (files[0][1] !== files[0][2] || tests[0][1] !== tests[0][2] || Number(tests[0][1]) === 0)
    throw Error("Unreconciled result");
  return { files: Number(files[0][1]), passed: Number(tests[0][1]) };
}
export function assessTechnicalEvidence({ unit, integration, contract, recovery, browser }) {
  const units = summarizeVitest(unit),
    integrations = summarizeVitest(integration),
    contracts = summarizeVitest(contract);
  const expected = ["caregiver", "finance", "diagnostics", "clinical-records", "operator"];
  const missingBrowsers = expected.filter((name) => !browser?.includes(name));
  const recoveryPassed =
    recovery?.status === "passed" &&
    recovery.migrationCount >= 63 &&
    recovery.fixtureCount === 3 &&
    recovery.tableCount >= 120;
  return {
    reviewOnly: true,
    localEvidenceComplete:
      units.passed >= 318 &&
      units.files >= 41 &&
      integrations.passed >= 239 &&
      integrations.files >= 54 &&
      contracts.passed >= 7 &&
      contracts.files >= 2 &&
      recoveryPassed &&
      missingBrowsers.length === 0,
    tests: { unit: units, integration: integrations, contract: contracts },
    recoveryPassed,
    missingBrowsers,
    pilotVerdict: "PILOT-NO-GO",
    mainMergeAuthorized: false
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [unitPath, integrationPath, contractPath, recoveryPath, ...browserPaths] =
    process.argv.slice(2);
  const browser = [];
  for (const item of browserPaths) {
    const split = item.indexOf("=");
    if (split < 1) throw Error("Expected named browser log path");
    const name = item.slice(0, split),
      log = readFileSync(item.slice(split + 1), "utf8");
    const markers = {
      caregiver: /^PASS: actual local caregiver portal;/m,
      finance: /^Finance browser: .* passed\.$/m,
      diagnostics: /^PASS: actual local API\/BFF\/Next patient\/mobile,/m,
      "clinical-records": /^PASS: actual Next\/Nest\/PostgreSQL browser journey;/m,
      operator: /^Operator browser: .* passed\.$/m
    };
    if (markers[name]?.test(log) && !/^(?:Error:|AssertionError)/m.test(log)) browser.push(name);
  }
  const result = assessTechnicalEvidence({
    unit: readFileSync(unitPath, "utf8"),
    integration: readFileSync(integrationPath, "utf8"),
    contract: readFileSync(contractPath, "utf8"),
    recovery: JSON.parse(readFileSync(recoveryPath, "utf8")),
    browser
  });
  console.log(JSON.stringify(result, null, 2));
  if (!result.localEvidenceComplete) process.exitCode = 1;
}
