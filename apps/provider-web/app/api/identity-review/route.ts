import type { NextRequest } from "next/server";
import {
  isAppointmentId,
  portalResponse,
  portalSameOrigin,
  providerApi,
  providerSessionCookie
} from "../../../src/lib/portal";

async function forward(request: NextRequest, method: "GET" | "POST") {
  const session = request.cookies.get(providerSessionCookie)?.value;
  if (!session) return portalResponse(401, { data: null });
  let id = "";
  let body: Record<string, string | number> | undefined;
  if (method === "POST") {
    if (!portalSameOrigin(request)) return portalResponse(403, { data: null });
    const x = await request.json().catch(() => null);
    if (
      !x ||
      typeof x.reviewId !== "string" ||
      !isAppointmentId(x.reviewId) ||
      !Number.isSafeInteger(x.version) ||
      x.version < 1 ||
      (x.action !== "approved" && x.action !== "needs-information")
    )
      return portalResponse(422, { data: null });
    id = "/" + x.reviewId;
    body = { version: x.version, action: x.action };
  }
  const res = await providerApi("/api/local-identity-review/reviewer" + id, session, {
    method,
    body
  });
  if (!res?.ok) return portalResponse(res?.status ?? 503, { data: null });
  const x = await res.json().catch(() => null);
  if (method === "POST") return portalResponse(200, { ok: true });
  if (!Array.isArray(x?.data)) return portalResponse(502, { data: null });
  return portalResponse(200, {
    data: x.data.flatMap((row: unknown) => {
      if (!row || typeof row !== "object") return [];
      const v = row as Record<string, unknown>;
      return typeof v.reviewId === "string" &&
        isAppointmentId(v.reviewId) &&
        typeof v.version === "number" &&
        Number.isSafeInteger(v.version) &&
        typeof v.evidenceRef === "string" &&
        /^SYN-ID-[A-Z0-9]{8}$/.test(v.evidenceRef)
        ? [
            {
              reviewId: v.reviewId,
              version: v.version,
              evidenceRef: v.evidenceRef,
              duplicateReference: v.duplicateReference === true
            }
          ]
        : [];
    })
  });
}
export const GET = (request: NextRequest) => forward(request, "GET");
export const POST = (request: NextRequest) => forward(request, "POST");
