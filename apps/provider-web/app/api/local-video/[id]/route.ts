import type { NextRequest } from "next/server";
import { isAppointmentId, portalResponse, portalSameOrigin, providerApi, providerSessionCookie } from "../../../../src/lib/portal";

async function forward(request: NextRequest, id: string, method: "GET" | "POST") {
  if (!isAppointmentId(id)) return portalResponse(404, { data: null });
  const session = request.cookies.get(providerSessionCookie)?.value;
  if (!session) return portalResponse(401, { data: null });
  let body: Record<string, string> | undefined;
  if (method === "POST") {
    if (!portalSameOrigin(request)) return portalResponse(403, { data: null });
    const x = await request.json().catch(() => null);
    if (x?.action === "offer" && typeof x.sdp === "string" && x.sdp.length <= 24000)
      body = { action: "offer", sdp: x.sdp };
    else if (x?.action === "end" && typeof x.roomId === "string" && isAppointmentId(x.roomId))
      body = { action: "end", roomId: x.roomId };
    else return portalResponse(422, { data: null });
  }
  const res = await providerApi("/api/local-video/" + id, session, { method, body });
  if (!res?.ok) return portalResponse(res?.status ?? 503, { data: null });
  const x = await res.json().catch(() => null);
  return x ? portalResponse(200, x) : portalResponse(502, { data: null });
}
export const GET = async (request: NextRequest, route: { params: Promise<{ id: string }> }) =>
  forward(request, (await route.params).id, "GET");
export const POST = async (request: NextRequest, route: { params: Promise<{ id: string }> }) =>
  forward(request, (await route.params).id, "POST");
