import { describe, expect, it } from "vitest";
import {
  submissionState,
  reviewState,
  canResubmit,
  localIntakeScope
} from "./patient-intake-rules.js";
describe("local synthetic triage routes", () => {
  it("routes patient-selected concern without a clinical diagnosis", () => {
    expect(submissionState("routine")).toBe("pending-review");
    expect(submissionState("urgent")).toBe("urgent-review");
    expect(submissionState("emergency-or-unsure")).toBe("emergency-guidance");
  });
  it("never clears urgent or emergency fixtures, or self-downgrades to routine", () => {
    expect(reviewState("urgent-review", "urgent", "clear-routine-fixture")).toBeNull();
    expect(
      reviewState("emergency-guidance", "emergency-or-unsure", "clear-routine-fixture")
    ).toBeNull();
    expect(reviewState("pending-review", "routine", "clear-routine-fixture")).toBe(
      "cleared-for-rehearsal"
    );
    expect(reviewState("urgent-review", "urgent", "require-in-person")).toBe("in-person-guidance");
    expect(canResubmit("emergency-or-unsure", "routine")).toBe(false);
    expect(canResubmit("urgent", "routine")).toBe(false);
    expect(canResubmit("emergency-or-unsure", "urgent")).toBe(false);
    expect(canResubmit("urgent", "emergency-or-unsure")).toBe(true);
  });
  it("requires explicit local scope", () => {
    expect(localIntakeScope(process.env, { host: "127.0.0.1", database: "production" })).toBeNull();
  });
});
