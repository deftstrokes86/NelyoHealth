import type { NextRequest } from "next/server";
import {
  portalResponse,
  portalSameOrigin,
  providerApi,
  providerSessionCookie
} from "../../../src/lib/portal";
const enabled = () =>
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  process.env.NELYO_LOCAL_DIAGNOSTICS === "1" &&
  !process.env.RENDER;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const cookieOptions = { httpOnly: true, secure: true, sameSite: "strict" as const, path: "/" };
const cookie = (role: string, kind: string) => "__Host-nelyo_diagnostic_" + role + "_" + kind;
async function relay(req: NextRequest, method: "GET" | "POST") {
  if (!enabled()) return portalResponse(404, { data: null });
  if (method === "POST" && !portalSameOrigin(req)) return portalResponse(403, { data: null });
  const raw = method === "POST" ? await req.json().catch(() => null) : null;
  const view = method === "GET" ? req.nextUrl.searchParams.get("view") : raw?.view;
  if (!["staff", "clinician", "management"].includes(view))
    return portalResponse(400, { data: null });
  const sessionCookie = cookie(view, "session"),
    challengeCookie = cookie(view, "challenge");
  const session =
    (view === "clinician" ? undefined : req.cookies.get(sessionCookie)?.value) ??
    req.cookies.get(providerSessionCookie)?.value;
  if (method === "POST" && view !== "clinician" && raw.action === "start") {
    if (typeof raw.email !== "string" || typeof raw.password !== "string")
      return portalResponse(400, { data: null });
    const response = await providerApi("/api/auth/laboratory-mfa/" + view + "/start", undefined, {
      method: "POST",
      body: { email: raw.email, password: raw.password }
    });
    const token = (await response?.json().catch(() => null))?.data?.challengeToken;
    if (!response?.ok || typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token))
      return portalResponse(401, { data: null });
    const r = portalResponse(202, { step: "authenticator" });
    r.cookies.set(challengeCookie, token, { ...cookieOptions, maxAge: 300 });
    return r;
  }
  if (method === "POST" && view !== "clinician" && raw.action === "cancel-challenge") {
    const challenge = req.cookies.get(challengeCookie)?.value;
    if (challenge) {
      const res = await providerApi("/api/auth/laboratory-mfa/" + view + "/cancel", undefined, {
        method: "POST",
        body: { challengeToken: challenge }
      });
      if (!res?.ok) return portalResponse(503, { data: null });
    }
    const result = portalResponse(200, { step: "signed-out" });
    result.cookies.set(challengeCookie, "", { ...cookieOptions, maxAge: 0 });
    return result;
  }
  if (method === "POST" && view !== "clinician" && raw.action === "complete") {
    const challenge = req.cookies.get(challengeCookie)?.value;
    if (!challenge || typeof raw.code !== "string") return portalResponse(401, { data: null });
    const response = await providerApi(
      "/api/auth/laboratory-mfa/" + view + "/complete",
      undefined,
      { method: "POST", body: { challengeToken: challenge, code: raw.code } }
    );
    const id = (await response?.json().catch(() => null))?.data?.sessionId;
    if (!response?.ok || typeof id !== "string" || !uuid.test(id))
      return portalResponse(401, { data: null });
    const access = await providerApi("/api/local-diagnostics/" + view, id);
    if (!access?.ok) {
      await providerApi("/api/auth/sessions/current", id, { method: "DELETE" });
      return portalResponse(403, { data: null });
    }
    const r = portalResponse(200, { step: "signed-in" });
    r.cookies.set(challengeCookie, "", { ...cookieOptions, maxAge: 0 });
    r.cookies.set(sessionCookie, id, { ...cookieOptions, maxAge: 43200 });
    return r;
  }
  if (!session) return portalResponse(401, { data: null });
  if (method === "POST" && view !== "clinician" && raw.action === "sign-out") {
    const id = req.cookies.get(sessionCookie)?.value;
    if (!id) return portalResponse(401, { data: null });
    const response = await providerApi("/api/auth/sessions/current", id, { method: "DELETE" });
    if (!response?.ok && response?.status !== 401) return portalResponse(503, { data: null });
    const r = portalResponse(200, { step: "signed-out" });
    r.cookies.set(sessionCookie, "", { ...cookieOptions, maxAge: 0 });
    return r;
  }
  const suffix = method === "GET" ? "" : view === "clinician" ? "/issue" : "/command";
  if (method === "POST" && (!raw.command || typeof raw.command !== "object"))
    return portalResponse(400, { data: null });
  const r = await providerApi(
    "/api/local-diagnostics/" + view + suffix,
    session,
    method === "POST" ? { method: "POST", body: raw.command } : undefined
  );
  return portalResponse(r?.status ?? 503, r?.ok ? await r.json() : { data: null });
}
export const GET = (req: NextRequest) => relay(req, "GET");
export const POST = (req: NextRequest) => relay(req, "POST");
