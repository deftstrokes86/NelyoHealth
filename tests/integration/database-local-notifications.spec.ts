import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDatabasePool } from "../../packages/database/src/index.js";
import {
  localSyntheticNotificationConfig,
  readLocalNotificationMonitor,
  readLocalNotificationPreference,
  runLocalSyntheticNotificationSweep,
  setLocalNotificationPreference
} from "../../packages/database/src/local-synthetic-notifications.js";
import {
  deriveProviderIdempotencyKey,
  insertQueuedNotification,
  listDueNotificationDeliveries,
  listNotificationsForRecipient
} from "../../packages/database/src/notification-repository.js";

const baseline = {
  NODE_ENV: "test" as const,
  NELYO_DEPLOYMENT_ENV: "local",
  NELYO_LOCAL_NOTIFICATIONS_ENABLED: "1",
  NELYO_LOCAL_CARE_JOURNEY_TENANT: "c15ac3fe-9c49-4b32-8cd0-f5714c087aae"
};
const db = { host: "127.0.0.1", database: "nelyohealth_synthetic_notifications", ssl: false };
describe("local notification fails-closed boundary", () => {
  it("requires explicit local, matching database, loopback, feature flag, and synthetic simulation", () => {
    expect(localSyntheticNotificationConfig(baseline, db)).toMatchObject({ simulation: "accept" });
    for (const env of [
      { ...baseline, NELYO_DEPLOYMENT_ENV: "staging" },
      { ...baseline, NELYO_LOCAL_NOTIFICATIONS_ENABLED: "0" },
      { ...baseline, NELYO_LOCAL_NOTIFICATION_SIMULATION: "live" },
      { ...baseline, NELYO_LOCAL_CARE_JOURNEY_TENANT: "invalid" },
      { ...baseline, HOST: "0.0.0.0" },
      { ...baseline, RENDER: "true" },
      { ...baseline, NELYO_LOCAL_OPERATOR_TENANT: baseline.NELYO_LOCAL_CARE_JOURNEY_TENANT }
    ])
      expect(localSyntheticNotificationConfig(env, db)).toBeNull();
    for (const config of [
      { ...db, host: "example.invalid" },
      { ...db, database: "nelyohealth_live" },
      { ...db, ssl: true }
    ])
      expect(localSyntheticNotificationConfig(baseline, config)).toBeNull();
  });
});

