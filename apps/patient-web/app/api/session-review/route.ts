import { NextResponse, type NextRequest } from "next/server";
import { assertSameOrigin } from "../../../src/lib/csrf";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
const headers = { "Cache-Control": "no-store" };
const enabled = () =>
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  !process.env.RENDER &&
  process.env.NELYO_LOCAL_SESSION_REVIEW === "1";
const fail = (status: number) =>
  NextResponse.json({ error: "security-review-unavailable" }, { status, headers });
export async function GET(request: NextRequest) {
  if (!enabled()) return fail(404);
  const id = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!id) return fail(401);
  try {
    const r = await fetch(nestApiBaseUrl() + "/api/session/review", {
      headers: { "x-nelyo-session": id },
      cache: "no-store"
    });
    if (!r.ok) return fail(r.status);
    const { data } = await r.json();
    if (!data || !Array.isArray(data.sessions) || !Array.isArray(data.devices)) return fail(502);
    return NextResponse.json(
      {
        canRemove: data.canRemove === true,
        sessions: data.sessions.map((s: Record<string, unknown>) => ({
          ref: s.ref,
          current: s.current,
          authLevel: s.authLevel,
          expiresAt: s.expiresAt,
          deviceLabel: s.deviceLabel,
          deviceTrusted: s.deviceTrusted
        })),
        devices: data.devices.map((d: Record<string, unknown>) => ({
          ref: d.ref,
          label: d.label,
          trusted: d.trusted,
          current: d.current,
          lastSeenAt: d.lastSeenAt
        }))
      },
      { headers }
    );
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
    Object.keys(body).length !== 3 ||
    !["session", "device"].includes(body.kind) ||
    typeof body.ref !== "string" ||
    !/^[0-9a-f]{64}$/.test(body.ref) ||
    typeof body.idempotencyKey !== "string" ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.idempotencyKey)
  )
    return fail(400);
  try {
    const r = await fetch(nestApiBaseUrl() + "/api/session/review/remove", {
      method: "POST",
      headers: { "x-nelyo-session": id, "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store"
    });
    if (!r.ok) return fail(r.status);
    const { data } = await r.json();
    if (data?.status !== "removed") return fail(502);
    return NextResponse.json({ status: "removed" }, { headers });
  } catch {
    return fail(502);
  }
}
