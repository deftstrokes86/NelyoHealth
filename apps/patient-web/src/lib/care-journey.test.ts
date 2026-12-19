import { afterEach, describe, expect, it, vi } from "vitest";
import { readCareAppointments, readCareSlots } from "./care-journey";

const syntheticAppointment = {
  appointmentId: "23456789-abcd-4234-a567-23456789abcd",
  startsAt: "2026-12-18T09:00:00.000Z",
  endsAt: "2026-12-18T09:30:00.000Z",
  timeZone: "Africa/Lagos",
  status: "completed",
  visitStatus: "released"
};

afterEach(() => vi.unstubAllGlobals());

describe("patient care-journey reads", () => {
  it("keeps clinician-only fields out of data passed to the patient view", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(
      Response.json({
        data: [
          {
            ...syntheticAppointment,
            clinicianNote: "synthetic private note",
            patientSummary: "Synthetic released summary",
            nextSteps: "Synthetic follow-up"
          }
        ]
      })
    );
    vi.stubGlobal("fetch", fetch);

    await expect(readCareAppointments("synthetic-session")).resolves.toEqual({
      status: "ok",
      data: [
        {
          ...syntheticAppointment,
          patientSummary: "Synthetic released summary",
          nextSteps: "Synthetic follow-up"
        }
      ]
    });
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/care-journey/patient/appointments"),
      expect.objectContaining({
        cache: "no-store",
        headers: { "x-nelyo-session": "synthetic-session" }
      })
    );
  });

  it("omits draft or signed summary data until the API explicitly marks it released", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        Response.json({
          data: [
            {
              ...syntheticAppointment,
              visitStatus: "signed",
              patientSummary: "Synthetic unreleased summary",
              nextSteps: "Synthetic unreleased follow-up"
            }
          ]
        })
      )
    );
    const result = await readCareAppointments("synthetic-session");
    expect(result.status).toBe("ok");
    expect(JSON.stringify(result)).not.toContain("Synthetic unreleased");
  });

  it("distinguishes restricted booking from an empty schedule", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 403 }))
        .mockResolvedValueOnce(Response.json({ data: [] }))
    );
    await expect(readCareSlots("synthetic-session")).resolves.toEqual({ status: "restricted" });
    await expect(readCareSlots("synthetic-session")).resolves.toEqual({ status: "ok", data: [] });
  });

  it("does not display malformed upstream data as an empty list", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({ data: [{ ...syntheticAppointment, startsAt: "wrong-time" }] })
        )
    );
    await expect(readCareAppointments("synthetic-session")).resolves.toEqual({
      status: "unavailable"
    });
  });
});
