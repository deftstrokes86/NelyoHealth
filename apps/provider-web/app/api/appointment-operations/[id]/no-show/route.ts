import { type NextRequest } from "next/server";
import { cookies } from "next/headers";
import {
  portalSameOrigin,
  portalResponse,
  providerSessionCookie,
  providerApi,
  clinicianMfaEnabled,
  clinicianSessionAccess
} from "../../../../../src/lib/portal";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!portalSameOrigin(req)) return portalResponse(403, { error: "request-not-allowed" });
  const { id } = await ctx.params;
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.RENDER ||
    !clinicianMfaEnabled() ||
    !uuid.test(id)
  )
    return portalResponse(404, { data: null });
  const session = (await cookies()).get(providerSessionCookie)?.value;
  if (!session) return portalResponse(401, { data: null });
  const access = await clinicianSessionAccess(session, true);
  if (access !== "allowed")
    return portalResponse(access === "unavailable" ? 503 : access === "expired" ? 401 : 404, {
      data: null
    });
  const input: unknown = await req.json().catch(() => null);
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== 0
  )
    return portalResponse(422, { data: null });
  const response = await providerApi(
    "/api/local-appointment-operations/clinician/" + id + "/no-show",
    session,
    { method: "POST", body: {} }
  );
  if (!response || !response.ok) return portalResponse(response?.status ?? 503, { data: null });
  return portalResponse(response.status, await response.json());
}
