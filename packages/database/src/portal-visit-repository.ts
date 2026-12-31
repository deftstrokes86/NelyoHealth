import type { ClientBase } from "pg";

type Scope = { organizationRef: string; personRef: string };
type AppointmentScope = Scope & { appointmentId: string };
type ScheduleRow = {
  appointment_id: string;
  scheduled_start: Date;
  scheduled_end: Date;
  status: string;
  visit_status: string | null;
  patient_summary?: string | null;
  next_steps?: string | null;
};
const appointmentColumns =
  "a.appointment_id, a.scheduled_start, a.scheduled_end, a.status, c.status AS visit_status";
const joinVisit = `
  LEFT JOIN nelyo_consultation.portal_visit pv ON pv.appointment_ref=a.appointment_id
  LEFT JOIN nelyo_consultation.consultation c ON c.consultation_id=pv.consultation_ref
    AND c.appointment_ref=a.appointment_id AND c.patient_ref=a.patient_ref
    AND c.organization_ref=a.organization_ref AND c.clinician_ref=a.clinician_ref`;

export async function listPortalSlots(client: ClientBase, organizationRef: string) {
  const { rows } = await client.query<{ slot_id: string; start_at: Date; end_at: Date }>(
    `SELECT slot_id,start_at,end_at FROM nelyo_appointment.availability_slot
    WHERE organization_ref=$1 AND status='open' AND start_at>NOW()
    ORDER BY start_at,slot_id LIMIT 25`,
    [organizationRef]
  );
  return rows.map((r) => ({
    slotId: r.slot_id,
    startsAt: r.start_at.toISOString(),
    endsAt: r.end_at.toISOString(),
    timeZone: "Africa/Lagos"
  }));
}

export async function listPatientPortalVisits(client: ClientBase, scope: Scope) {
  const { rows } = await client.query<ScheduleRow>(
    `SELECT ${appointmentColumns},r.patient_summary,r.next_steps FROM nelyo_appointment.appointment a ${joinVisit}
    LEFT JOIN LATERAL (SELECT patient_summary,next_steps FROM nelyo_consultation.portal_visit_release_versions
      WHERE consultation_ref=c.consultation_id ORDER BY version DESC LIMIT 1) r
      ON c.status='completed' AND a.status='completed'
    WHERE a.organization_ref=$1 AND a.patient_ref=$2
    ORDER BY a.scheduled_start DESC,a.appointment_id LIMIT 100`,
    [scope.organizationRef, scope.personRef]
  );
  return rows.map((r) => ({
    appointmentId: r.appointment_id,
    startsAt: r.scheduled_start.toISOString(),
    endsAt: r.scheduled_end.toISOString(),
    timeZone: "Africa/Lagos",
    status: r.status,
    ...(r.patient_summary && r.next_steps
      ? { visitStatus: "released", patientSummary: r.patient_summary, nextSteps: r.next_steps }
      : {})
  }));
}

export async function listClinicianPortalVisits(client: ClientBase, scope: Scope) {
  const { rows } = await client.query<ScheduleRow>(
    `SELECT ${appointmentColumns} FROM nelyo_appointment.appointment a ${joinVisit}
    WHERE a.organization_ref=$1 AND a.clinician_ref=$2
    ORDER BY a.scheduled_start DESC,a.appointment_id LIMIT 100`,
    [scope.organizationRef, scope.personRef]
  );
  return rows.map((r) => ({
    appointmentId: r.appointment_id,
    startsAt: r.scheduled_start.toISOString(),
    endsAt: r.scheduled_end.toISOString(),
    timeZone: "Africa/Lagos",
    status: r.status,
    visitStatus: r.visit_status
  }));
}

export async function findClinicianPortalAppointment(
  client: ClientBase,
  scope: AppointmentScope,
  lock = false
) {
  const { rows } = await client.query<{
    patient_ref: string;
    scheduled_start: Date;
    status: string;
  }>(
    `SELECT patient_ref,scheduled_start,status FROM nelyo_appointment.appointment
    WHERE organization_ref=$1 AND clinician_ref=$2 AND appointment_id=$3
    ${lock ? "FOR UPDATE" : ""}`,
    [scope.organizationRef, scope.personRef, scope.appointmentId]
  );
  return rows[0] ?? null;
}

export async function findPortalConsultation(client: ClientBase, appointmentRef: string) {
  const { rows } = await client.query<{ consultation_ref: string }>(
    "SELECT consultation_ref FROM nelyo_consultation.portal_visit WHERE appointment_ref=$1",
    [appointmentRef]
  );
  return rows[0]?.consultation_ref ?? null;
}

export async function linkPortalConsultation(
  client: ClientBase,
  appointmentRef: string,
  consultationRef: string
) {
  await client.query(
    "INSERT INTO nelyo_consultation.portal_visit (appointment_ref,consultation_ref) VALUES ($1,$2)",
    [appointmentRef, consultationRef]
  );
}

export async function signPortalVisitRelease(
  client: ClientBase,
  input: {
    consultationRef: string;
    accountRef: string;
    signedAt: string;
    patientSummary: string;
    nextSteps: string;
  }
) {
  await client.query(
    `INSERT INTO nelyo_consultation.portal_visit_release
      (consultation_ref,signed_by_account_ref,signed_at,patient_summary,next_steps)
      VALUES ($1,$2,$3,$4,$5)`,
    [input.consultationRef, input.accountRef, input.signedAt, input.patientSummary, input.nextSteps]
  );
}

export async function canUseLocalVideo(
  client: ClientBase,
  scope: AppointmentScope,
  side: "patient" | "clinician"
) {
  const column = side === "patient" ? "patient_ref" : "clinician_ref";
  const result = await client.query(
    `SELECT 1 FROM nelyo_appointment.appointment a
     JOIN nelyo_consultation.portal_visit p ON p.appointment_ref=a.appointment_id
     JOIN nelyo_consultation.consultation c ON c.consultation_id=p.consultation_ref
       AND c.appointment_ref=a.appointment_id AND c.patient_ref=a.patient_ref
       AND c.clinician_ref=a.clinician_ref AND c.organization_ref=a.organization_ref
     WHERE a.organization_ref=$1 AND a.${column}=$2 AND a.appointment_id=$3
       AND a.status='checked-in' AND c.status='in-progress'`,
    [scope.organizationRef, scope.personRef, scope.appointmentId]
  );
  return result.rowCount === 1;
}
