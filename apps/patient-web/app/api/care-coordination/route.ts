import { NextResponse, type NextRequest } from "next/server";
import { nestApiBaseUrl } from "../../../src/lib/api-base";
import { SESSION_COOKIE_NAME } from "../../../src/lib/session-cookie";
import {
  caregiverRecipients,
  appointmentCoordinationEvents
} from "../../../src/lib/care-coordination";
const noStore = { "cache-control": "no-store" };
const response = (status: number, data: unknown = null) =>
  NextResponse.json({ data }, { status, headers: noStore });
export async function GET(req: NextRequest) {
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.NELYO_LOCAL_CARE_COORDINATION !== "1" ||
    process.env.RENDER
  )
    return response(404);
  const session = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!session) return response(401);
  const subject = req.nextUrl.searchParams.get("subject");
  const read = (path: string) =>
    fetch(nestApiBaseUrl() + path, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { "x-nelyo-session": session }
    });
  try {
    const upstream = await read("/api/me/subjects");
    if (!upstream.ok) return response(upstream.status === 401 ? 401 : 404);
    const recipients = caregiverRecipients((await upstream.json()).data);
    if (!subject) return response(200, { recipients, events: [] });
    if (!recipients.some((row) => row.subjectRef === subject)) return response(404);
    // Every refresh reauthorizes through the existing canonical consent/relationship path.
    const timeline = await read(
      "/api/patients/" + encodeURIComponent(subject) + "/timeline?limit=50"
    );
    if (!timeline.ok) return response(timeline.status === 401 ? 401 : 404);
    return response(200, {
      recipients,
      events: appointmentCoordinationEvents((await timeline.json()).data)
    });
  } catch {
    return response(503);
  }
}
