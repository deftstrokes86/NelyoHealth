import { describe, expect, it } from "vitest";
import {
  dashboardReadState,
  upcomingAppointments,
  canPresentCancellation
} from "./dashboard-state";
describe("patient dashboard data presentation", () => {
  it("shows cancellation only for a future requested or confirmed appointment", () => {
    const now = Date.parse("2026-01-01");
    for (const status of ["requested", "confirmed"])
      expect(canPresentCancellation({ status, scheduledStart: "2026-01-02" }, now)).toBe(true);
    for (const status of ["checked-in", "completed", "cancelled", "no-show"])
      expect(canPresentCancellation({ status, scheduledStart: "2026-01-02" }, now)).toBe(false);
    expect(canPresentCancellation({ status: "confirmed", scheduledStart: "2025-12-31" }, now)).toBe(
      false
    );
  });
  it("does not represent denied, unavailable, or failed reads as confirmed empty", () => {
    expect(dashboardReadState(200, [])).toBe("empty");
    expect(dashboardReadState(200, [{ id: "synthetic" }])).toBe("ready");
    for (const status of [401, 403, 404, 500, 503])
      expect(dashboardReadState(status, null)).toBe("unavailable");
    expect(dashboardReadState(200, null)).toBe("unavailable");
  });
  it("orders only upcoming noncancelled, unfinished appointments without inventing dates", () => {
    const now = Date.parse("2026-01-01");
    const input = [
      { scheduledStart: "2026-01-05", status: "booked" },
      { scheduledStart: "2025-12-31", status: "booked" },
      { scheduledStart: "2026-01-04", status: "cancelled" },
      { scheduledStart: "2026-01-03", status: "booked" },
      { scheduledStart: "bad", status: "booked" },
      { scheduledStart: "2026-01-02", status: "completed" }
    ];
    expect(upcomingAppointments(input, now).map((x) => x.scheduledStart)).toEqual([
      "2026-01-03",
      "2026-01-05"
    ]);
  });
});