// This test writes an immutable signed follow-up fixture, so opt into it only
// on the separate disposable synthetic DB provisioned by this rehearsal runner.
const shouldRun = process.env.NELYO_RUN_LOCAL_NOTIFICATIONS_INTEGRATION === "1";
describe.skipIf(!shouldRun)("local notification scheduler + retry + preference + monitor", () => {
  const pool = createDatabasePool();
  const tenant = randomUUID();
  const otherTenant = randomUUID();
  const now = new Date();
  const relative = (seconds: number) => new Date(now.getTime() + seconds * 1000);
  type Patient = { person: string; account: string; session: string };
  let optedIn: Patient;
  let other: Patient;
  let withdraw: Patient;
  let missingConsent: Patient;
  let revokeConsent: Patient;
  let reminder: string;
  let cancelBeforeRetry: string;
  let optedOutLater: string;
  let followup: string;
  let revokedLater: string;
  const clinicalSentinel = "FICTIONAL-CLINICAL-NOTE-DO-NOT-COPY";

  async function seedPatient(consent: boolean): Promise<Patient> {
    const person = randomUUID(),
      account = randomUUID(),
      session = randomUUID();
    await pool.query(
      "INSERT INTO nelyo_identity.person (id,display_name) VALUES($1,'Synthetic patient')",
      [person]
    );
    await pool.query(
      `INSERT INTO nelyo_identity.user_account
       (id,person_id,login_email,status,patient_self_service,email_activated_at,identity_verified_at)
       VALUES($1,$2,$3,'active',TRUE,NOW(),NOW())`,
      [account, person, account + "@example.invalid"]
    );
    await pool.query(
      "INSERT INTO nelyo_identity.session (id,user_account_id,status,expires_at) VALUES($1,$2,'active',NOW()+INTERVAL '2 hours')",
      [session, account]
    );
    if (consent) {
      const consentId = randomUUID();
      await pool.query(
        "INSERT INTO nelyo_consent.consent_record (consent_id,patient_ref,organization_ref,current_version) VALUES($1,$2,$3,1)",
        [consentId, person, tenant]
      );
      await pool.query(
        `INSERT INTO nelyo_consent.consent_version
          (consent_id,version,status,effective_date,created_at,created_by_actor_ref)
         VALUES($1,1,'granted',$2,$2,$3)`,
        [consentId, relative(-300).toISOString(), account]
      );
    }
    return { person, account, session };
  }
  async function seedAppointment(patient: Patient, status: string, seconds: number, org = tenant) {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO nelyo_appointment.appointment
        (appointment_id,patient_ref,clinician_ref,organization_ref,scheduled_start,scheduled_end,appointment_type,reason_for_visit,status)
       VALUES($1,$2,$3,$4,$5,$6,'general',$7,$8)`,
      [
        id,
        patient.person,
        randomUUID(),
        org,
        relative(seconds),
        relative(seconds + 900),
        clinicalSentinel,
        status
      ]
    );
    return id;
  }
  async function notificationRows() {
    return (
      await pool.query<{
        notification_id: string;
        target_ref: string;
        event_ref: string;
        recipient_actor_ref: string;
        notification_type: string;
        status: string;
        attempt_count: number;
        provider_message_ref: string | null;
        next_attempt_at: Date | null;
      }>(
        "SELECT n.* FROM nelyo_notification.notification n JOIN nelyo_notification.synthetic_occurrence s ON s.notification_id=n.notification_id WHERE s.organization_ref=$1",
        [tenant]
      )
    ).rows;
  }

  beforeAll(async () => {
    // Gate before touching fixture rows.
    if (
      process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
      !/^nelyohealth_synthetic_[a-z0-9_]+$/.test(pool.options.database ?? "") ||
      pool.options.host !== "127.0.0.1" ||
      pool.options.ssl ||
      process.env.RENDER
    )
      throw new Error("Local notification rehearsal requires a disposable loopback database.");
    vi.stubEnv("NELYO_LOCAL_NOTIFICATIONS_ENABLED", "1");
    vi.stubEnv("NELYO_LOCAL_CARE_JOURNEY_TENANT", tenant);
    vi.stubEnv("NELYO_LOCAL_NOTIFICATION_SIMULATION", "reject");
    for (const org of [tenant, otherTenant]) {
      await pool.query(
        "INSERT INTO nelyo_tenancy.organization (id,legal_name,display_name,status) VALUES($1,'Synthetic clinic','Synthetic clinic','active')",
        [org]
      );
    }
    optedIn = await seedPatient(true);
    other = await seedPatient(true);
    withdraw = await seedPatient(true);
    missingConsent = await seedPatient(false);
    revokeConsent = await seedPatient(true);
    expect(
      await readLocalNotificationPreference(pool, optedIn.account, optedIn.person, optedIn.session)
    ).toEqual({ enabled: false });
    expect(
      await setLocalNotificationPreference(pool, other.account, other.person, optedIn.session, true)
    ).toBeNull();
    expect(
      await setLocalNotificationPreference(
        pool,
        optedIn.account,
        other.person,
        optedIn.session,
        true
      )
    ).toBeNull();
    for (const p of [optedIn, withdraw, missingConsent, revokeConsent]) {
      expect(
        await setLocalNotificationPreference(pool, p.account, p.person, p.session, true)
      ).toEqual({ enabled: true });
    }
    reminder = await seedAppointment(optedIn, "confirmed", 600);
    cancelBeforeRetry = await seedAppointment(optedIn, "confirmed", 1_200);
    optedOutLater = await seedAppointment(withdraw, "confirmed", 1_800);
    revokedLater = await seedAppointment(revokeConsent, "confirmed", 2_800);
    await seedAppointment(optedIn, "cancelled", 500);
    await seedAppointment(optedIn, "confirmed", 90_000);
    await seedAppointment(optedIn, "confirmed", -100);
    await seedAppointment(other, "confirmed", 600);
    await seedAppointment(missingConsent, "confirmed", 600);
    await seedAppointment(optedIn, "confirmed", 600, otherTenant);
    await seedAppointment(optedIn, "completed", -1_000); // unsigned, must not notify
    followup = await seedAppointment(optedIn, "completed", -1_500);
    const consultation = randomUUID();
    const clinician = (
      await pool.query<{ clinician_ref: string }>(
        "SELECT clinician_ref FROM nelyo_appointment.appointment WHERE appointment_id=$1",
        [followup]
      )
    ).rows[0]!.clinician_ref;
    await pool.query(
      `INSERT INTO nelyo_consultation.consultation
       (consultation_id,appointment_ref,patient_ref,clinician_ref,organization_ref,modality,status,clinical_notes)
       VALUES($1,$2,$3,$4,$5,'phone','completed',$6)`,
      [consultation, followup, optedIn.person, clinician, tenant, clinicalSentinel]
    );
    await pool.query(
      "INSERT INTO nelyo_consultation.portal_visit (appointment_ref,consultation_ref) VALUES($1,$2)",
      [followup, consultation]
    );
    await pool.query(
      `INSERT INTO nelyo_consultation.portal_visit_release
       (consultation_ref,signed_by_account_ref,signed_at,patient_summary,next_steps)
       VALUES($1,$2,$3,$4,$4)`,
      [consultation, randomUUID(), relative(-20), clinicalSentinel]
    );
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await pool.end();
  });

  it("queues exactly current eligible reminders and signed release, with consent and opt-in", async () => {
    const result = await runLocalSyntheticNotificationSweep(pool, { now });
    expect(result).toMatchObject({ queued: 5, sent: 0, failed: 5, deadLettered: 0 });
    const rows = await notificationRows();
    expect(rows.map((r) => r.target_ref).sort()).toEqual(
      [reminder, cancelBeforeRetry, optedOutLater, revokedLater, followup].sort()
    );
    expect(rows.find((r) => r.target_ref === followup)?.notification_type).toBe(
      "synthetic-follow-up-ready"
    );
    expect(rows.find((r) => r.target_ref === reminder)?.recipient_actor_ref).toBe(optedIn.account);
    expect(rows.every((r) => r.status === "failed" && r.attempt_count === 1)).toBe(true);
    const duplicate = await runLocalSyntheticNotificationSweep(pool, { now: relative(1) });
    expect(duplicate).toMatchObject({ queued: 0, failed: 0, sent: 0 });
    const ordinary = randomUUID(),
      ordinaryEvent = randomUUID();
    const client = await pool.connect();
    try {
      await insertQueuedNotification(client, {
        notificationId: ordinary,
        eventRef: ordinaryEvent,
        notificationType: "appointment-booked",
        recipientActorRef: other.account,
        organizationRef: otherTenant,
        channel: "email",
        templateId: "notify.appointment.booked",
        createdAt: now.toISOString()
      });
      const due = await listDueNotificationDeliveries(client, { now: relative(31).toISOString() });
      expect(due.some((r) => r.notificationId === ordinary)).toBe(true);
      expect(due.some((r) => r.notificationType.startsWith("synthetic-"))).toBe(false);
    } finally {
      await client.query(
        "DELETE FROM nelyo_notification.notification WHERE notification_id=$1 AND event_ref=$2",
        [ordinary, ordinaryEvent]
      );
      client.release();
    }
  });

  it("suppresses opt-out and cancelled appointments before retry, then performs stable local acceptance", async () => {
    expect(
      await setLocalNotificationPreference(
        pool,
        withdraw.account,
        withdraw.person,
        withdraw.session,
        false
      )
    ).toEqual({ enabled: false });
    await pool.query(
      "UPDATE nelyo_appointment.appointment SET status='cancelled' WHERE appointment_id=$1",
      [cancelBeforeRetry]
    );
    await pool.query(
      "UPDATE nelyo_consent.consent_version v SET status='revoked',revoked_at=$3 FROM nelyo_consent.consent_record cr WHERE v.consent_id=cr.consent_id AND cr.patient_ref=$1 AND cr.organization_ref=$2",
      [revokeConsent.person, tenant, relative(1)]
    );
    const suppression = await runLocalSyntheticNotificationSweep(pool, { now: relative(2) });
    expect(suppression).toMatchObject({ suppressed: 3, queued: 0, sent: 0, failed: 0 });
    expect(
      await setLocalNotificationPreference(
        pool,
        withdraw.account,
        withdraw.person,
        withdraw.session,
        true
      )
    ).toEqual({ enabled: true });
    vi.stubEnv("NELYO_LOCAL_NOTIFICATION_SIMULATION", "accept");
    const accepted = await runLocalSyntheticNotificationSweep(pool, { now: relative(31) });
    expect(accepted).toMatchObject({ queued: 0, sent: 2, failed: 0 });
    const rows = await notificationRows();
    expect(rows).toHaveLength(2);
    expect(
      rows.every(
        (row) =>
          row.status === "sent" &&
          row.provider_message_ref ===
            "local-synthetic-" +
              deriveProviderIdempotencyKey({
                eventRef: row.event_ref,
                recipientActorRef: row.recipient_actor_ref,
                channel: "email"
              })
      )
    ).toBe(true);
    const client = await pool.connect();
    try {
      const inbox = await listNotificationsForRecipient(client, {
        recipientActorRef: optedIn.account
      });
      expect(inbox.filter((x) => x.notificationType.startsWith("synthetic-"))).toHaveLength(2);
      expect(
        (await listNotificationsForRecipient(client, { recipientActorRef: other.account })).filter(
          (x) => x.notificationType.startsWith("synthetic-")
        )
      ).toHaveLength(0);
    } finally {
      client.release();
    }
    expect(await readLocalNotificationMonitor(pool)).toMatchObject({
      queued: 0,
      failed: 0,
      sent: 2,
      suppressed: 3,
      retainedOccurrences: 5
    });
    const audit = await pool.query(
      "SELECT event_type,payload_json FROM nelyo_foundation.transactional_outbox WHERE payload_json->>'organizationRef'=$1",
      [tenant]
    );
    expect(audit.rows.some((row) => row.event_type === "NotificationSent")).toBe(true);
    expect(audit.rows.some((row) => row.event_type === "NotificationDeliverySuppressed")).toBe(
      true
    );
    expect(JSON.stringify(audit.rows)).not.toContain(clinicalSentinel);
  });

  it("denies unauthorized sweep/monitor callbacks and permits one new reminder after a reschedule", async () => {
    expect(await readLocalNotificationMonitor(pool, async () => false)).toBeNull();
    expect(
      await runLocalSyntheticNotificationSweep(pool, {
        now: relative(33),
        authorize: async () => false
      })
    ).toBeNull();
    await pool.query(
      "UPDATE nelyo_appointment.appointment SET scheduled_start=$2,scheduled_end=$3 WHERE appointment_id=$1",
      [reminder, relative(7200), relative(8100)]
    );
    const rescheduled = await runLocalSyntheticNotificationSweep(pool, { now: relative(33) });
    expect(rescheduled).toMatchObject({ queued: 1, sent: 1 });
    expect(await runLocalSyntheticNotificationSweep(pool, { now: relative(34) })).toMatchObject({
      queued: 0,
      sent: 0
    });
    const rows = (await notificationRows()).filter((row) => row.target_ref === reminder);
    expect(rows).toHaveLength(2);
    // Demonstrate the occurrence ledger prevents recreation after a terminal row
    // has been removed by retention.
    const latest = rows.find((row) => row.event_ref !== rows[0]!.event_ref)!;
    await pool.query(
      "DELETE FROM nelyo_notification.notification WHERE notification_id=$1 AND status='sent'",
      [latest.notification_id]
    );
    expect(await runLocalSyntheticNotificationSweep(pool, { now: relative(34) })).toMatchObject({
      queued: 0,
      sent: 0
    });
  });

  it("bounds retries, emits terminal alert, and prevents duplicate scheduler ticks", async () => {
    vi.stubEnv("NELYO_LOCAL_NOTIFICATION_SIMULATION", "reject");
    const terminal = await seedAppointment(optedIn, "confirmed", 20_000);
    const concurrent = await Promise.all([
      runLocalSyntheticNotificationSweep(pool, { now: relative(35) }),
      runLocalSyntheticNotificationSweep(pool, { now: relative(35) })
    ]);
    expect(concurrent.reduce((sum, next) => sum + (next?.queued ?? 0), 0)).toBe(1);
    for (const seconds of [66, 127, 248, 489, 1_000]) {
      await runLocalSyntheticNotificationSweep(pool, { now: relative(seconds) });
    }
    const row = (await notificationRows()).find((x) => x.target_ref === terminal);
    expect(row).toMatchObject({ status: "dead-lettered", attempt_count: 5 });
    expect(row?.next_attempt_at).toBeNull();
    expect(
      (
        await pool.query(
          "SELECT event_id FROM nelyo_foundation.transactional_outbox WHERE event_type='NotificationDeadLettered' AND aggregate_id=$1",
          [row!.notification_id]
        )
      ).rowCount
    ).toBe(1);
    expect(await readLocalNotificationMonitor(pool)).toMatchObject({ deadLettered: 1 });
    vi.stubEnv("NELYO_LOCAL_NOTIFICATIONS_ENABLED", "0");
    expect(await runLocalSyntheticNotificationSweep(pool)).toBeNull();
    expect(await readLocalNotificationMonitor(pool)).toBeNull();
  });
});
