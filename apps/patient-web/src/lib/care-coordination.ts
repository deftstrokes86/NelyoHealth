const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const record=(value:unknown): Record<string,unknown> => value && typeof value==="object" && !Array.isArray(value) ? value as Record<string,unknown> : {};
const items=(value:unknown,key:string): unknown[] => {
  const array=record(value)[key];return Array.isArray(array)?array:[];
};
export type CareRecipient = { subjectRef: string; expiryDate: string | null };
export type CoordinationEvent = { label: string; occurredAt: string };
export function caregiverRecipients(value:unknown): CareRecipient[] {
  const result=new Map<string,CareRecipient>();
  for(const item of items(value,"subjects")){
    const row=record(item);
    if(row.relationshipType !== "caregiver-delegation" || typeof row.subjectRef!=="string" || !uuid.test(row.subjectRef)) continue;
    if (row.expiryDate!==null && row.expiryDate!==undefined && (typeof row.expiryDate!=="string" || !Number.isFinite(Date.parse(row.expiryDate)))) continue;
    result.set(row.subjectRef,{subjectRef:row.subjectRef,expiryDate:typeof row.expiryDate==="string"?row.expiryDate:null});
  }
  return [...result.values()];
}
const labels:Record<string,string>={
 "appointment-booked":"Appointment booked","appointment-cancelled":"Appointment cancelled",
 "appointment-rescheduled":"Appointment rescheduled","appointment-status-changed":"Appointment status updated"
};
export function appointmentCoordinationEvents(value:unknown):CoordinationEvent[]{
  return items(value,"entries").flatMap(item=>{
    const row=record(item);
    if(row.resourceDomain!=="appointment" || typeof row.entryType!=="string" || !Object.hasOwn(labels,row.entryType) ||
      typeof row.occurredAt!=="string" || !Number.isFinite(Date.parse(row.occurredAt)))return [];
    return [{label:labels[row.entryType]!,occurredAt:row.occurredAt}];
  });
}

const coordinationTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Lagos", year: "numeric", month: "short", day: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});
export function formatCoordinationTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Time unavailable";
  return coordinationTime.format(date) + " WAT";
}
