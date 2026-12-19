import type { NextRequest } from "next/server";
import {
  clearClinicianMfaChallenge,
  clinicianMfaChallengeCookie,
  clinicianMfaChallengeCookieOptions,
  clinicianMfaEnabled,
  completeClinicianPortalSignIn,
  isClinicianMfaChallenge,
  localClinicianSignInEnabled,
  portalResponse,
  portalSameOrigin,
  providerApi
} from "../../../../src/lib/portal";

export async function POST(request: NextRequest) {
  if (!portalSameOrigin(request)) return portalResponse(403, { error: "request-not-allowed" });
  const mfa = clinicianMfaEnabled();
  if (!mfa && !localClinicianSignInEnabled()) {
    return portalResponse(503, { error: "clinician-sign-in-not-configured" });
  }

  const data = await request.json().catch(() => null);
  const email = typeof data?.email === "string" ? data.email.trim() : "";
  const password = typeof data?.password === "string" ? data.password : "";
  if (!email || email.length > 254 || !password || password.length > 128) {
    const response = portalResponse(400, { error: "invalid-request" });
    return mfa ? clearClinicianMfaChallenge(response) : response;
  }

  if (mfa) {
    // The password-step response is only a challenge, never a portal session.
    // Neither the incoming synthetic proof nor the challenge returned by Nest
    // may cross into the MFA response body.
    const auth = await providerApi("/api/auth/clinician-mfa/start", undefined, {
      method: "POST",
      body: { email, password }
    });
    if (!auth || auth.status >= 500) {
      return clearClinicianMfaChallenge(portalResponse(503, { error: "sign-in-unavailable" }));
    }
    if (auth.status === 429) {
      return clearClinicianMfaChallenge(portalResponse(429, { error: "try-later" }));
    }
    if (auth.status !== 201) {
      return clearClinicianMfaChallenge(portalResponse(401, { error: "credentials-not-accepted" }));
    }
    const challengeToken: unknown = (await auth.json().catch(() => null))?.data?.challengeToken;
    if (!isClinicianMfaChallenge(challengeToken)) {
      return clearClinicianMfaChallenge(portalResponse(503, { error: "sign-in-unavailable" }));
    }
    const response = portalResponse(202, { step: "authenticator" });
    response.cookies.set(
      clinicianMfaChallengeCookie,
      challengeToken,
      clinicianMfaChallengeCookieOptions
    );
    return response;
  }

  const clinicianDeviceProof =
    typeof data?.clinicianDeviceProof === "string" ? data.clinicianDeviceProof.trim() : "";
  if (clinicianDeviceProof.length !== 36) {
    return portalResponse(400, { error: "invalid-request" });
  }
  const auth = await providerApi("/api/auth/sessions", undefined, {
    method: "POST",
    body: { email, password, clinicianDeviceProof }
  });
  if (!auth || auth.status >= 500) return portalResponse(503, { error: "sign-in-unavailable" });
  if (auth.status === 429) return portalResponse(429, { error: "try-later" });
  const authenticated = (await auth.json().catch(() => null))?.data;
  const sessionId = authenticated?.sessionId;
  if (!auth.ok || typeof sessionId !== "string" || authenticated.requiresChallenge !== false) {
    return portalResponse(401, { error: "credentials-not-accepted" });
  }

  // The shared Nest sign-in can return a patient account redirect. That is
  // not clinician authorization: resolve the authenticated role instead.
  return completeClinicianPortalSignIn(sessionId, false);
}
