import { NextRequest, NextResponse } from "next/server";
import { nestApiBaseUrl } from "../../../../src/lib/api-base";
import { assertSameOrigin } from "../../../../src/lib/csrf";
import { SESSION_COOKIE_NAME } from "../../../../src/lib/session-cookie";
import { localAccountSettingsEnabled } from "../../../../src/lib/account-settings";
const headers = { "Cache-Control": "no-store" };
const fail = (status: number) => NextResponse.json({ data: null }, { status, headers });
export async function POST(request: NextRequest) {
  if (!localAccountSettingsEnabled()) return fail(404);
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const session = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!session) return fail(401);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 0)
    return fail(400);
  try {
    const r = await fetch(nestApiBaseUrl() + "/api/session/local-account-settings/password-reset", {
      method: "POST",
      headers: { "x-nelyo-session": session, "content-type": "application/json" },
      body: "{}",
      cache: "no-store",
      signal: AbortSignal.timeout(8000)
    });
    if (!r.ok) return fail(r.status);
    const { data } = await r.json();
    return data?.status === "accepted"
      ? NextResponse.json({ status: "accepted" }, { headers })
      : fail(502);
  } catch {
    return fail(503);
  }
}
