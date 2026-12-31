import { NextResponse, type NextRequest } from "next/server";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { assertSameOrigin } from "../../../src/lib/csrf";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
const noStore = { "cache-control": "no-store" };
async function forward(req: NextRequest, method: "GET" | "POST") {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.NELYO_LOCAL_DIAGNOSTICS !== "1" ||
    process.env.RENDER
  )
    return NextResponse.json({ data: null }, { status: 404, headers: noStore });
  const session = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!session) return NextResponse.json({ data: null }, { status: 401, headers: noStore });
  let path = "/api/local-diagnostics/patient",
    body: string | undefined;
  if (method === "POST") {
    const csrf = assertSameOrigin(req);
    if (csrf) return csrf;
    const x = await req.json().catch(() => null);
    if (
      !x ||
      !["request", "discover", "command"].includes(x.action) ||
      !x.command ||
      typeof x.command !== "object"
    )
      return NextResponse.json({ data: null }, { status: 400, headers: noStore });
    path += "/" + x.action;
    body = JSON.stringify(x.command);
  }
  try {
    const result = await fetch(nestApiBaseUrl() + path, {
      method,
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { "content-type": "application/json", "x-nelyo-session": session }
    });
    return NextResponse.json(result.ok ? await result.json() : { data: null }, {
      status: result.status,
      headers: noStore
    });
  } catch {
    return NextResponse.json({ data: null }, { status: 503, headers: noStore });
  }
}
export const GET = (req: NextRequest) => forward(req, "GET");
export const POST = (req: NextRequest) => forward(req, "POST");
