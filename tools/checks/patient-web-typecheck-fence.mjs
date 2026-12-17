#!/usr/bin/env node
/**
 * Patient-web typecheck fence (roadmap M7.1 review carry-item).
 *
 * The two grandfathered marketing errors have been fixed. Require the complete
 * patient-web check to pass, including tools and any errors without a TS code.
 */
import { spawnSync } from "node:child_process";

const result = spawnSync("pnpm", ["--filter", "@nelyohealth/patient-web", "typecheck"], {
  stdio: "inherit",
  shell: process.platform === "win32"
});

if (result.status !== 0) {
  if (result.error) {
    console.error(`Could not run the patient-web typecheck: ${result.error.message}`);
  } else if (result.signal) {
    console.error(`Patient-web typecheck stopped: ${result.signal}`);
  }
  console.error("FAIL: patient-web typecheck did not complete successfully.");
  process.exit(result.status ?? 1);
}

console.log("Patient-web fence OK: typecheck passed with no exemptions.");
