import { NextResponse, type NextRequest } from "next/server";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { assertSameOrigin } from "../../../src/lib/csrf";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
const noStore = { "cache-control": "no-store" };
const fail = (status: number) => NextResponse.json({ data: null }, { status, headers: noStore });
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
async function relay(req: NextRequest, method: "GET" | "POST") {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.NELYO_LOCAL_CLINICAL_RECORDS !== "1" ||
    process.env.RENDER
  )
    return fail(404);
  const session = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!session) return fail(401);
  let path = "/api/local-clinical-records/patient",
    body: string | undefined;
  if (method === "POST") {
    const csrf = assertSameOrigin(req);
    if (csrf) return csrf;
    const b = await req.json().catch(() => null);
    if (
      !b ||
      typeof b.visitId !== "string" ||
      !uuid.test(b.visitId) ||
      !b.command ||
      typeof b.command !== "object" ||
      Array.isArray(b.command)
    )
      return fail(400);
    path += "/" + b.visitId;
    body = JSON.stringify(b.command);
  }
  try {
    const r = await fetch(nestApiBaseUrl() + path, {
      method,
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { "content-type": "application/json", "x-nelyo-session": session }
    });
    return NextResponse.json(r.ok ? await r.json() : { data: null }, {
      status: r.status,
      headers: noStore
    });
  } catch {
    return fail(503);
  }
}
export const GET = (req: NextRequest) => relay(req, "GET");
export const POST = (req: NextRequest) => relay(req, "POST");
