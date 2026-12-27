import { type NextRequest, NextResponse } from "next/server";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { assertSameOrigin } from "../../../src/lib/csrf";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
import { z } from "zod";

const input = z.object({ enabled: z.boolean() }).strict();
const output = z.object({ data: input });
const headers = { "cache-control": "no-store" };

async function forward(request: NextRequest, method: "GET" | "POST") {
  const session = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!session) return NextResponse.json({ data: null }, { status: 401, headers });
  let body: string | undefined;
  if (method === "POST") {
    const csrf = assertSameOrigin(request);
    if (csrf) return csrf;
    const parsed = input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ data: null }, { status: 422, headers });
    body = JSON.stringify(parsed.data);
  }
  try {
    const res = await fetch(`${nestApiBaseUrl()}/api/local-notifications/preferences`, {
      method,
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { "content-type": "application/json", "x-nelyo-session": session }
    });
    if (!res.ok) return NextResponse.json({ data: null }, { status: res.status, headers });
    const parsed = output.safeParse(await res.json());
    if (parsed.success) return NextResponse.json(parsed.data, { headers });
  } catch {
    /* Result unconfirmed. */
  }
  return NextResponse.json({ data: null }, { status: 503, headers });
}

export const GET = (request: NextRequest) => forward(request, "GET");
export const POST = (request: NextRequest) => forward(request, "POST");
