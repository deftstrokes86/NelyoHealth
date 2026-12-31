import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const spec = (file, title) => ({ file: "tests/integration/" + file + ".spec.ts", title });
const row = (number, level, specs, note) => ({
  id: "INV-WFL-" + String(number).padStart(3, "0"),
  level,
  specs,
  note
});
export const stage10Manifest = [
  row(
    1,
    "local-evidence",
    [
      spec("database-identity-repository", "one account per person"),
      spec("database-patient-profile", "duplicate medical identifier")
    ],
    "Provider/sponsor real data reconciliation remains untested."
  ),
  row(
    2,
    "local-evidence",
    [spec("database-family-funding", "separate care-circle authority")],
    "Synthetic finance does not grant clinical access."
  ),
  row(
    3,
    "partial",
    [spec("database-local-referrals", "emergency closure separately")],
    "Emergency independence is exercised locally; real emergency services and country-specific clinical signoff remain open."
  ),
  row(
    4,
    "local-evidence",
    [spec("database-pharmacy-inventory", "reserves once and restores expiry")],
    "Synthetic inventory only."
  ),
  row(
    5,
    "partial",
    [
      spec("database-local-finance", "records discrepancy then reconciles"),
      spec("database-pharmacy-inventory", "reserves once")
    ],
    "Integrated real settlement and fulfilment exceptions are not proven."
  ),
  row(
    6,
    "local-evidence",
    [
      spec("database-pharmacy-inventory", "without leaking branch location"),
      spec("database-local-diagnostics", "prevents cross-account use")
    ],
    "Existing synthetic provider projections; production disclosure approval separate."
  ),
  row(
    7,
    "local-evidence",
    [spec("payment-refund-runtime", "denies disclosure when authorization is missing")],
    "Generic payment does not authorize disclosure."
  ),
  row(
    8,
    "partial",
    [
      spec("payment-refund-runtime", "denies disclosure when tenant context mismatches"),
      spec("payment-refund-runtime", "rejects invalid payment transitions")
    ],
    "Production payment state and callback matrix remains gated."
  ),
  row(
    9,
    "approval-gated",
    [],
    "Refund, reversal and chargeback disclosure policy requires approval."
  ),
  row(
    10,
    "local-evidence",
    [
      spec("database-medical-record", "amends an entry by appending"),
      spec("database-local-diagnostics", "independent specimen results"),
      spec("database-local-referrals", "preserves versioned history")
    ],
    "Signed and verified synthetic record corrections."
  ),
  row(
    11,
    "approval-gated",
    [],
    "Critical results require clinically approved acknowledgement, contact and escalation workflow."
  ),
  row(
    12,
    "local-evidence",
    [spec("database-appointment-operations", "suspended clinician or clinic cannot book")],
    "Credential fixture only; real regulator and expiry process not validated."
  ),
  row(
    13,
    "local-evidence",
    [
      spec("database-consent", "withdraws consent"),
      spec("api-cross-patient-capacity", "withdrawing the patient's consent")
    ],
    "Prospective access denied, history retained."
  ),
  row(
    14,
    "partial",
    [spec("database-appointment-operations", "no-show after elapsed unstarted slot")],
    "Appointment/encounter separation; real video integration not verified."
  ),
  row(
    15,
    "partial",
    [spec("database-prescription", "refuses dispensing a cancelled one")],
    "Clinical authorization separate; external pharmacy review still untested."
  ),
  row(
    16,
    "local-evidence",
    [spec("database-local-diagnostics", "independent specimen results")],
    "Local diagnostic identity and order flow."
  ),
  row(
    17,
    "partial",
    [
      spec(
        "database-prescription",
        "denies prescribing without consent and without an active encounter"
      ),
      spec("database-local-diagnostics", "independent specimen results")
    ],
    "No autonomous prescribing; complete cross-provider clinical review still required."
  ),
  row(
    18,
    "open",
    [],
    "Real delivery integration/minimization needs separately tested projections."
  ),
  row(
    19,
    "partial",
    [spec("database-transactional-command", "persists nothing")],
    "Command atomicity shown; production remediation and incident procedure not rehearsed."
  ),
  row(
    20,
    "local-evidence",
    [
      spec("database-transactional-command", "outbox event, and the audit event together"),
      spec("api-auth-http", "MFA")
    ],
    "Local state/audit/outbox evidence; production log review separate."
  ),
  row(
    21,
    "partial",
    [
      spec("database-local-finance", "exactly once"),
      spec("database-notification", "does not double-notify")
    ],
    "External callbacks not authorized or verified."
  ),
  row(
    22,
    "local-evidence",
    [spec("database-local-finance", "rejects stale/concurrent commands")],
    "Synthetic finance version guards."
  ),
  row(
    23,
    "local-evidence",
    [
      spec("database-medical-record", "preserving its content"),
      spec("database-local-referrals", "preserves versioned history")
    ],
    "Terminal synthetic history."
  ),
  row(
    24,
    "local-evidence",
    [spec("database-notification", "reference-only notification")],
    "No real communication sent."
  ),
  row(
    25,
    "local-evidence",
    [
      spec("database-tenant-scope-belt", "MISMATCHED organization fails closed"),
      spec("api-cross-patient-capacity", "identical 404")
    ],
    "Patient and tenant isolation in local suites."
  )
];

export function auditEvidence(manifest, expectedIds, reports) {
  const ids = manifest.map((item) => item.id);
  const unique = new Set(ids);
  const complete =
    unique.size === ids.length &&
    expectedIds.length === ids.length &&
    expectedIds.every((id) => unique.has(id));
  const allowed = new Set(["local-evidence", "partial", "approval-gated", "open"]);
  const validReports = reports.length > 0 && reports.every((r) => r.success === true);
  const tests = reports.flatMap((r) => r.testResults ?? []);
  const matches = ({ file, title }) =>
    tests.some((t) => {
      const path = String(t.name ?? "").replaceAll("\\", "/");
      return (
        (path === file || path.endsWith("/" + file)) &&
        t.status === "passed" &&
        (t.assertionResults ?? []).some(
          (a) => a.status === "passed" && String(a.title ?? "").includes(title)
        )
      );
    });
  const rows = manifest.map((item) => ({
    ...item,
    verified: item.specs.length > 0 && item.specs.every(matches)
  }));
  const evidencePresent = rows.every(
    (r) => allowed.has(r.level) && (["open", "approval-gated"].includes(r.level) || r.verified)
  );
  return {
    ok: complete && validReports && evidencePresent,
    rows,
    openGates: rows.filter((r) => r.level !== "local-evidence").map((r) => r.id)
  };
}

function main() {
  const contract = readFileSync("docs/workflows/cross-workflow-invariants.md", "utf8");
  const expectedIds = [
    ...new Set([...contract.matchAll(/^\| (INV-WFL-\d+) \|/gm)].map((match) => match[1]))
  ];
  const reports = process.argv.slice(2).map((path) => JSON.parse(readFileSync(path, "utf8")));
  const result = auditEvidence(stage10Manifest, expectedIds, reports);
  for (const item of result.rows)
    console.log(item.id, item.level, item.verified ? "observed" : "not demonstrated", item.note);
  console.log(
    JSON.stringify(
      {
        inventoryComplete: expectedIds.length === 25 && result.rows.length === 25,
        checked: result.rows.length,
        openGates: result.openGates,
        localEvidenceGatePassed: result.ok
      },
      null,
      2
    )
  );
  if (!result.ok || expectedIds.length !== 25) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
