import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseRegister } from "./stage12-pilot-review.mjs";
const text = (value) => typeof value === "string" && value.trim().length > 0;
export function reviewEvidenceMetadata(rows, evidence, at) {
  const now = Date.parse(at);
  if (!Number.isFinite(now) || !Array.isArray(rows) || !Array.isArray(evidence))
    throw Error("Invalid review inputs");
  const catalogue = new Map(rows.map((row) => [row[0], row]));
  if (catalogue.size !== rows.length || rows.some((row) => row.length !== 20))
    throw Error("Duplicate or malformed register");
  const byId = new Map();
  for (const record of evidence) {
    if (!record || !catalogue.has(record.approvalId) || byId.has(record.approvalId))
      throw Error("Unknown or duplicate approval evidence");
    byId.set(record.approvalId, record);
  }
  const details = rows.map((row) => {
    const r = byId.get(row[0]);
    if (!r) return { approvalId: row[0], metadata: "missing", blocksPilot: row[14] !== "No" };
    const reviewed = Date.parse(r.reviewedAt),
      expires = Date.parse(r.expiresAt);
    const valid =
      r.scope === row[3] &&
      r.approverRole === row[4] &&
      [r.approverRef, r.submittedByRef, r.evidenceRef, r.conditions].every(text) &&
      r.approverRef !== r.submittedByRef &&
      Number.isFinite(reviewed) &&
      Number.isFinite(expires) &&
      reviewed <= now &&
      expires > now &&
      expires > reviewed;
    // Do not output identities, evidence locations or case details.
    return {
      approvalId: row[0],
      metadata: valid ? "structurally-complete-not-verified" : "invalid",
      blocksPilot: row[14] !== "No"
    };
  });
  return {
    verdict: "PILOT-NO-GO",
    authorized: false,
    reviewOnly: true,
    completeMetadata: details.filter((d) => d.metadata === "structurally-complete-not-verified")
      .length,
    missingMetadata: details.filter((d) => d.metadata === "missing").length,
    invalidMetadata: details.filter((d) => d.metadata === "invalid").length,
    historicalPilotBlockingRows: details.filter((d) => d.blocksPilot).length,
    details
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const rows = parseRegister(
    readFileSync("docs/governance/approval-register.md", "utf8"),
    "APR",
    20
  );
  // Optional local, synthetic metadata only; never read actual approval documents.
  const evidence = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], "utf8")) : [];
  console.log(
    JSON.stringify(reviewEvidenceMetadata(rows, evidence, new Date().toISOString()), null, 2)
  );
}
