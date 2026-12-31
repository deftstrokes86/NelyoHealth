import assert from "node:assert/strict";
import { test } from "vitest";
import { nextExceptionStep } from "./operator-exception-rules.js";
test("claims open cases and prevents another actor from closing an assigned case", () => {
  assert.deepEqual(nextExceptionStep("open", "unassigned", "acknowledge"), {
    state: "acknowledged",
    owner: "claim"
  });
  assert.equal(nextExceptionStep("acknowledged", "assigned", "resolve"), null);
  assert.deepEqual(nextExceptionStep("acknowledged", "mine", "resolve"), {
    state: "resolved",
    owner: "retain"
  });
});
test("escalation is an active case and requires a different authorized owner", () => {
  assert.deepEqual(nextExceptionStep("acknowledged", "mine", "escalate"), {
    state: "escalated",
    owner: "retain"
  });
  assert.equal(nextExceptionStep("escalated", "mine", "accept-handoff"), null);
  assert.deepEqual(nextExceptionStep("escalated", "assigned", "accept-handoff"), {
    state: "acknowledged",
    owner: "claim"
  });
  assert.equal(nextExceptionStep("escalated", "mine", "resolve"), null);
});
test("legacy and revoked assignment can be reclaimed, but valid ownership cannot be stolen", () => {
  assert.deepEqual(nextExceptionStep("acknowledged", "unavailable", "reclaim"), {
    state: "acknowledged",
    owner: "claim"
  });
  assert.deepEqual(nextExceptionStep("acknowledged", "unassigned", "reclaim"), {
    state: "acknowledged",
    owner: "claim"
  });
  assert.equal(nextExceptionStep("acknowledged", "assigned", "reclaim"), null);
  assert.equal(nextExceptionStep("resolved", "mine", "escalate"), null);
});
