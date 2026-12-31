import { NextResponse, type NextRequest } from "next/server";
import { assertSameOrigin } from "../../../src/lib/csrf";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { SESSION_COOKIE_NAME, SESSION_COOKIE_OPTIONS } from "../../../src/lib/session-cookie";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const headers = { "Cache-Control": "no-store" };
function enabled() {
  return (
    process.env.NELYO_DEPLOYMENT_ENV === "local" &&
    !process.env.RENDER &&
    process.env.NELYO_LOCAL_WORKSPACE_SWITCH === "1"
  );
}
function fail(status: number) {
  return NextResponse.json({ error: "workspace-unavailable" }, { status, headers });
}
export async function GET(request: NextRequest) {
  if (!enabled()) return fail(404);
  const id = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!id) return fail(401);
  try {
    const res = await fetch(nestApiBaseUrl() + "/api/session/workspace-options", {
      headers: { "x-nelyo-session": id },
      cache: "no-store"
    });
    if (!res.ok) return fail(res.status);
    const payload = await res.json();
    if (!Array.isArray(payload.data?.options)) return fail(502);
    const options = payload.data.options.map((o: Record<string, unknown>) => ({
      tenantRef: o.tenantRef,
      label: o.label,
      roles: o.roles,
      current: o.current,
      available: o.available,
      reason: o.reason
    }));
    return NextResponse.json({ options }, { headers });
  } catch {
    return fail(502);
  }
}
export async function POST(request: NextRequest) {
  if (!enabled()) return fail(404);
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const id = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!id) return fail(401);
  const body = await request.json().catch(() => null);
  if (
    !body ||
    Object.keys(body).length !== 2 ||
    (body.targetTenantId !== null &&
      (typeof body.targetTenantId !== "string" || !uuid.test(body.targetTenantId))) ||
    typeof body.idempotencyKey !== "string" ||
    !uuid.test(body.idempotencyKey)
  )
    return fail(400);
  try {
    const res = await fetch(nestApiBaseUrl() + "/api/session/workspace-switch", {
      method: "POST",
      headers: { "x-nelyo-session": id, "content-type": "application/json" },
      cache: "no-store",
      body: JSON.stringify(body)
    });
    if (!res.ok) return fail(res.status);
    const { data } = await res.json();
    if (data?.status === "unchanged")
      return NextResponse.json({ status: "unchanged" }, { headers });
    const maxAge = Math.min(
      SESSION_COOKIE_OPTIONS.maxAge,
      Math.floor((Date.parse(data?.expiresAt) - Date.now()) / 1000)
    );
    if (
      data?.status !== "switched" ||
      typeof data.sessionId !== "string" ||
      !uuid.test(data.sessionId) ||
      !Number.isFinite(maxAge) ||
      maxAge <= 0
    )
      return fail(502);
    const out = NextResponse.json({ status: "switched" }, { headers });
    out.cookies.set(SESSION_COOKIE_NAME, data.sessionId, { ...SESSION_COOKIE_OPTIONS, maxAge });
    return out;
  } catch {
    return fail(502);
  }
}
