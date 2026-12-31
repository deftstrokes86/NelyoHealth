import { NextRequest, NextResponse } from "next/server";
import { nestApiBaseUrl } from "../../../../src/lib/api-base";
import { assertSameOrigin } from "../../../../src/lib/csrf";
import { SESSION_COOKIE_NAME } from "../../../../src/lib/session-cookie";
const reply = (status: number, body: unknown) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
async function forward(req: NextRequest, method: "GET" | "POST") {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.RENDER ||
    process.env.NELYO_LOCAL_STAFF_RECOVERY !== "1"
  )
    return reply(404, { data: null });
  const session = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!session) return reply(401, { data: null });
  if (method === "POST") {
    const invalid = assertSameOrigin(req);
    if (invalid) return invalid;
  }
  try {
    const data = method === "POST" ? await req.json().catch(() => null) : undefined;
    if (method === "POST" && !data) return reply(400, { data: null });
    const response = await fetch(
      nestApiBaseUrl() + "/api/session/local-account-settings/staff-recovery",
      {
        method,
        headers: { "x-nelyo-session": session, "content-type": "application/json" },
        body: data === undefined ? undefined : JSON.stringify(data),
        cache: "no-store",
        signal: AbortSignal.timeout(8000)
      }
    );
    return reply(response.status, response.ok ? await response.json() : { data: null });
  } catch {
    return reply(503, { data: null });
  }
}
export const GET = (req: NextRequest) => forward(req, "GET");
export const POST = (req: NextRequest) => forward(req, "POST");
