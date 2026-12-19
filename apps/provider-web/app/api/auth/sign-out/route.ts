import { NextResponse, type NextRequest } from "next/server";
import {
  clearClinicianMfaChallenge,
  clinicianMfaEnabled,
  portalResponse,
  portalSameOrigin,
  providerApi,
  providerCookieOptions,
  providerSessionCookie
} from "../../../../src/lib/portal";

export async function POST(request: NextRequest) {
  if (!portalSameOrigin(request)) return portalResponse(403, { error: "request-not-allowed" });
  const session = request.cookies.get(providerSessionCookie)?.value;
  const revoked = session
    ? await providerApi("/api/auth/sessions/current", session, { method: "DELETE" })
    : null;
  const response =
    !session || revoked?.status === 204 || revoked?.status === 401
      ? new NextResponse(null, { status: 303, headers: { location: "/sign-in" } })
      : new NextResponse(
          "You are signed out on this browser. We couldn’t confirm the server session ended.",
          { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } }
        );
  response.cookies.set(providerSessionCookie, "", {
    ...providerCookieOptions,
    secure: clinicianMfaEnabled() || providerCookieOptions.secure,
    maxAge: 0
  });
  response.headers.set("cache-control", "no-store");
  return clearClinicianMfaChallenge(response);
}
