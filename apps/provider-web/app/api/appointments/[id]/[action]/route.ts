import type { NextRequest } from "next/server";
import {
  clinicianMfaEnabled,
  clinicianSessionAccess,
  isAppointmentId,
  portalResponse,
  portalSameOrigin,
  providerApi,
  providerSessionCookie
} from "../../../../../src/lib/portal";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; action: string }> }
) {
  if (!portalSameOrigin(request)) return portalResponse(403, { error: "request-not-allowed" });
  const session = request.cookies.get(providerSessionCookie)?.value;
  if (!session) return portalResponse(401, { error: "sign-in-required" });
  if (clinicianMfaEnabled()) {
    const access = await clinicianSessionAccess(session, true);
    if (access === "unavailable") return portalResponse(503, { error: "update-unconfirmed" });
    if (access !== "allowed") return portalResponse(401, { error: "sign-in-required" });
  }
  const { id, action } = await params;
  if (!isAppointmentId(id) || (action !== "start" && action !== "complete")) {
    return portalResponse(404, { error: "appointment-unavailable" });
  }

  const body: Record<string, string | boolean> = {};
  if (action === "complete") {
    const input = await request.json().catch(() => null);
    if (input?.approvedForPatient !== true) {
      return portalResponse(422, { error: "patient-summary-approval-required" });
    }
    body.approvedForPatient = true;
    const fields = ["privateNote", "patientSummary", "nextSteps"] as const;
    for (const key of fields) {
      const value = typeof input?.[key] === "string" ? input[key].trim() : "";
      if (!value || value.length > 4000) {
        return portalResponse(422, { error: "visit-details-required" });
      }
      body[key] = value;
    }
  }
  const upstream = await providerApi(
    `/api/care-journey/clinician/appointments/${id}/${action}`,
    session,
    {
      method: "POST",
      body
    }
  );
  if (!upstream || upstream.status >= 500) {
    return portalResponse(503, { error: "update-unconfirmed" });
  }
  if (upstream.ok) return portalResponse(200, { ok: true });
  if (upstream.status === 401) return portalResponse(401, { error: "sign-in-required" });
  if (upstream.status === 404 || upstream.status === 403) {
    return portalResponse(404, { error: "appointment-unavailable" });
  }
  if (upstream.status === 422 || upstream.status === 400) {
    return portalResponse(422, { error: "visit-details-not-accepted" });
  }
  if (upstream.status === 429) return portalResponse(429, { error: "try-later" });
  return portalResponse(409, { error: "visit-state-changed" });
}
