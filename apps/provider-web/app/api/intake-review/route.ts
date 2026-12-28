import type { NextRequest } from "next/server";
import {
  portalResponse,
  portalSameOrigin,
  providerApi,
  providerSessionCookie
} from "../../../src/lib/portal";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export async function GET(req: NextRequest) {
  const session = req.cookies.get(providerSessionCookie)?.value;
  if (!session) return portalResponse(401, { data: null });
  const r = await providerApi("/api/local-patient-intake/reviewer", session);
  return portalResponse(r?.status ?? 503, r?.ok ? await r.json() : { data: null });
}
export async function POST(req: NextRequest) {
  if (!portalSameOrigin(req)) return portalResponse(403, { data: null });
  const session = req.cookies.get(providerSessionCookie)?.value;
  if (!session) return portalResponse(401, { data: null });
  const x = await req.json().catch(() => null);
  if (
    !x ||
    typeof x.id !== "string" ||
    !uuid.test(x.id) ||
    !["clear-routine-fixture", "require-in-person"].includes(x.action) ||
    !Number.isSafeInteger(x.version)
  )
    return portalResponse(400, { data: null });
  const r = await providerApi("/api/local-patient-intake/reviewer/" + x.id, session, {
    method: "POST",
    body: { action: x.action, version: x.version }
  });
  return portalResponse(r?.status ?? 503, r?.ok ? await r.json() : { data: null });
}
