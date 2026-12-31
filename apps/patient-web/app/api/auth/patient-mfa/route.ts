import { NextResponse, type NextRequest } from "next/server";
import { assertSameOrigin } from "../../../../src/lib/csrf";
import { nestApiBaseUrl } from "../../../../src/lib/api-base";
import { SESSION_COOKIE_NAME, SESSION_COOKIE_OPTIONS } from "../../../../src/lib/session-cookie";

export async function GET(request: NextRequest) {
  const id = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!id) return NextResponse.json({ error: "not-signed-in" }, { status: 401 });
  const response = await fetch(nestApiBaseUrl() + "/api/auth/patient-mfa", {
    headers: { "x-nelyo-session": id },
    cache: "no-store"
  });
  return NextResponse.json(await response.json(), {
    status: response.status,
    headers: { "Cache-Control": "no-store" }
  });
}
export async function POST(request: NextRequest) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const id = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!id) return NextResponse.json({ error: "not-signed-in" }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (
    !body ||
    (body.action === "cancel" ? Object.keys(body).length !== 1 : typeof body.password !== "string")
  )
    return NextResponse.json({ error: "invalid-request" }, { status: 400 });
  const response = await fetch(nestApiBaseUrl() + "/api/auth/patient-mfa/manage", {
    method: "POST",
    headers: { "x-nelyo-session": id, "content-type": "application/json" },
    cache: "no-store",
    body: JSON.stringify(body)
  });
  const payload = await response.json();
  const result = NextResponse.json(payload, {
    status: response.status,
    headers: { "Cache-Control": "no-store" }
  });
  if (response.ok && payload.data?.signInRequired)
    result.cookies.set(SESSION_COOKIE_NAME, "", { ...SESSION_COOKIE_OPTIONS, maxAge: 0 });
  return result;
}
