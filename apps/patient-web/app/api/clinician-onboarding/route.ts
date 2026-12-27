import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { assertSameOrigin } from "../../../src/lib/csrf";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";

const input = z
  .object({
    version: z.number().int().min(0).max(2147483646),
    credentialRef: z.string().regex(/^SYN-LIC-[A-Z0-9]{8}$/),
    specialty: z.enum(["general-practice", "family-medicine"])
  })
  .strict();
const output = z.object({
  data: z.union([
    z.object({ state: z.literal("not-submitted"), version: z.literal(0) }),
    z.object({
      id: z.string().uuid(),
      state: z.enum(["submitted", "needs-information", "rejected", "approved", "suspended"]),
      version: z.number().int().positive(),
      credentialRef: z.string().regex(/^SYN-LIC-[A-Z0-9]{8}$/),
      specialty: z.enum(["general-practice", "family-medicine"]),
      updatedAt: z.string()
    })
  ])
});
const headers = { "cache-control": "no-store" };
async function forward(request: NextRequest, method: "GET" | "POST") {
  const session = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!session) return NextResponse.json({ data: null }, { status: 401, headers });
  let body: string | undefined;
  if (method === "POST") {
    const csrf = assertSameOrigin(request);
    if (csrf) return csrf;
    const parsed = input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ data: null }, { status: 422, headers });
    body = JSON.stringify(parsed.data);
  }
  try {
    const upstream = await fetch(`${nestApiBaseUrl()}/api/local-clinician-onboarding/applicant`, {
      method,
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { "content-type": "application/json", "x-nelyo-session": session }
    });
    if (!upstream.ok)
      return NextResponse.json({ data: null }, { status: upstream.status, headers });
    const parsed = output.safeParse(await upstream.json());
    if (parsed.success) return NextResponse.json(parsed.data, { headers });
  } catch {
    /* Do not claim that the remote mutation committed. */
  }
  return NextResponse.json({ data: null }, { status: 503, headers });
}
export const GET = (request: NextRequest) => forward(request, "GET");
export const POST = (request: NextRequest) => forward(request, "POST");
