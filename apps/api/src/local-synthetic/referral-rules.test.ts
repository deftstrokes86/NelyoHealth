import { describe, expect, it } from "vitest";
import { nextReferralState, nextEscalationState, referralPriorities } from "./referral-rules.js";

describe("local referral and acute escalation rules", () => {
  it("requires patient consent, receiving acceptance and treating-clinician review before closure", () => {
    expect(nextReferralState("issued", "send", "owner")).toBeNull();
    expect(nextReferralState("issued", "consent", "patient")).toBe("sent");
    expect(nextReferralState("sent", "accept", "owner")).toBeNull();
    expect(nextReferralState("sent", "accept", "receiver")).toBe("accepted");
    expect(nextReferralState("accepted", "schedule", "receiver")).toBe("scheduled");
    expect(nextReferralState("scheduled", "attend", "receiver")).toBe("attended");
    expect(nextReferralState("attended", "return-outcome", "receiver")).toBe("outcome-returned");
    expect(nextReferralState("outcome-returned", "close", "receiver")).toBeNull();
    expect(nextReferralState("outcome-returned", "close", "owner")).toBe("closed");
    expect(nextReferralState("closed", "cancel", "patient")).toBeNull();
  });
  it("keeps rejection and no-show visible for follow-up and withdrawal revokes sharing", () => {
    expect(nextReferralState("sent", "decline", "receiver")).toBe("declined");
    expect(nextReferralState("scheduled", "no-show", "receiver")).toBe("no-show");
    expect(nextReferralState("declined", "escalate", "owner")).toBe("escalated");
    expect(nextReferralState("no-show", "close", "owner")).toBeNull();
    expect(nextReferralState("accepted", "cancel", "patient")).toBe("cancelled");
    expect(nextReferralState("escalated", "cancel", "patient")).toBe("cancelled");
  });
  it("does not close an acute case based on a screen, no contact or patient acknowledgment", () => {
    expect(nextEscalationState("open", "acknowledge", "patient")).toBeNull();
    expect(nextEscalationState("open", "close", "owner")).toBeNull();
    expect(nextEscalationState("open", "contact-failed", "owner")).toBe("contact-failed");
    expect(nextEscalationState("contact-failed", "close", "owner")).toBeNull();
    expect(nextEscalationState("contact-failed", "contact-confirmed", "owner")).toBe(
      "contact-confirmed"
    );
    expect(nextEscalationState("contact-confirmed", "outcome-confirmed", "owner")).toBe(
      "outcome-confirmed"
    );
    expect(nextEscalationState("outcome-confirmed", "close", "owner")).toBe("closed");
    expect(nextEscalationState("closed", "contact-failed", "owner")).toBeNull();
    expect(referralPriorities).toEqual(["routine", "priority", "urgent", "emergency"]);
  });
});
