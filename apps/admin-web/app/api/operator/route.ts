import { NextResponse, type NextRequest } from "next/server";
const sessionCookie = "__Host-nelyo_operator_session";
const challengeCookie = "__Host-nelyo_operator_challenge";
const localUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const opts = { httpOnly: true, secure: true, sameSite: "strict" as const, path: "/" };
function enabled() {
  return (
    process.env.NELYO_DEPLOYMENT_ENV === "local" &&
    process.env.NELYO_LOCAL_OPERATOR_MFA === "1" &&
    !process.env.RENDER
  );
}
function response(status: number, data: unknown) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}
function sameOrigin(req: NextRequest) {
  try {
    const origin = req.headers.get("origin") ?? req.headers.get("referer");
    const host = req.headers.get("host");
    return !!origin && !!host && new URL(origin).origin === req.nextUrl.protocol + "//" + host;
  } catch {
    return false;
  }
}
async function api(path: string, method = "GET", body?: unknown, session?: string) {
  const base = new URL(process.env.NELYO_API_BASE_URL ?? "http://127.0.0.1:4000");
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1")
    throw new Error("Local API required");
  return fetch(new URL(path, base), {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(session ? { "x-nelyo-session": session } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8000)
  });
}
export async function GET(req: NextRequest) {
  if (!enabled()) return response(503, { error: "unavailable" });
  const session = req.cookies.get(sessionCookie)?.value;
  if (!session) return response(401, { error: "sign-in-required" });
  try {
    const view = req.nextUrl.searchParams.get("view") ?? "exceptions";
    const views: Record<string, string> = {
      access: "/api/local-operator-control/access",
      dashboard: "/api/local-operator-control/dashboard",
      permissions: "/api/local-operator-control/permissions",
      exceptions: "/api/local-operator-exceptions",
      clinicians: "/api/local-clinician-onboarding/reviewer",
      clinics: "/api/local-clinic-management",
      patients: "/api/local-patient-support/operator",
      appointments: "/api/local-appointment-operations/operator",
      finance: "/api/local-finance",
      notifications: "/api/local-notifications/monitor"
    };
    if (!Object.hasOwn(views, view)) return response(400, { error: "invalid-view" });
    const id = req.nextUrl.searchParams.get("id");
    if (id && (view !== "clinics" || !localUuid.test(id)))
      return response(400, { error: "invalid-view" });
    const upstream = await api(views[view]! + (id ? "/" + id : ""), "GET", undefined, session);
    return response(
      upstream.status,
      upstream.ok ? await upstream.json() : { error: "access-denied" }
    );
  } catch {
    return response(503, { error: "unavailable" });
  }
}
export async function POST(req: NextRequest) {
  if (!enabled()) return response(503, { error: "unavailable" });
  if (!sameOrigin(req)) return response(403, { error: "request-not-allowed" });
  const data = await req.json().catch(() => null);
  if (!data || typeof data.action !== "string") return response(400, { error: "invalid-request" });
  const session = req.cookies.get(sessionCookie)?.value;
  const challenge = req.cookies.get(challengeCookie)?.value;
  try {
    if (data.action === "start") {
      if (typeof data.email !== "string" || typeof data.password !== "string")
        return response(400, { error: "invalid-request" });
      const upstream = await api("/api/auth/operator-mfa/start", "POST", {
        email: data.email,
        password: data.password
      });
      const token = (await upstream.json().catch(() => null))?.data?.challengeToken;
      if (
        upstream.status !== 201 ||
        typeof token !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(token)
      )
        return response(401, { error: "credentials-not-accepted" });
      const res = response(202, { step: "authenticator" });
      res.cookies.set(challengeCookie, token, { ...opts, maxAge: 300 });
      return res;
    }
    if (data.action === "complete") {
      if (!challenge || typeof data.code !== "string")
        return response(401, { error: "challenge-required" });
      const upstream = await api("/api/auth/operator-mfa/complete", "POST", {
        challengeToken: challenge,
        code: data.code
      });
      const id = (await upstream.json().catch(() => null))?.data?.sessionId;
      if (upstream.status !== 201 || typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id))
        return response(401, { error: "authenticator-not-accepted" });
      const access = await api("/api/local-operator-control/access", "GET", undefined, id);
      if (!access.ok) {
        await api("/api/auth/sessions/current", "DELETE", undefined, id);
        return response(403, { error: "access-denied" });
      }
      const res = response(200, { signedIn: true });
      res.cookies.set(challengeCookie, "", { ...opts, maxAge: 0 });
      res.cookies.set(sessionCookie, id, { ...opts, maxAge: 8 * 3600 });
      return res;
    }
    if (data.action === "cancel") {
      if (challenge)
        await api("/api/auth/operator-mfa/cancel", "POST", { challengeToken: challenge });
      const res = response(200, { cancelled: true });
      res.cookies.set(challengeCookie, "", { ...opts, maxAge: 0 });
      return res;
    }
    if (data.action === "sign-out") {
      if (session) {
        const upstream = await api("/api/auth/sessions/current", "DELETE", undefined, session);
        if (!upstream.ok && upstream.status !== 401 && upstream.status !== 403)
          return response(503, { error: "sign-out-unavailable" });
      }
      const res = response(200, { signedOut: true });
      res.cookies.set(sessionCookie, "", { ...opts, maxAge: 0 });
      return res;
    }
    if (!session) return response(401, { error: "sign-in-required" });
    if (data.action === "module-action") {
      const { module, id, command } = data;
      if (
        typeof module !== "string" ||
        !command ||
        typeof command !== "object" ||
        Array.isArray(command) ||
        (id !== undefined && (typeof id !== "string" || !localUuid.test(id)))
      )
        return response(400, { error: "invalid-action" });
      const x = id as string | undefined;
      const path =
        module === "clinicians" && x
          ? "/api/local-clinician-onboarding/reviewer/" + x
          : module === "clinics"
            ? "/api/local-clinic-management" + (x ? "/" + x : "")
            : module === "patients" && x
              ? "/api/local-patient-support/operator/" + x
              : module === "appointments" && x
                ? "/api/local-appointment-operations/operator/" + x + "/exception"
                : module === "finance" && !x
                  ? "/api/local-finance/commands"
                  : module === "notifications" && !x
                    ? "/api/local-notifications/sweep"
                    : null;
      if (!path) return response(400, { error: "invalid-action" });
      const upstream = await api(path, "POST", command, session);
      return response(
        upstream.status,
        upstream.ok
          ? await upstream.json()
          : { error: upstream.status === 409 ? "refresh-required" : "action-not-accepted" }
      );
    }
    if (
      (data.action === "grant-capability" || data.action === "revoke-capability") &&
      typeof data.id === "string" &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.id)
    ) {
      const upstream = await api(
        "/api/local-operator-control/permissions/" + data.id,
        "POST",
        {
          action: data.action === "grant-capability" ? "grant" : "revoke",
          capability: data.capability
        },
        session
      );
      return response(
        upstream.status,
        upstream.ok ? await upstream.json() : { error: "action-not-accepted" }
      );
    }
    if (
      ["acknowledge", "resolve", "escalate", "accept-handoff", "reclaim"].includes(
        String(data.action)
      ) &&
      typeof data.id === "string" &&
      /^[0-9a-f-]{36}$/i.test(data.id)
    ) {
      const upstream = await api(
        "/api/local-operator-exceptions/" + data.id,
        "POST",
        { action: data.action, reason: data.reason, version: data.version },
        session
      );
      return response(
        upstream.status,
        upstream.ok
          ? await upstream.json()
          : { error: upstream.status === 409 ? "refresh-required" : "action-not-accepted" }
      );
    }
    return response(400, { error: "invalid-action" });
  } catch {
    return response(503, { error: "unavailable" });
  }
}
