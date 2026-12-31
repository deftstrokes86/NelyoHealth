import type { NextRequest } from "next/server";
import {
  clearClinicianMfaChallenge,
  clinicianMfaChallengeCookie,
  clinicianMfaEnabled,
  completeClinicianPortalSignIn,
  isClinicianMfaChallenge,
  isUuid,
  portalResponse,
  portalSameOrigin,
  providerApi
} from "../../../../../src/lib/portal";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ action: string }> }
) {
  if (!portalSameOrigin(request)) return portalResponse(403, { error: "request-not-allowed" });
  const { action } = await params;
  const challengeToken = request.cookies.get(clinicianMfaChallengeCookie)?.value;
  if (action === "cancel") {
    // Revoke only this pending challenge. An unavailable backend must not
    // prevent the browser from removing it; the remaining server TTL still applies.
    if (clinicianMfaEnabled() && isClinicianMfaChallenge(challengeToken)) {
      await providerApi("/api/auth/clinician-mfa/cancel", undefined, {
        method: "POST",
        body: { challengeToken }
      });
    }
    return clearClinicianMfaChallenge(portalResponse(200, { ok: true }));
  }
  if (action !== "complete" || !clinicianMfaEnabled()) {
    return portalResponse(404, { error: "sign-in-step-unavailable" });
  }

  if (!isClinicianMfaChallenge(challengeToken)) {
    return clearClinicianMfaChallenge(portalResponse(410, { error: "challenge-ended" }));
  }
  const input = await request.json().catch(() => null);
  const code = typeof input?.code === "string" ? input.code : "";
  const recovery =
    process.env.NELYO_DEPLOYMENT_ENV === "local" &&
    !process.env.RENDER &&
    process.env.NELYO_LOCAL_STAFF_RECOVERY === "1" &&
    /^[0-9a-f]{32}$/.test(code);
  if (!recovery && !/^[0-9]{6}$/.test(code)) return portalResponse(400, { error: "invalid-code" });

  const auth = await providerApi("/api/auth/clinician-mfa/complete", undefined, {
    method: "POST",
    body: { challengeToken, code }
  });
  if (!auth || auth.status >= 500) return portalResponse(503, { error: "sign-in-unavailable" });
  if (auth.status === 429) return portalResponse(429, { error: "try-later" });
  if (auth.status === 404 || auth.status === 410) {
    return clearClinicianMfaChallenge(portalResponse(410, { error: "challenge-ended" }));
  }
  if (auth.status !== 201) return portalResponse(401, { error: "code-not-accepted" });

  const sessionId: unknown = (await auth.json().catch(() => null))?.data?.sessionId;
  // An authenticated completion consumes the challenge e.g. even if role
  // verification fails or the upstream returns a malformed session envelope.
  if (typeof sessionId !== "string" || !isUuid(sessionId)) {
    return clearClinicianMfaChallenge(portalResponse(410, { error: "challenge-ended" }));
  }
  return clearClinicianMfaChallenge(await completeClinicianPortalSignIn(sessionId, true));
}
