import assert from "node:assert/strict";
import { test } from "vitest";
import {
  reserveBenefit,
  releaseBenefit,
  aggregateBenefits,
  type Plan,
  type Member,
  type Allocation
} from "./enterprise-benefit-rules.js";
const plan: Plan = {
  id: "plan",
  tenant: "employer",
  budgetMinor: 1000,
  memberCapMinor: 600,
  active: true
};
const member: Member = { id: "member", planId: "plan", active: true, participationApproved: true };
const other: Member = { ...member, id: "other" };
test("fixture employer allocation is bounded by both benefit limits and plan budget, not cash", () => {
  const a = reserveBenefit(plan, member, [], "service1", 500, "key1");
  assert.equal(a.status, "reserved");
  assert.equal(
    reserveBenefit(plan, member, [a.allocation!], "service2", 101, "key2").status,
    "denied"
  );
  assert.equal(
    reserveBenefit(plan, other, [a.allocation!], "service3", 501, "key3").status,
    "denied"
  );
  assert.equal(
    reserveBenefit(plan, other, [a.allocation!], "service3", 500, "key3").status,
    "reserved"
  );
  assert.equal(a.fundingSecured, false);
  assert.equal(a.clinicalAccess, false);
});
test("replay is exact and released benefit is not silently reused", () => {
  const a = reserveBenefit(plan, member, [], "service1", 500, "key1").allocation!;
  assert.equal(reserveBenefit(plan, member, [a], "service1", 500, "key1").status, "replay");
  assert.equal(reserveBenefit(plan, member, [a], "service1", 501, "key1").status, "conflict");
  assert.equal(reserveBenefit(plan, member, [a], "service1", 500, "another").status, "conflict");
  assert.equal(
    reserveBenefit(plan, { ...member, active: false }, [a], "service1", 500, "key1").status,
    "denied"
  );
  const released = releaseBenefit(a);
  assert.equal(released.state, "released");
  assert.equal(
    reserveBenefit(plan, member, [released], "service1", 500, "another").status,
    "conflict"
  );
  const summary = aggregateBenefits(plan, [released]);
  assert.deepEqual(Object.keys(summary).sort(), [
    "allocatedMinor",
    "budgetMinor",
    "fundingSecured",
    "livePayment",
    "remainingMinor",
    "reservedCount",
    "reviewRequired"
  ]);
  assert.equal(summary.remainingMinor, 1000);
  assert.ok(!JSON.stringify(summary).includes("member"));
});
