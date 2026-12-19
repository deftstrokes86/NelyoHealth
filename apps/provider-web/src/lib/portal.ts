import { NextResponse, type NextRequest } from "next/server";

export const providerSessionCookie = "nelyo_provider_session_id";
export const providerCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: 12 * 60 * 60
};

export const clinicianMfaChallengeCookie = "__Host-nelyo_provider_mfa";
export const clinicianMfaChallengeCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "strict" as const,
  path: "/",
  maxAge: 5 * 60
};

export function clinicianMfaEnabled(): boolean {
  return process.env.NELYO_CLINICIAN_MFA_ENABLED === "1";
}

export function isClinicianMfaChallenge(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export function clearClinicianMfaChallenge(response: NextResponse): NextResponse {
  response.cookies.set(clinicianMfaChallengeCookie, "", {
    ...clinicianMfaChallengeCookieOptions,
    maxAge: 0
  });
  return response;
}

export function portalResponse(status: number, data: Record<string, unknown>) {
  return NextResponse.json(data, { status, headers: { "cache-control": "no-store" } });
}

export function localClinicianSignInEnabled(): boolean {
  return process.env.NELYO_DEPLOYMENT_ENV === "local" &&
    Boolean(process.env.NELYO_LOCAL_CARE_JOURNEY_TENANT);
}

export function portalSameOrigin(request: NextRequest): boolean {
  const candidate = request.headers.get("origin") ?? request.headers.get("referer");
  if (!candidate) return false;
  try {
    const origin = new URL(candidate).origin;
    const configured = process.env.NELYO_PROVIDER_WEB_ORIGIN;
    if (configured) return origin === new URL(configured).origin;
    const host = request.headers.get("host");
    return host !== null && origin === request.nextUrl.protocol + "//" + host;
  } catch {
    return false;
  }
}

export function providerApi(
  path: string,
  session?: string,
  request: { method?: "GET" | "POST" | "DELETE"; body?: Record<string, unknown> } = {}
): Promise<Response | null> {
  const apiBase = process.env.NELYO_API_BASE_URL ?? "http://127.0.0.1:4000";
  return fetch(new URL(path, apiBase), {
    method: request.method ?? "GET",
    headers: {
      ...(session ? { "x-nelyo-session": session } : {}),
      ...(request.body ? { "content-type": "application/json" } : {})
    },
    body: request.body ? JSON.stringify(request.body) : undefined,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8_000)
  }).catch(() => null);
}

export async function clinicianSessionAccess(
  session: string,
  requireElevated: boolean
): Promise<"allowed" | "expired" | "denied" | "unavailable"> {
  const access = await providerApi("/api/session/context", session);
  if (!access || access.status >= 500) return "unavailable";
  if (access.status === 401) return "expired";
  const context = (await access.json().catch(() => null))?.data;
  if (
    !access.ok ||
    context?.workspace !== "organization" ||
    context?.activeTenantValid !== true ||
    !Array.isArray(context?.persona?.actorRoles) ||
    !context.persona.actorRoles.includes("clinician") ||
    (requireElevated && context.authLevel !== "elevated")
  ) return "denied";
  return "allowed";
}

export async function completeClinicianPortalSignIn(session: string, requireElevated: boolean) {
  const access = await clinicianSessionAccess(session, requireElevated);
  if (access !== "allowed") {
    await providerApi("/api/auth/sessions/current", session, { method: "DELETE" });
    return access === "unavailable"
      ? portalResponse(503, { error: "sign-in-unavailable" })
      : portalResponse(403, { error: "clinician-access-not-available" });
  }

  const response = portalResponse(200, { redirectPath: "/schedule" });
  response.cookies.set(providerSessionCookie, session, {
    ...providerCookieOptions,
    secure: requireElevated || providerCookieOptions.secure,
    maxAge: requireElevated ? 8 * 60 * 60 : providerCookieOptions.maxAge
  });
  return response;
}

export interface ClinicianAppointment {
  appointmentId: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  status: string;
  visitStatus?: string;
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

export const isAppointmentId = isUuid;

/** Filter the allowed fields server-side before crossing the React client boundary. */
export function readAppointments(payload: unknown): ClinicianAppointment[] | null {
  if (!isRecord(payload) || !Array.isArray(payload.data)) return null;
  const decoded: ClinicianAppointment[] = [];
  for (const row of payload.data) {
    if (
      !isRecord(row) ||
      typeof row.appointmentId !== "string" ||
      !isAppointmentId(row.appointmentId) ||
      typeof row.startsAt !== "string" ||
      !Number.isFinite(Date.parse(row.startsAt)) ||
      typeof row.endsAt !== "string" ||
      !Number.isFinite(Date.parse(row.endsAt)) ||
      typeof row.timeZone !== "string" ||
      typeof row.status !== "string"
    ) {
      return null;
    }
    decoded.push({
      appointmentId: row.appointmentId,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      timeZone: row.timeZone,
      status: row.status,
      ...(typeof row.visitStatus === "string" ? { visitStatus: row.visitStatus } : {})
    });
  }
  return decoded;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
