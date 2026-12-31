import { describe, expect, it } from "vitest";
import { groupAppointments } from "./appointment-groups";
describe("actual appointment presentation", () => {
  it("does not silently hide unresolved past appointments and sorts genuine terminal history newest first", () => {
    const input = [
      { status: "confirmed", startsAt: "2026-12-30" },
      { status: "cancelled", startsAt: "2026-12-26" },
      { status: "completed", startsAt: "2026-12-29" },
      { status: "requested", startsAt: "2027-01-02" },
      { status: "no-show", startsAt: "2026-12-28" },
      { status: "unknown-future-state", startsAt: "2027-01-01" }
    ];
    const grouped = groupAppointments(input);
    expect(grouped.current.map((i) => i.status)).toEqual([
      "confirmed",
      "unknown-future-state",
      "requested"
    ]);
    expect(grouped.history.map((i) => i.status)).toEqual(["completed", "no-show", "cancelled"]);
    expect(grouped.current.length + grouped.history.length).toBe(input.length);
  });
  it("sorts by actual instant instead of timezone string order",()=>{
    const result=groupAppointments([
      {status:"confirmed",startsAt:"2026-12-31T10:00:00+01:00"},
      {status:"requested",startsAt:"2026-12-31T09:30:00Z"}
    ]);
    expect(result.current.map(x=>x.status)).toEqual(["confirmed","requested"]);
  });
});
