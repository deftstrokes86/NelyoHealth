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
    expect(diagnosticTransition("collected", "reject")).toBe("recollection-required");
    expect(diagnosticTransition("recollection-required", "collect", true)).toBe("collected");
    expect(diagnosticTransition("collected", "result")).toBe("review");
    expect(diagnosticTransition("review", "review")).toBe("verified");
    expect(diagnosticTransition("review", "release")).toBeNull();
    expect(diagnosticTransition("verified", "release")).toBe("released");
    expect(diagnosticTransition("released", "result")).toBeNull();
    expect(diagnosticTransition("released", "correct")).toBe("collected");
    expect(diagnosticTransition("verified", "cancel")).toBeNull();
  });
  it("rejects non-fixture observations", () => {
    expect(validFixtureResult("SYN-RESULT-123")).toBe(true);
    expect(validFixtureResult("private real result")).toBe(false);
    expect(validFixtureResult("SYN-" + "x".repeat(1000))).toBe(false);
  });
});
