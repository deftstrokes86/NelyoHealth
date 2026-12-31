import type { NextRequest } from "next/server";
import {
  portalResponse,
  portalSameOrigin,
  providerApi,
  clinicianMfaChallengeCookie,
  providerSessionCookie
} from "../../../src/lib/portal";
const sessions: Record<string, string> = {
  clinician: providerSessionCookie,
  pharmacist: "__Host-nelyo_pharmacist_session",
  pharmacyOperations: "__Host-nelyo_pharmacy_operations_session",
  pharmacyManagement: "__Host-nelyo_pharmacy_admin_session",
  labStaff: "__Host-nelyo_diagnostic_staff_session",
  labManagement: "__Host-nelyo_diagnostic_management_session"
};
const challenges: Record<string, string> = {
  clinician: clinicianMfaChallengeCookie,
  pharmacist: "__Host-nelyo_pharmacist_challenge",
  pharmacyOperations: "__Host-nelyo_pharmacy_operations_challenge",
  pharmacyManagement: "__Host-nelyo_pharmacy_admin_challenge",
  labStaff: "__Host-nelyo_diagnostic_staff_challenge",
  labManagement: "__Host-nelyo_diagnostic_management_challenge"
};
async function relay(req: NextRequest, method: "GET" | "POST") {
  const view = req.nextUrl.searchParams.get("view") ?? "preferences";
  const recovery = view === "recovery" || view === "recovery-mode";
  const role = req.nextUrl.searchParams.get("workspace") ?? "";
  if (!Object.hasOwn(sessions, role)) return portalResponse(400, { data: null });
  if (
    recovery &&
    (process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
      process.env.RENDER ||
      process.env.NELYO_LOCAL_STAFF_RECOVERY !== "1")
  )
    return portalResponse(404, { data: null });
  if (view === "recovery-mode")
    return method === "GET" &&
      /^[A-Za-z0-9_-]{43}$/.test(req.cookies.get(challenges[role]!)?.value ?? "")
      ? portalResponse(200, { enabled: true })
      : portalResponse(404, { data: null });
  if (!["preferences", "security", "contact", "recovery"].includes(view))
    return portalResponse(400, { data: null });
  const security = view === "security";
  const path = security
    ? "/api/session/review" + (method === "POST" ? "/remove" : "")
    : "/api/session/local-account-settings" +
      (view === "contact" ? "/contact" : recovery ? "/staff-recovery" : "");
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.RENDER ||
    process.env[
      security
        ? "NELYO_LOCAL_SESSION_REVIEW"
        : recovery
          ? "NELYO_LOCAL_STAFF_RECOVERY"
          : "NELYO_LOCAL_ACCOUNT_SETTINGS"
    ] !== "1"
  )
    return portalResponse(404, { data: null });
  const token = req.cookies.get(sessions[role]!)?.value;
  if (!token) return portalResponse(401, { data: null });
  if (method === "POST" && !portalSameOrigin(req)) return portalResponse(403, { data: null });
  try {
    const body = method === "POST" ? await req.json().catch(() => null) : undefined;
    if (method === "POST" && !body) return portalResponse(400, { data: null });
    const result = await providerApi(path, token, {
      method,
      body
    });
    if (!result) return portalResponse(503, { data: null });
    return portalResponse(result.status, result.ok ? await result.json() : { data: null });
  } catch {
    return portalResponse(503, { data: null });
  }
}
export const GET = (req: NextRequest) => relay(req, "GET");
export const POST = (req: NextRequest) => relay(req, "POST");
