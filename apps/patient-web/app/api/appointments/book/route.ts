import { cookies } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { nestApiBaseUrl } from "../../../../src/lib/api-base";
import { assertSameOrigin } from "../../../../src/lib/csrf";
import { SESSION_COOKIE_NAME } from "../../../../src/lib/session-cookie";

const slotRequest = z.object({ slotId: z.uuid() });
const bookingResult = z.object({
  data: z.object({ appointmentId: z.uuid(), status: z.literal("booked") })
});
const headers = { "cache-control": "no-store" };

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;

  const sessionId = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!sessionId) return NextResponse.json({ data: null }, { status: 401, headers });

  const parsed = slotRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ data: null }, { status: 422, headers });

  try {
    const response = await fetch(`${nestApiBaseUrl()}/api/care-journey/patient/appointments`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-nelyo-session": sessionId },
      body: JSON.stringify({ slotId: parsed.data.slotId }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) {
      return NextResponse.json({ data: null }, { status: response.status, headers });
    }
    const result = bookingResult.safeParse(await response.json());
    return result.success
      ? NextResponse.json(result.data, { status: 201, headers })
      : NextResponse.json({ data: null }, { status: 502, headers });
  } catch {
    return NextResponse.json({ data: null }, { status: 503, headers });
  }
}
