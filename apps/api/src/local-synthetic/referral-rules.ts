export const referralPriorities = ["routine", "priority", "urgent", "emergency"] as const;
export type ReferralPriority = (typeof referralPriorities)[number];
export type ReferralActor = "owner" | "patient" | "receiver";
export type ReferralState =
  | "issued"
  | "sent"
  | "accepted"
  | "scheduled"
  | "attended"
  | "outcome-returned"
  | "declined"
  | "no-show"
  | "escalated"
  | "cancelled"
  | "expired"
  | "closed";
export type EscalationState =
  | "open"
  | "contact-failed"
  | "contact-confirmed"
  | "outcome-confirmed"
  | "closed";

export function nextReferralState(
  state: ReferralState,
  action: string,
  actor: ReferralActor
): ReferralState | null {
  if (actor === "patient" && action === "withdraw-sharing" && state === "closed") return "closed";
  if (state === "closed" || state === "cancelled" || state === "expired") return null;
  if (actor === "patient" && action === "consent" && state === "issued") return "sent";
  if ((actor === "patient" || actor === "owner") && action === "cancel") return "cancelled";
  if (
    actor === "owner" &&
    action === "expire" &&
    ["issued", "sent", "accepted", "declined", "no-show"].includes(state)
  )
    return "expired";
  if (actor === "owner" && action === "reopen" && ["declined", "no-show"].includes(state))
    return "issued";
  if (
    actor === "owner" &&
    action === "escalate" &&
    ["sent", "accepted", "scheduled", "declined", "no-show", "attended"].includes(state)
  )
    return "escalated";
  if (actor === "owner" && action === "close" && ["outcome-returned", "escalated"].includes(state))
    return "closed";
  if (actor !== "receiver") return null;
  if (state === "sent" && action === "accept") return "accepted";
  if (state === "sent" && action === "decline") return "declined";
  if (state === "accepted" && action === "schedule") return "scheduled";
  if (state === "scheduled" && action === "attend") return "attended";
  if (state === "scheduled" && action === "no-show") return "no-show";
  if (state === "attended" && action === "return-outcome") return "outcome-returned";
  return null;
}

export function nextEscalationState(
  state: EscalationState,
  action: string,
  actor: ReferralActor
): EscalationState | null {
  if (actor !== "owner" || state === "closed") return null;
  if (["open", "contact-failed"].includes(state) && action === "contact-failed")
    return "contact-failed";
  if (["open", "contact-failed"].includes(state) && action === "contact-confirmed")
    return "contact-confirmed";
  if (state === "contact-confirmed" && action === "outcome-confirmed") return "outcome-confirmed";
  if (state === "outcome-confirmed" && action === "close") return "closed";
  return null;
}
