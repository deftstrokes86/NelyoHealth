export type DiagnosticState =
  | "requested"
  | "selected"
  | "booked"
  | "collected"
  | "recollection-required"
  | "review"
  | "verified"
  | "released"
  | "cancelled";
export type DiagnosticAction =
  | "select"
  | "fixture-pay"
  | "collect"
  | "reject"
  | "result"
  | "review"
  | "release"
  | "correct"
  | "cancel";
export function validFixtureTest(
  code: unknown,
  selfRequested: boolean,
  selfRequestAllowed: boolean
): code is string {
  return (
    typeof code === "string" &&
    /^SYN-LAB-[A-Z0-9-]{2,40}$/.test(code) &&
    (!selfRequested || selfRequestAllowed)
  );
}
// Fixed test-only marker; not a clinical threshold or diagnosis.
export const CRITICAL_FIXTURE_RESULT = "SYN-CRITICAL-REVIEW";
export function validFixtureResult(value: unknown): value is string {
  return typeof value === "string" && /^SYN-[A-Z0-9-]{1,60}$/.test(value);
}
export function diagnosticTransition(
  state: DiagnosticState,
  action: DiagnosticAction,
  specimenMatches = false
): DiagnosticState | null {
  if (
    ["collect", "reject", "result", "review", "release", "correct"].includes(action) &&
    !specimenMatches
  )
    return null;
  if (action === "cancel" && ["requested", "selected"].includes(state)) return "cancelled";
  if (state === "requested" && action === "select") return "selected";
  if (state === "selected" && action === "fixture-pay") return "booked";
  if (
    (state === "booked" || state === "recollection-required") &&
    action === "collect" &&
    specimenMatches
  )
    return "collected";
  if (state === "collected" && action === "reject") return "recollection-required";
  if (state === "collected" && action === "result") return "review";
  if (state === "review" && action === "review") return "verified";
  if (state === "verified" && action === "release") return "released";
  if (state === "released" && action === "correct") return "collected";
  return null;
}
