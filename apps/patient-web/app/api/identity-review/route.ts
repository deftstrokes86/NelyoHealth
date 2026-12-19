import { type NextRequest, NextResponse } from "next/server";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { assertSameOrigin } from "../../../src/lib/csrf";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
import { z } from "zod";

const input = z.object({ evidence: z.string().length(15).regex(/^SYN-ID-[A-Z0-9]{8}$/), version: z.number().int().nonnegative() }).strict();
const output = z.object({ data: z.object({
  state: z.enum(["not-submitted", "submitted", "needs-information", "approved"]),
  version: z.number().int().nonnegative()
}) });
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
    const res = await fetch(`${nestApiBaseUrl()}/api/local-identity-review/patient`, {
      method, body, cache: "no-store", signal: AbortSignal.timeout(8000),
      headers: { "content-type": "application/json", "x-nelyo-session": session }
    });
    if (!res.ok) return NextResponse.json({ data: null }, { status: res.status, headers });
    const parsed = output.safeParse(await res.json());
    if (parsed.success) return NextResponse.json(parsed.data, { headers });
  } catch { /* Remote response not confirmed. */ }
  return NextResponse.json({ data: null }, { status: 503, headers });
}

export const GET = (request: NextRequest) => forward(request, "GET");
export const POST = (request: NextRequest) => forward(request, "POST");
