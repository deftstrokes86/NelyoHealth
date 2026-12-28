import { z } from "zod";
import { nestApiBaseUrl } from "./api-base";

const scheduledTime = {
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  timeZone: z.string().min(1)
};

const slotList = z.object({
  data: z.array(z.object({ slotId: z.uuid(), ...scheduledTime }))
});

// Only these fields can reach the patient view, even if additional fields appear upstream.
const appointmentList = z.object({
  data: z.array(
    z
      .object({
        appointmentId: z.uuid(),
        ...scheduledTime,
        status: z.string(),
        visitStatus: z.string().nullable().optional(),
        patientSummary: z.string().nullable().optional(),
        nextSteps: z.string().nullable().optional()
      })
      .transform(({ patientSummary, nextSteps, ...appointment }) => ({
        ...appointment,
        patientSummary: appointment.visitStatus === "released" ? patientSummary : undefined,
        nextSteps: appointment.visitStatus === "released" ? nextSteps : undefined
      }))
  )
});

export type CareSlot = z.infer<typeof slotList>["data"][number];

export type CareAppointment = z.infer<typeof appointmentList>["data"][number];

type CareRead<T> =
  | { status: "ok"; data: T }
  | { status: "unauthenticated" | "restricted" | "intake-required" | "unavailable" };

async function readCareJourney<T>(
  path: "slots" | "appointments",
  schema: z.ZodType<{ data: T }>,
  sessionId: string
): Promise<CareRead<T>> {
  try {
    const response = await fetch(`${nestApiBaseUrl()}/api/care-journey/patient/${path}`, {
      cache: "no-store",
      headers: { "x-nelyo-session": sessionId },
      signal: AbortSignal.timeout(8000)
    });
    if (response.status === 401) return { status: "unauthenticated" };
    if (response.status === 403) {
      const body=await response.json().catch(()=>null);
      return {status:body?.errors?.[0]?.message==="intake-review-required"?"intake-required":"restricted"};
    }
    if (!response.ok) return { status: "unavailable" };

    const parsed = schema.safeParse(await response.json());
    return parsed.success ? { status: "ok", data: parsed.data.data } : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}

export function readCareSlots(sessionId: string): Promise<CareRead<CareSlot[]>> {
  return readCareJourney("slots", slotList, sessionId);
}

export function readCareAppointments(sessionId: string): Promise<CareRead<CareAppointment[]>> {
  return readCareJourney("appointments", appointmentList, sessionId);
}
