import { NextResponse, type NextRequest } from "next/server";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { assertSameOrigin } from "../../../src/lib/csrf";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";

const headers = { "cache-control": "no-store" };
const reply = (status: number, data: unknown = null) =>
  NextResponse.json(data ?? { data: null }, { status, headers });

async function forward(req: NextRequest, method: "GET" | "POST") {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.NELYO_LOCAL_FAMILY_FUNDING !== "1"
  )
    return reply(404);
  const session = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!session) return reply(401);
  let path = "/api/local-family-funding",
    body: string | undefined;
  if (method === "POST") {
    const csrf = assertSameOrigin(req);
    if (csrf) return csrf;
    if (req.nextUrl.search) return reply(400);
    const command = await req.json().catch(() => null);
    if (!command || typeof command !== "object" || Array.isArray(command)) return reply(400);
    path += "/commands";
    body = JSON.stringify(command);
  } else if (req.nextUrl.search) {
    if (req.nextUrl.search !== "?view=care-circle") return reply(400);
    // Existing care-circle PDP is still the authority. No patient selector is accepted.
    path = "/api/me/care-circle";
  }
  try {
    const r = await fetch(nestApiBaseUrl() + path, {
      method,
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { "content-type": "application/json", "x-nelyo-session": session }
    });
    return reply(r.status, r.ok ? await r.json() : null);
  } catch {
    return reply(503);
  }
}
export const GET = (req: NextRequest) => forward(req, "GET");
export const POST = (req: NextRequest) => forward(req, "POST");
