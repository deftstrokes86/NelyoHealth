import { NextResponse, type NextRequest } from "next/server";
import { nestApiBaseUrl } from "../../../../src/lib/api-base";
import { assertSameOrigin } from "../../../../src/lib/csrf";

interface NestRegistrationResponse {
  data: { accepted: true } | null;
  errors: Array<{ code: string; message: string }>;
}

/** BFF sign-up route (patient-web). No cookie is set here — registration does not sign the caller in. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;

  const body = await request.json().catch(() => null);
  if (!body || typeof body.fullName !== "string" || typeof body.email !== "string") {
    return NextResponse.json({ error: "invalid-request" }, { status: 400 });
  }

  const upstream = await fetch(`${nestApiBaseUrl()}/api/auth/registrations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      fullName: body.fullName,
      email: body.email,
      ...(typeof body.password === "string" ? { password: body.password } : {})
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(8000)
  }).catch(() => null);
  if (!upstream || upstream.status === 503) {
    return NextResponse.json({ error: "account-email-unavailable" }, { status: 503 });
  }
  const payload = (await upstream.json().catch(() => null)) as NestRegistrationResponse | null;
  if (!payload) {
    return NextResponse.json({ error: "generic" }, { status: 502 });
  }

  if (!upstream.ok || !payload.data) {
    const reasonCode = payload.errors[0]?.message ?? "generic";
    return NextResponse.json({ error: reasonCode }, { status: upstream.status });
  }

  return NextResponse.json({ accepted: true });
}
