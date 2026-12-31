import { NextResponse, type NextRequest } from "next/server";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
const headers = { "Cache-Control": "no-store" };
const fail = (status: number) =>
  NextResponse.json({ error: "organization-context-unavailable" }, { status, headers });
export async function GET(request: NextRequest) {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.RENDER ||
    process.env.NELYO_LOCAL_ORGANIZATION_OVERVIEW !== "1"
  )
    return fail(404);
  const id = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!id) return fail(401);
  try {
    const r = await fetch(nestApiBaseUrl() + "/api/session/organization-overview", {
      headers: { "x-nelyo-session": id },
      cache: "no-store"
    });
    if (!r.ok) return fail(r.status);
    const { data } = await r.json();
    if (
      typeof data?.organizationLabel !== "string" ||
      typeof data?.organizationType !== "string" ||
      !Array.isArray(data?.roles) ||
      !Array.isArray(data?.facilities)
    )
      return fail(502);
    return NextResponse.json(
      {
        organizationLabel: data.organizationLabel,
        organizationType: data.organizationType,
        roles: data.roles,
        facilities: data.facilities.map((f: Record<string, unknown>) => ({
          label: f.label,
          status: f.status
        }))
      },
      { headers }
    );
  } catch {
    return fail(502);
  }
}
