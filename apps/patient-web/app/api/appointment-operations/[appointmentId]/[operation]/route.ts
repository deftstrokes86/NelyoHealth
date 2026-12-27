import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { nestApiBaseUrl } from "../../../../../src/lib/api-base";
import { assertSameOrigin } from "../../../../../src/lib/csrf";
import { SESSION_COOKIE_NAME } from "../../../../../src/lib/session-cookie";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const headers = { "cache-control": "no-store" };
const error = (status: number) => NextResponse.json({ data: null }, { status, headers });
type Context = { params: Promise<{ appointmentId: string; operation: string }> };
function localEnabled() {
  return (
    process.env.NELYO_DEPLOYMENT_ENV === "local" &&
    !process.env.RENDER &&
    Boolean(process.env.NELYO_LOCAL_CARE_JOURNEY_TENANT)
  );
}
async function forward(ctx: Context, method: "GET" | "POST", body?: Record<string, unknown>) {
  if (!localEnabled()) return error(404);
  const sessionId = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) return error(401);
  const { appointmentId, operation } = await ctx.params;
  if (
    !uuid.test(appointmentId) ||
    (method === "GET"
      ? operation !== "replacement-slots"
      : !["reschedule", "cancel"].includes(operation))
  )
    return error(404);
  if (
    method === "POST" &&
    (!body ||
      (operation === "reschedule"
        ? Object.keys(body).length !== 1 ||
          typeof body.newSlotId !== "string" ||
          !uuid.test(body.newSlotId)
        : Object.keys(body).length !== 0))
  )
    return error(422);
  try {
    const base = new URL(nestApiBaseUrl());
    if (base.hostname !== "127.0.0.1" || base.protocol !== "http:") return error(503);
    const response = await fetch(
      new URL(`/api/local-appointment-operations/patient/${appointmentId}/${operation}`, base),
      {
        method,
        headers: { "content-type": "application/json", "x-nelyo-session": sessionId },
        ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(8000)
      }
    );
    if (!response.ok) return error(response.status);
    return NextResponse.json(await response.json(), { status: response.status, headers });
  } catch {
    return error(503);
  }
}
export async function GET(_req: NextRequest, ctx: Context) {
  return forward(ctx, "GET");
}
export async function POST(req: NextRequest, ctx: Context) {
  const csrf = assertSameOrigin(req);
  if (csrf) return csrf;
  const value: unknown = await req.json().catch(() => null);
  if (!value || typeof value !== "object" || Array.isArray(value)) return error(422);
  return forward(ctx, "POST", value as Record<string, unknown>);
}
