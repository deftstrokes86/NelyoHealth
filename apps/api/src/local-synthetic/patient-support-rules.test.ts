import { describe, expect, it } from "vitest";
import {
  nextSupportState,
  parseSupportAction,
  parseSupportRequest,
  supportStates
} from "./patient-support-rules.js";

describe("synthetic patient support request boundary", () => {
  it("only accepts closed request kinds, without identity details, clinical content or subject selectors", () => {
    expect(parseSupportRequest({ kind: "account-help" })).toBe("account-help");
    expect(parseSupportRequest({ kind: "identity-review-help" })).toBe("identity-review-help");
    expect(parseSupportRequest({ kind: "lost-authenticator" })).toBe("lost-authenticator");
    expect(parseSupportRequest({ kind: "service-complaint" })).toBe("service-complaint");
    for (const body of [
      null,
      {},
      [],
      { kind: "billing" },
      { kind: "account-help", accountId: "other" },
      { kind: "account-help", note: "not permitted" },
      { kind: "lost-authenticator", password: "not permitted" }
    ]) {
      expect(parseSupportRequest(body)).toBeNull();
    }
  });
  it("rejects malformed revisions, spoofed actor/action and extra inputs", () => {
    for (const version of [-1, 0, 1.5, "1", Infinity, 2147483647]) {
      expect(parseSupportAction({ action: "acknowledge", version }, "patient")).toBeNull();
    }
    expect(parseSupportAction({ action: "acknowledge", version: 3 }, "patient")).toEqual({
      action: "acknowledge",
      version: 3
    });
    expect(
      parseSupportAction({ action: "acknowledge", version: 3, consent: "clinical" }, "patient")
    ).toBeNull();
    expect(parseSupportAction({ action: "acknowledge", version: 3 }, "operator")).toBeNull();
    expect(parseSupportAction({ action: "close", version: 3 }, "patient")).toBeNull();
    expect(parseSupportAction({ action: "reset-factor", version: 3 }, "operator")).toBeNull();
    expect(
      parseSupportAction({ action: "route", version: 3, reviewer_id: "forged" }, "operator")
    ).toBeNull();
  });
});

describe("support workflow transition rules", () => {
  it("requires patient acknowledgement after operator routing before closure", () => {
    expect(nextSupportState("open", "triage", "operator")).toBe("triaged");
    expect(nextSupportState("triaged", "route", "operator")).toBe("awaiting-patient");
    expect(nextSupportState("awaiting-patient", "acknowledge", "patient")).toBe("handoff-ready");
    expect(nextSupportState("handoff-ready", "close", "operator")).toBe("closed");
    for (const state of supportStates.filter((s) => s !== "handoff-ready")) {
      expect(nextSupportState(state, "close", "operator")).toBeNull();
    }
    expect(nextSupportState("awaiting-patient", "acknowledge", "operator")).toBeNull();
    expect(nextSupportState("open", "route", "operator")).toBeNull();
  });
  it("lets only the patient cancel any live case, with terminal states immutable", () => {
    for (const state of supportStates) {
      expect(nextSupportState(state, "cancel", "operator")).toBeNull();
      expect(nextSupportState(state, "cancel", "patient")).toBe(
        state === "closed" || state === "cancelled" ? null : "cancelled"
      );
    }
    expect(nextSupportState("cancelled", "close", "operator")).toBeNull();
  });
});
