import { NextResponse, type NextRequest } from "next/server";
const response = (status: number, body: unknown) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
async function relay(req: NextRequest, method: "GET" | "POST") {
  const view = req.nextUrl.searchParams.get("view") ?? "preferences";
  const recovery = view === "recovery" || view === "recovery-mode";
  if (
    recovery &&
    (process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
      process.env.RENDER ||
      process.env.NELYO_LOCAL_STAFF_RECOVERY !== "1" ||
      process.env.NELYO_LOCAL_OPERATOR_MFA !== "1")
  )
    return response(404, { data: null });
  if (view === "recovery-mode")
    return method === "GET" &&
      /^[A-Za-z0-9_-]{43}$/.test(req.cookies.get("__Host-nelyo_operator_challenge")?.value ?? "")
      ? response(200, { enabled: true })
      : response(404, { data: null });
  if (!["preferences", "security", "contact", "recovery"].includes(view))
    return response(400, { data: null });
  const security = view === "security";
  const path = security
    ? "/api/session/review" + (method === "POST" ? "/remove" : "")
    : "/api/session/local-account-settings" +
      (view === "contact" ? "/contact" : recovery ? "/staff-recovery" : "");
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.RENDER ||
    process.env[
      security
        ? "NELYO_LOCAL_SESSION_REVIEW"
        : recovery
          ? "NELYO_LOCAL_STAFF_RECOVERY"
          : "NELYO_LOCAL_ACCOUNT_SETTINGS"
    ] !== "1" ||
    process.env.NELYO_LOCAL_OPERATOR_MFA !== "1"
  )
    return response(404, { data: null });
  const token = req.cookies.get("__Host-nelyo_operator_session")?.value;
  if (!token) return response(401, { data: null });
  if (method === "POST") {
    try {
      const origin = req.headers.get("origin") ?? req.headers.get("referer");
      if (
        !origin ||
        new URL(origin).origin !== req.nextUrl.protocol + "//" + req.headers.get("host")
      )
        return response(403, { data: null });
    } catch {
      return response(403, { data: null });
    }
  }
  try {
    const base = new URL(process.env.NELYO_API_BASE_URL ?? "http://127.0.0.1:4000");
    if (base.protocol !== "http:" || base.hostname !== "127.0.0.1")
      return response(503, { data: null });
    const body = method === "POST" ? await req.json().catch(() => null) : undefined;
    if (method === "POST" && !body) return response(400, { data: null });
    const result = await fetch(new URL(path, base), {
      method,
      headers: {
        "x-nelyo-session": token,
        ...(body ? { "content-type": "application/json" } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000)
    });
    return response(result.status, result.ok ? await result.json() : { data: null });
  } catch {
    return response(503, { data: null });
  }
}
export const GET = (req: NextRequest) => relay(req, "GET");
export const POST = (req: NextRequest) => relay(req, "POST");
