import { NextResponse, type NextRequest } from "next/server";
import { nestApiBaseUrl } from "../../../../src/lib/api-base";
import { assertSameOrigin } from "../../../../src/lib/csrf";
import { SESSION_COOKIE_NAME } from "../../../../src/lib/session-cookie";

/** End the current server session without signing out any other device. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;

  const session = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const upstream = session
    ? await fetch(`${nestApiBaseUrl()}/api/auth/sessions/current`, {
        method: "DELETE",
        headers: { "x-nelyo-session": session },
        cache: "no-store",
        signal: AbortSignal.timeout(5000)
      }).catch(() => null)
    : null;
  const completed = !session || upstream?.status === 204 || upstream?.status === 401;
  const response = completed
    ? NextResponse.redirect(new URL("/sign-in", request.url), 303)
    : new NextResponse(
        "You are signed out on this browser, but we could not confirm that your session ended on the server.",
        { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } }
      );
  response.cookies.delete(SESSION_COOKIE_NAME);
  response.headers.set("cache-control", "no-store");
  return response;
}
