import { NextResponse, type NextRequest } from "next/server";
import { portalSameOrigin, providerApi } from "../../../src/lib/portal";
const sessionCookie = "__Host-nelyo_pharmacy_operations_session",
  challengeCookie = "__Host-nelyo_pharmacy_operations_challenge",
  opts = { httpOnly: true, secure: true, sameSite: "strict" as const, path: "/" };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const enabled = () =>
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  process.env.NELYO_LOCAL_PHARMACY === "1" &&
  !process.env.RENDER;
const response = (status: number, data: unknown) =>
  NextResponse.json(data, { status, headers: { "cache-control": "no-store" } });
async function relay(path: string, session: string, body?: Record<string, unknown>) {
  const r = await providerApi(path, session, body ? { method: "POST", body } : {});
  return response(r?.status ?? 503, r?.ok ? await r.json() : { data: null });
}
export async function GET(req: NextRequest) {
  if (!enabled()) return response(503, { data: null });
  const session = req.cookies.get(sessionCookie)?.value;
  if (!session) return response(401, { data: null });
  const branch = req.nextUrl.searchParams.get("branch"),
    view = req.nextUrl.searchParams.get("view") ?? "branches";
  if (view === "branches") return relay("/api/local-pharmacy/branches", session);
  if (
    !branch ||
    !uuid.test(branch) ||
    !["inventory", "orders", "inventory-advanced"].includes(view)
  )
    return response(400, { data: null });
  return relay("/api/local-pharmacy/" + view + "/" + branch, session);
}
export async function POST(req: NextRequest) {
  if (!enabled() || !portalSameOrigin(req)) return response(403, { data: null });
  const x = await req.json().catch(() => null);
  if (!x || typeof x.action !== "string") return response(400, { data: null });
  const session = req.cookies.get(sessionCookie)?.value;
  if (x.action === "start") {
    if (typeof x.email !== "string" || typeof x.password !== "string")
      return response(400, { data: null });
    const r = await providerApi("/api/auth/pharmacy-operations-mfa/start", undefined, {
      method: "POST",
      body: { email: x.email, password: x.password }
    });
    const challenge = (await r?.json().catch(() => null))?.data?.challengeToken;
    if (!r?.ok || typeof challenge !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(challenge))
      return response(401, { data: null });
    const res = response(202, { step: "authenticator" });
    res.cookies.set(challengeCookie, challenge, { ...opts, maxAge: 300 });
    return res;
  }
  if (x.action === "cancel-challenge") {
    const challenge = req.cookies.get(challengeCookie)?.value;
    if (challenge) {
      const r = await providerApi("/api/auth/pharmacy-operations-mfa/cancel", undefined, {
        method: "POST",
        body: { challengeToken: challenge }
      });
      if (!r?.ok) return response(503, { data: null });
    }
    const res = response(200, { step: "signed-out" });
    res.cookies.set(challengeCookie, "", { ...opts, maxAge: 0 });
    return res;
  }
  if (x.action === "complete") {
    const challenge = req.cookies.get(challengeCookie)?.value;
    if (!challenge || typeof x.code !== "string") return response(401, { data: null });
    const r = await providerApi("/api/auth/pharmacy-operations-mfa/complete", undefined, {
      method: "POST",
      body: { challengeToken: challenge, code: x.code }
    });
    const id = (await r?.json().catch(() => null))?.data?.sessionId;
    if (!r?.ok || typeof id !== "string" || !uuid.test(id)) return response(401, { data: null });
    const access = await providerApi("/api/local-pharmacy/branches", id);
    if (!access?.ok) {
      await providerApi("/api/auth/sessions/current", id, { method: "DELETE" });
      return response(403, { data: null });
    }
    const res = response(200, { step: "signed-in" });
    res.cookies.set(challengeCookie, "", { ...opts, maxAge: 0 });
    res.cookies.set(sessionCookie, id, { ...opts, maxAge: 43200 });
    return res;
  }
  if (!session) return response(401, { data: null });
  if (x.action === "sign-out") {
    const r = await providerApi("/api/auth/sessions/current", session, { method: "DELETE" });
    if (!r?.ok && r?.status !== 401) return response(503, { data: null });
    const res = response(200, { step: "signed-out" });
    res.cookies.set(sessionCookie, "", { ...opts, maxAge: 0 });
    return res;
  }
  if (typeof x.branch !== "string" || !uuid.test(x.branch)) return response(400, { data: null });
  if (x.action === "inventory-advanced" && x.command && typeof x.command === "object")
    return relay("/api/local-pharmacy/inventory-advanced/" + x.branch, session, x.command);
  if (x.action === "stock" && x.command && typeof x.command === "object")
    return relay("/api/local-pharmacy/inventory/" + x.branch, session, x.command);
  if (
    x.action === "order" &&
    typeof x.orderId === "string" &&
    uuid.test(x.orderId) &&
    x.command &&
    typeof x.command === "object"
  )
    return relay("/api/local-pharmacy/orders/" + x.branch + "/" + x.orderId, session, x.command);
  return response(400, { data: null });
}
