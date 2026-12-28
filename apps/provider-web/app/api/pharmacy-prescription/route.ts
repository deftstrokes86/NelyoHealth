import type { NextRequest } from "next/server";
import {
  portalResponse,
  portalSameOrigin,
  providerApi,
  providerSessionCookie
} from "../../../src/lib/portal";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export async function POST(req: NextRequest) {
  if (!portalSameOrigin(req)) return portalResponse(403, { data: null });
  const session = req.cookies.get(providerSessionCookie)?.value;
  if (!session) return portalResponse(401, { data: null });
  const b = await req.json().catch(() => null);
  if (
    !b ||
    typeof b.appointmentId !== "string" ||
    !uuid.test(b.appointmentId) ||
    typeof b.sku !== "string" ||
    typeof b.quantity !== "number" ||
    b.approved !== true
  )
    return portalResponse(400, { data: null });
  const r = await providerApi(
    "/api/local-pharmacy/clinician/" + b.appointmentId + "/issue",
    session,
    { method: "POST", body: { sku: b.sku, quantity: b.quantity, approved: b.approved } }
  );
  return portalResponse(r?.status ?? 503, r?.ok ? await r.json() : { data: null });
}
