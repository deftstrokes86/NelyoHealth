import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { assertSameOrigin } from "../../../src/lib/csrf";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";

const kind = z.enum([
  "account-help",
  "identity-review-help",
  "lost-authenticator",
  "service-complaint"
]);
const caseInput = z.object({ kind }).strict();
const actionInput = z
  .object({
    id: z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i),
    action: z.enum(["acknowledge", "cancel"]),
    version: z.number().int().positive().max(2147483646)
  })
  .strict();
const caseOutput = z.object({
  id: z.string(),
  kind,
  state: z.enum(["open", "triaged", "awaiting-patient", "handoff-ready", "closed", "cancelled"]),
  version: z.number().int().positive(),
  patientAcknowledged: z.boolean(),
  updatedAt: z.string(),
  recoveryResetAvailable: z.literal(false)
});
const headers = { "cache-control": "no-store" };
const failure = (status: number) => NextResponse.json({ data: null }, { status, headers });

async function forward(request: NextRequest, method: "GET" | "POST") {
  const session = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!session) return failure(401);
  let body: string | undefined,
    path = "/api/local-patient-support/patient";
  if (method === "POST") {
    const csrf = assertSameOrigin(request);
    if (csrf) return csrf;
    const raw = await request.json().catch(() => null);
    const create = caseInput.safeParse(raw);
    const action = actionInput.safeParse(raw);
    if (create.success) body = JSON.stringify(create.data);
    else if (action.success) {
      path += "/" + action.data.id;
      body = JSON.stringify({ action: action.data.action, version: action.data.version });
    } else return failure(422);
  }
  try {
    const res = await fetch(nestApiBaseUrl() + path, {
      method,
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { "content-type": "application/json", "x-nelyo-session": session }
    });
    if (!res.ok) return failure(res.status);
    const output = z.object({ data: method === "GET" ? z.array(caseOutput) : caseOutput });
    const parsed = output.safeParse(await res.json());
    if (parsed.success) return NextResponse.json(parsed.data, { headers });
  } catch {
    /* Remote response not confirmed. */
  }
  return failure(503);
}
export const GET = (request: NextRequest) => forward(request, "GET");
export const POST = (request: NextRequest) => forward(request, "POST");
