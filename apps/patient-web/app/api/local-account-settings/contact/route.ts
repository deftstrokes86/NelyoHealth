import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { nestApiBaseUrl } from "../../../../src/lib/api-base";
import { assertSameOrigin } from "../../../../src/lib/csrf";
import { SESSION_COOKIE_NAME } from "../../../../src/lib/session-cookie";
import { localAccountSettingsEnabled } from "../../../../src/lib/account-settings";
const input = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("start"),
      email: z.string().email().max(254),
      password: z.string().min(1).max(128)
    })
    .strict(),
  z.object({ action: z.literal("verify"), token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict()
]);
const output = z.object({
  pending: z.object({ email: z.string(), expiresAt: z.string() }).nullable(),
  contacts: z
    .array(z.object({ kind: z.enum(["email", "phone"]), value: z.string(), verified: z.boolean() }))
    .optional()
});
const headers = { "Cache-Control": "no-store" };
const fail = (status: number) => NextResponse.json({ data: null }, { status, headers });
async function forward(request: NextRequest, method: "GET" | "POST") {
  if (!localAccountSettingsEnabled()) return fail(404);
  const session = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!session) return fail(401);
  let body: string | undefined;
  if (method === "POST") {
    const csrf = assertSameOrigin(request);
    if (csrf) return csrf;
    const parsed = input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return fail(400);
    body = JSON.stringify(parsed.data);
  }
  try {
    const r = await fetch(nestApiBaseUrl() + "/api/session/local-account-settings/contact", {
      method,
      headers: { "x-nelyo-session": session, "content-type": "application/json" },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(8000)
    });
    if (!r.ok) return fail(r.status);
    const { data } = await r.json();
    if (method === "POST")
      return ["accepted", "verified", "unconfirmed"].includes(data?.status)
        ? NextResponse.json({ status: data.status }, { headers })
        : fail(502);
    const parsed = output.safeParse(data);
    return parsed.success ? NextResponse.json({ data: parsed.data }, { headers }) : fail(502);
  } catch {
    return fail(503);
  }
}
export const GET = (request: NextRequest) => forward(request, "GET");
export const POST = (request: NextRequest) => forward(request, "POST");
