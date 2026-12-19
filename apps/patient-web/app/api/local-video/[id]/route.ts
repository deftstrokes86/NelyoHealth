import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { nestApiBaseUrl } from "../../../../src/lib/api-base";
import { assertSameOrigin } from "../../../../src/lib/csrf";
import { SESSION_COOKIE_NAME } from "../../../../src/lib/session-cookie";

const headers = { "cache-control": "no-store" };
async function forward(request: NextRequest, id: string, method: "GET" | "POST") {
  const fail = (status: number) => NextResponse.json({ data: null }, { status, headers });
  if (!z.uuid().safeParse(id).success) return fail(404);
  const session = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!session) return fail(401);
  let body: string | undefined;
  if (method === "POST") {
    const csrf = assertSameOrigin(request);
    if (csrf) return csrf;
    const x = await request.json().catch(() => null);
    if (!x || !z.uuid().safeParse(x.roomId).success ||
        (x.action !== "end" && (x.action !== "answer" || typeof x.sdp !== "string" || x.sdp.length > 24000)))
      return fail(422);
    body = JSON.stringify({ action: x.action, roomId: x.roomId, ...(x.action === "answer" ? { sdp: x.sdp } : {}) });
  }
  try {
    const res = await fetch(`${nestApiBaseUrl()}/api/local-video/${id}`, {
      method, body, headers: { "x-nelyo-session": session, "content-type": "application/json" },
      cache: "no-store", signal: AbortSignal.timeout(5000)
    });
    return res.ok ? NextResponse.json(await res.json(), { headers }) : fail(res.status);
  } catch { return fail(503); }
}
export const GET = async (request: NextRequest, route: { params: Promise<{ id: string }> }) =>
  forward(request, (await route.params).id, "GET");
export const POST = async (request: NextRequest, route: { params: Promise<{ id: string }> }) =>
  forward(request, (await route.params).id, "POST");
