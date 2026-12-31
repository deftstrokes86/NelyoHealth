import type { NextRequest } from "next/server";
import { portalResponse, portalSameOrigin, providerApi } from "../../../src/lib/portal";
const workspaces = [
  "clinician",
  "pharmacist",
  "pharmacyOperations",
  "pharmacyManagement",
  "labStaff",
  "labManagement"
];
async function relay(req: NextRequest, method: "GET" | "POST") {
  const workspace = req.nextUrl.searchParams.get("workspace") ?? "";
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.RENDER ||
    process.env.NELYO_LOCAL_STAFF_PASSWORD_RECOVERY !== "1" ||
    !workspaces.includes(workspace)
  )
    return portalResponse(404, { data: null });
  const action = req.nextUrl.searchParams.get("action") ?? "";
  if (method === "POST" && (!portalSameOrigin(req) || !["request", "complete"].includes(action)))
    return portalResponse(403, { data: null });
  if (method === "GET" && action) return portalResponse(400, { data: null });
  try {
    const body = method === "POST" ? await req.json().catch(() => null) : undefined;
    if (method === "POST" && !body) return portalResponse(400, { data: null });
    const response = await providerApi(
      "/api/auth/staff-password-recovery/" + workspace + (action ? "/" + action : ""),
      undefined,
      { method, body }
    );
    if (!response) return portalResponse(503, { data: null });
    return portalResponse(response.status, response.ok ? await response.json() : { data: null });
  } catch {
    return portalResponse(503, { data: null });
  }
}
export const GET = (req: NextRequest) => relay(req, "GET");
export const POST = (req: NextRequest) => relay(req, "POST");
