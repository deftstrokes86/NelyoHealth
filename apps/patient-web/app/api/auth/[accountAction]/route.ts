import { NextResponse, type NextRequest } from "next/server";
import { nestApiBaseUrl } from "../../../../src/lib/api-base";
import { assertSameOrigin } from "../../../../src/lib/csrf";

const actions = new Set([
  "activation-requests",
  "activate",
  "password-reset-requests",
  "password-resets"
]);

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ accountAction: string }> }
) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  const { accountAction } = await context.params;
  if (!actions.has(accountAction))
    return NextResponse.json({ error: "not-found" }, { status: 404 });
  const input = await request.json().catch(() => null);
  const body = accountAction.endsWith("requests")
    ? { email: typeof input?.email === "string" ? input.email.slice(0, 255) : "" }
    : {
        token: typeof input?.token === "string" ? input.token.slice(0, 44) : "",
        password: typeof input?.password === "string" ? input.password.slice(0, 129) : ""
      };
  const upstream = await fetch(`${nestApiBaseUrl()}/api/auth/${accountAction}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(8000)
  }).catch(() => null);
  return NextResponse.json(
    { accepted: upstream?.ok === true },
    { status: upstream?.status ?? 503, headers: { "cache-control": "no-store" } }
  );
}
