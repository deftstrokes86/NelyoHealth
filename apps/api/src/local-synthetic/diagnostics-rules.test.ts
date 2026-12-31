import { describe, expect, it } from "vitest";
import { diagnosticTransition, validFixtureTest, validFixtureResult } from "./diagnostics-rules.js";
describe("local diagnostic safeguards", () => {
  it("can only self-request an explicitly authorized synthetic test", () => {
    expect(validFixtureTest("SYN-LAB-DEMO", true, true)).toBe(true);
    expect(validFixtureTest("SYN-LAB-DEMO", true, false)).toBe(false);
    expect(validFixtureTest("SYN-LAB-DEMO", false, false)).toBe(true);
    expect(validFixtureTest("real-test", false, true)).toBe(false);
  });
  it("enforces sequencing, rejects wrong specimen and never releases a result before review", () => {
    expect(diagnosticTransition("requested", "select")).toBe("selected");
    expect(diagnosticTransition("selected", "fixture-pay")).toBe("booked");
    expect(diagnosticTransition("selected", "collect")).toBeNull();
    expect(diagnosticTransition("booked", "collect", false)).toBeNull();
    expect(diagnosticTransition("booked", "collect", true)).toBe("collected");
    expect(diagnosticTransition("collected", "reject", true)).toBe("recollection-required");
    expect(diagnosticTransition("recollection-required", "collect", true)).toBe("collected");
    expect(diagnosticTransition("collected", "result", true)).toBe("review");
    expect(diagnosticTransition("review", "review", true)).toBe("verified");
    expect(diagnosticTransition("review", "release", true)).toBeNull();
    expect(diagnosticTransition("verified", "release", true)).toBe("released");
    expect(diagnosticTransition("released", "result", true)).toBeNull();
    expect(diagnosticTransition("released", "correct", true)).toBe("collected");
    expect(diagnosticTransition("verified", "cancel")).toBeNull();
  });
  it("rejects non-fixture observations", () => {
    expect(validFixtureResult("SYN-RESULT-123")).toBe(true);
    expect(validFixtureResult("private real result")).toBe(false);
    expect(validFixtureResult("SYN-" + "x".repeat(1000))).toBe(false);
  });
});
describe("advanced specimen-bound result safety", () => {
  it("denies wrong or absent specimen references at each staff transition", () => {
    for (const [state, action] of [
      ["collected", "result"],
      ["collected", "reject"],
      ["review", "review"],
      ["verified", "release"],
      ["released", "correct"]
    ] as const)
      expect(diagnosticTransition(state, action, false)).toBeNull();
  });
});
