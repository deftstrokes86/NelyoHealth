import type { NextRequest } from "next/server";
import {
  portalResponse,
  portalSameOrigin,
  providerApi,
  providerSessionCookie
} from "../../../src/lib/portal";
const enabled = () =>
  process.env.NELYO_DEPLOYMENT_ENV === "local" &&
  process.env.NELYO_LOCAL_CLINICAL_RECORDS === "1" &&
  !process.env.RENDER;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export async function GET(req: NextRequest) {
  if (!enabled()) return portalResponse(404, { data: null });
  const session = req.cookies.get(providerSessionCookie)?.value;
  if (!session) return portalResponse(401, { data: null });
  const r = await providerApi("/api/local-clinical-records/clinician", session);
  return portalResponse(r?.status ?? 503, r?.ok ? await r.json() : { data: null });
}
export async function POST(req: NextRequest) {
  if (!enabled()) return portalResponse(404, { data: null });
  if (!portalSameOrigin(req)) return portalResponse(403, { data: null });
  const session = req.cookies.get(providerSessionCookie)?.value;
  if (!session) return portalResponse(401, { data: null });
  const b = await req.json().catch(() => null);
  if (
    !b ||
    typeof b.visitId !== "string" ||
    !uuid.test(b.visitId) ||
    !b.command ||
    typeof b.command !== "object" ||
    Array.isArray(b.command)
  )
    return portalResponse(400, { data: null });
  const r = await providerApi("/api/local-clinical-records/clinician/" + b.visitId, session, {
    method: "POST",
    body: b.command
  });
  return portalResponse(r?.status ?? 503, r?.ok ? await r.json() : { data: null });
}
