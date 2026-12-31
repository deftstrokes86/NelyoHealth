import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function parseRegister(markdown, prefix, columns) {
  const pattern = new RegExp("^\\| " + prefix + "-\\d+ \\|");
  const rows = markdown
    .split(/\r?\n/)
    .filter((line) => pattern.test(line))
    .map((line) =>
      line
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((cell) => cell.trim())
    );
  if (
    !rows.length ||
    rows.some((row) => row.length !== columns) ||
    new Set(rows.map((row) => row[0])).size !== rows.length
  )
    throw new Error("Missing, duplicate or malformed " + prefix + " register rows");
  return rows;
}
const missing = (value) =>
  !value || /^(none\b|not supplied\b|pending\b|unknown\b|n\/a$)/i.test(value.trim());
export function assessPilotReadiness({ approvals, stops, invariantSummary }) {
  // These are historical draft rows for reconciliation, not authenticated approvals.
  const pilotApprovalGaps = approvals
    .filter(
      (row) => row[14] !== "No" && (row[8] !== "APPROVED" || missing(row[5]) || missing(row[9]))
    )
    .map((row) => row[0]);
  return {
    verdict: "PILOT-NO-GO",
    reviewOnly: true,
    localAssurancePassed:
      invariantSummary?.checked === 25 && invariantSummary?.localEvidenceGatePassed === true,
    invariantGaps: Array.isArray(invariantSummary?.openGates)
      ? invariantSummary.openGates
      : ["missing-assurance-evidence"],
    approvalRows: approvals.length,
    pilotApprovalGaps,
    stopConditionRows: stops.length,
    stopReviewRequired: stops.map((row) => row[0]),
    externalReview:
      "Historical entries need current reconciliation and independent domain-owner approval. This tool cannot authorize any pilot, deployment, payment or clinical activity."
  };
}
function main() {
  const approvals = parseRegister(
    readFileSync("docs/governance/approval-register.md", "utf8"),
    "APR",
    20
  );
  const stops = parseRegister(
    readFileSync("docs/operations/pilot-stop-conditions.md", "utf8"),
    "STOP",
    26
  );
  if (approvals.length !== 38 || stops.length !== 55)
    throw new Error("Approval/stop inventory changed; reconcile the new catalogue before use.");
  const invariantSummary = JSON.parse(readFileSync(process.argv[2], "utf8"));
  const result = assessPilotReadiness({ approvals, stops, invariantSummary });
  console.log(JSON.stringify(result, null, 2));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
