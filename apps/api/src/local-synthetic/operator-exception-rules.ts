export type ExceptionState = "open" | "acknowledged" | "escalated" | "resolved";
export type OwnerState = "unassigned" | "mine" | "assigned" | "unavailable";
export type ExceptionAction = "acknowledge" | "escalate" | "accept-handoff" | "reclaim" | "resolve";
export const exceptionReasons: Record<ExceptionAction, string> = {
  acknowledge: "investigation-started",
  escalate: "requires-owner-follow-up",
  "accept-handoff": "owner-handoff-accepted",
  reclaim: "previous-owner-unavailable",
  resolve: "fixture-verified"
};
type Step = { state: ExceptionState; owner: "claim" | "retain" };
export function nextExceptionStep(
  state: ExceptionState,
  owner: OwnerState,
  action: ExceptionAction
): Step | null {
  if (state === "open" && owner === "unassigned" && action === "acknowledge")
    return { state: "acknowledged", owner: "claim" };
  if (state === "acknowledged" && owner === "mine") {
    if (action === "resolve") return { state: "resolved", owner: "retain" };
    if (action === "escalate") return { state: "escalated", owner: "retain" };
  }
  if (state === "escalated" && owner !== "mine" && action === "accept-handoff")
    return { state: "acknowledged", owner: "claim" };
  if (
    state === "acknowledged" &&
    ["unassigned", "unavailable"].includes(owner) &&
    action === "reclaim"
  )
    return { state: "acknowledged", owner: "claim" };
  return null;
}
