import assert from "node:assert/strict";
import { test } from "vitest";
import { advancePrivacyCase, type PrivacyCase, type Reviewer } from "./privacy-review.js";
const c: PrivacyCase = {
  id: "case",
  tenant: "tenant",
  subject: "person",
  requester: "requester",
  kind: "erase",
  state: "submitted",
  version: 1,
  legalHold: true,
  identityReviewer: null,
  reviewedBy: null,
  history: []
};
const identity: Reviewer = {
  actor: "identity-reviewer",
  tenant: "tenant",
  subject: "person",
  role: "identity-reviewer",
  active: true
};
const privacy: Reviewer = { ...identity, actor: "privacy-reviewer", role: "privacy-reviewer" };
const cmd = (v: PrivacyCase, action: string, extra = {}, key = action) => ({
  action,
  expectedVersion: v.version,
  idempotencyKey: key,
  ...extra
});
test("verification and privacy review are independent; legal hold prevents erasure", () => {
  assert.equal(
    advancePrivacyCase(
      c,
      { ...identity, actor: c.requester },
      cmd(c, "verify-identity", { evidenceRef: "fixture" })
    ).status,
    "denied"
  );
  const verified = advancePrivacyCase(
    c,
    identity,
    cmd(c, "verify-identity", { evidenceRef: "fixture" })
  );
  assert.equal(verified.status, "applied");
  const v = verified.case!;
  assert.equal(
    advancePrivacyCase(v, { ...privacy, actor: identity.actor }, cmd(v, "review")).status,
    "denied"
  );
  const reviewed = advancePrivacyCase(v, privacy, cmd(v, "review"));
  assert.equal(reviewed.case?.state, "blocked-hold");
  assert.equal(reviewed.mayErase, false);
  assert.equal(reviewed.mayExport, false);
  assert.equal(
    advancePrivacyCase(reviewed.case!, privacy, cmd(reviewed.case!, "erase")).status,
    "denied"
  );
});
test("even a reviewed fixture is not authority to export delete or disclose", () => {
  const access = { ...c, kind: "access", legalHold: false } as const;
  const v = advancePrivacyCase(
    access,
    identity,
    cmd(access, "verify-identity", { evidenceRef: "fixture" })
  ).case!;
  const r = advancePrivacyCase(v, privacy, cmd(v, "review"));
  assert.equal(r.case?.state, "ready-for-controlled-review");
  assert.equal(r.mayExport, false);
  assert.equal(r.mayErase, false);
  assert.equal(r.mayDisclose, false);
  assert.equal(
    advancePrivacyCase(v, { ...privacy, subject: "wrong" }, cmd(v, "review")).status,
    "denied"
  );
  assert.equal(
    advancePrivacyCase(v, identity, cmd(access, "verify-identity", { evidenceRef: "fixture" }))
      .status,
    "replay"
  );
});
