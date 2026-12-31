import { describe, expect, it } from "vitest";
import { caregiverRecipients, appointmentCoordinationEvents } from "./care-coordination";
describe("caregiver coordination privacy projection",()=>{
  it("only permits caregiver subjects and strips other identifiers and personal fields",()=>{
    const subjectRef="00000000-0000-4000-8000-000000000001";
    expect(caregiverRecipients({subjects:[{subjectRef,relationshipType:"caregiver-delegation",label:"private-name",organizationRef:"restricted",expiryDate:null},{subjectRef:"00000000-0000-4000-8000-000000000002",relationshipType:"sponsor"},{subjectRef,relationshipType:"caregiver-delegation",expiryDate:null}]})).toEqual([{subjectRef,expiryDate:null}]);
  });
  it("only returns approved appointment event labels and timestamp; no clinical or message fields",()=>{
    const occurredAt="2026-12-31T02:00:00.000Z";
    expect(appointmentCoordinationEvents({entries:[{resourceDomain:"appointment",entryType:"appointment-booked",occurredAt,aggregateRef:"secret",entryId:"secret"},{resourceDomain:"clinical-record",entryType:"record-entry-added",occurredAt},{resourceDomain:"message",entryType:"message-posted",occurredAt},{resourceDomain:"appointment",entryType:"unexpected",occurredAt}]})).toEqual([{label:"Appointment booked",occurredAt}]);
  });
});

import { formatCoordinationTime } from "./care-coordination";
describe("caregiver appointment time accessibility", () => {
  it("uses explicit Nigeria time, not the browser's timezone", () => {
    expect(formatCoordinationTime("2026-12-31T23:30:00.000Z")).toBe("1 Jan 2027, 00:30 WAT");
    expect(formatCoordinationTime("invalid")).toBe("Time unavailable");
  });
});
