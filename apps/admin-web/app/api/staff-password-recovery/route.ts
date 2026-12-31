import { NextRequest, NextResponse } from "next/server";
const reply = (status: number, body: unknown) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
async function relay(req: NextRequest, method: "GET" | "POST") {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.RENDER ||
    process.env.NELYO_LOCAL_STAFF_PASSWORD_RECOVERY !== "1" ||
    req.nextUrl.searchParams.get("workspace") !== "operator"
  )
    return reply(404, { data: null });
  const action = req.nextUrl.searchParams.get("action") ?? "";
  if (method === "GET" && action) return reply(400, { data: null });
  if (method === "POST") {
    try {
      const origin = req.headers.get("origin") ?? req.headers.get("referer");
      if (
        !origin ||
        new URL(origin).origin !== req.nextUrl.protocol + "//" + req.headers.get("host") ||
        !["request", "complete"].includes(action)
      )
        return reply(403, { data: null });
    } catch {
      return reply(403, { data: null });
    }
  }
  try {
    const base = new URL(process.env.NELYO_API_BASE_URL ?? "http://127.0.0.1:4000");
    if (base.protocol !== "http:" || base.hostname !== "127.0.0.1")
      return reply(503, { data: null });
    const body = method === "POST" ? await req.json().catch(() => null) : undefined;
    if (method === "POST" && !body) return reply(400, { data: null });
    const response = await fetch(
      new URL("/api/auth/staff-password-recovery/operator" + (action ? "/" + action : ""), base),
      {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(8000)
      }
    );
    return reply(response.status, response.ok ? await response.json() : { data: null });
  } catch {
    return reply(503, { data: null });
  }
}
export const GET = (req: NextRequest) => relay(req, "GET");
export const POST = (req: NextRequest) => relay(req, "POST");
