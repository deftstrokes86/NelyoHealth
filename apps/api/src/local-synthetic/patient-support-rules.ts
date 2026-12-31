export const supportKinds = [
  "account-help",
  "identity-review-help",
  "lost-authenticator",
  "service-complaint"
] as const;
export type SupportKind = (typeof supportKinds)[number];
export const supportStates = [
  "open",
  "triaged",
  "awaiting-patient",
  "handoff-ready",
  "closed",
  "cancelled"
] as const;
export type SupportState = (typeof supportStates)[number];
export type PatientSupportAction = "acknowledge" | "cancel";
export type OperatorSupportAction = "triage" | "route" | "close";
export type SupportAction = PatientSupportAction | OperatorSupportAction;

function strictBody(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const actual = Object.keys(body);
  return actual.length === keys.length && actual.every((key) => keys.includes(key)) ? body : null;
}
export function parseSupportRequest(value: unknown): SupportKind | null {
  const body = strictBody(value, ["kind"]);
  return body && supportKinds.includes(body.kind as SupportKind)
    ? (body.kind as SupportKind)
    : null;
}
export function parseSupportAction(
  value: unknown,
  actor: "patient" | "operator"
): { action: SupportAction; version: number } | null {
  const body = strictBody(value, ["action", "version"]);
  if (
    !body ||
    !Number.isSafeInteger(body.version) ||
    Number(body.version) < 1 ||
    Number(body.version) >= 2147483647
  )
    return null;
  const allowed: readonly string[] =
    actor === "patient" ? ["acknowledge", "cancel"] : ["triage", "route", "close"];
  if (typeof body.action !== "string" || !allowed.includes(body.action)) return null;
  return { action: body.action as SupportAction, version: body.version as number };
}

/** The acknowledgement authorizes a support handoff only, never clinical consent or a reset. */
export function nextSupportState(
  state: SupportState,
  action: SupportAction,
  actor: "patient" | "operator"
): SupportState | null {
  if (actor === "operator") {
    if (action === "triage" && state === "open") return "triaged";
    if (action === "route" && state === "triaged") return "awaiting-patient";
    if (action === "close" && state === "handoff-ready") return "closed";
    return null;
  }
  if (action === "acknowledge" && state === "awaiting-patient") return "handoff-ready";
  if (action === "cancel" && state !== "closed" && state !== "cancelled") return "cancelled";
  return null;
}
