import { randomUUID } from "node:crypto";
import type { ClientBase, Pool, PoolClient } from "pg";
import { PgOutboxStore } from "./pg-outbox.js";
import { createDomainEventEnvelope, type DomainEventSafeContext } from "./transaction-outbox.js";
import {
  buildReferenceOnlyDeliveryMessage,
  DEFAULT_NOTIFICATION_RETRY_POLICY,
  insertQueuedNotification,
  loadNotification,
  markNotificationSent,
  recordNotificationDeliveryFailure
} from "./notification-repository.js";

const LOCAL_TYPES = ["synthetic-appointment-reminder", "synthetic-follow-up-ready"] as const;
type LocalKind = (typeof LOCAL_TYPES)[number];
type LocalScope = { tenant: string; simulation: "accept" | "reject" };
type DbScope = Pick<Pool["options"], "host" | "database" | "ssl">;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_BATCH = 100;

export function localSyntheticNotificationConfig(
  env: NodeJS.ProcessEnv,
  db: DbScope
): LocalScope | null {
  const tenant = env.NELYO_LOCAL_CARE_JOURNEY_TENANT;
  const simulation = env.NELYO_LOCAL_NOTIFICATION_SIMULATION ?? "accept";
  return env.NELYO_DEPLOYMENT_ENV === "local" &&
    env.NELYO_LOCAL_NOTIFICATIONS_ENABLED === "1" &&
    !env.RENDER &&
    [undefined, "127.0.0.1", "::1"].includes(env.HOST) &&
    db.host === "127.0.0.1" &&
    !db.ssl &&
    /^nelyohealth_synthetic_[a-z0-9_]+$/.test(db.database ?? "") &&
    tenant &&
    UUID.test(tenant) &&
    tenant !== env.NELYO_LOCAL_OPERATOR_TENANT &&
    (simulation === "accept" || simulation === "reject")
    ? { tenant, simulation }
    : null;
}

// Serialize all local notification scheduling, opt-outs and retry attempts for
// a configured tenant. This lane has NO network send, so no external call is
// performed while holding a DB transaction. The ordinary worker must not sweep
// these rows: its delivery port does not implement rehearsal consent checks.
async function tenantLock(client: ClientBase, tenant: string, wait: boolean) {
  const expression = "hashtextextended('local-synthetic-notifications:' || $1::text, 0)";
  if (wait) {
    await client.query("SELECT pg_advisory_xact_lock(" + expression + ")", [tenant]);
    return true;
  }
  const result = await client.query<{ locked: boolean }>(
    "SELECT pg_try_advisory_xact_lock(" + expression + ") AS locked",
    [tenant]
  );
  return result.rows[0]?.locked === true;
}

function safeContext(tag: string): DomainEventSafeContext {
  const requestId = randomUUID();
  return { requestId, correlationId: requestId, idempotencyKey: requestId, operationTag: tag };
}

async function withTransaction<T>(pool: Pool, operation: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
async function eligibleAccount(
  client: ClientBase,
  account: string,
  person: string,
  tenant: string,
  session: string
) {
  if (!UUID.test(account) || !UUID.test(person) || !UUID.test(session)) return false;
  const result = await client.query(
    `SELECT 1 FROM nelyo_identity.user_account a
       JOIN nelyo_tenancy.organization o ON o.id = $3 AND o.status = 'active'
       JOIN nelyo_identity.session s ON s.user_account_id=a.id AND s.id=$4
      WHERE a.id = $1 AND a.person_id = $2 AND a.status = 'active'
        AND a.patient_self_service AND a.email_activated_at IS NOT NULL AND a.identity_verified_at IS NOT NULL
        AND s.status='active' AND s.active_tenant_id IS NULL AND s.expires_at>NOW()
      FOR SHARE OF a,o,s`,
    [account, person, tenant, session]
  );
  return result.rowCount === 1;
}

export async function readLocalNotificationPreference(
  pool: Pool,
  account: string,
  person: string,
  session: string
): Promise<{ enabled: boolean } | null> {
  const scope = localSyntheticNotificationConfig(process.env, pool.options);
  if (!scope) return null;
  return withTransaction(pool, async (client) => {
    if (!(await eligibleAccount(client, account, person, scope.tenant, session))) return null;
    const result = await client.query<{ enabled: boolean }>(
      "SELECT enabled FROM nelyo_notification.synthetic_preference WHERE organization_ref=$1 AND account_ref=$2",
      [scope.tenant, account]
    );
    return { enabled: result.rows[0]?.enabled === true };
  });
}
export async function setLocalNotificationPreference(
  pool: Pool,
  account: string,
  person: string,
  session: string,
  enabled: boolean
): Promise<{ enabled: boolean } | null> {
  const scope = localSyntheticNotificationConfig(process.env, pool.options);
  if (!scope || typeof enabled !== "boolean") return null;
  return withTransaction(pool, async (client) => {
    await tenantLock(client, scope.tenant, true);
    if (!(await eligibleAccount(client, account, person, scope.tenant, session))) return null;
    const result = await client.query(
      `INSERT INTO nelyo_notification.synthetic_preference (organization_ref,account_ref,enabled)
       VALUES ($1,$2,$3)
       ON CONFLICT (organization_ref,account_ref) DO UPDATE SET enabled=EXCLUDED.enabled,updated_at=NOW()
       WHERE nelyo_notification.synthetic_preference.enabled IS DISTINCT FROM EXCLUDED.enabled
       RETURNING enabled`,
      [scope.tenant, account, enabled]
    );
    if (result.rowCount) {
      const outbox = new PgOutboxStore<Record<string, unknown>>(pool);
      await outbox.insertPending(
        client,
        createDomainEventEnvelope({
          eventType: "NotificationPreferenceChanged",
          aggregateId: account,
          safeContext: safeContext("notification.synthetic.preference"),
          payload: {
            actorAccountRef: account,
            organizationRef: scope.tenant,
            enabled,
            synthetic: true
          }
        })
      );
    }
    return { enabled };
  });
}

// Select reference-only candidates using authoritative booking state, signed
// follow-up existence (never the signed text), current identity, current care
// consent, and the patient's independent notification opt-in.
const CANDIDATES_SQL = `
  SELECT ap.appointment_id, ap.patient_ref, a.id AS account_ref,
         candidate.kind, candidate.scheduled_start::text AS scheduled_start
    FROM nelyo_appointment.appointment ap
    JOIN nelyo_tenancy.organization o ON o.id=ap.organization_ref AND o.status='active'
    JOIN nelyo_identity.user_account a ON a.person_id=ap.patient_ref
      AND a.status='active' AND a.patient_self_service
      AND a.email_activated_at IS NOT NULL AND a.identity_verified_at IS NOT NULL
    JOIN nelyo_notification.synthetic_preference p ON p.organization_ref=ap.organization_ref
      AND p.account_ref=a.id AND p.enabled
    JOIN nelyo_consent.consent_record cr ON cr.patient_ref=ap.patient_ref
      AND cr.organization_ref=ap.organization_ref
    JOIN nelyo_consent.consent_version v ON v.consent_id=cr.consent_id
      AND v.version=cr.current_version AND v.status='granted'
      AND v.revoked_at IS NULL AND v.superseded_by_version IS NULL AND v.effective_date<=$2::timestamptz
      AND (v.expiry_date IS NULL OR v.expiry_date>$2::timestamptz)
    CROSS JOIN LATERAL (
      SELECT 'synthetic-appointment-reminder'::text AS kind, ap.scheduled_start AS scheduled_start
        WHERE ap.status='confirmed' AND ap.scheduled_start>$2::timestamptz
          AND ap.scheduled_start<=$2::timestamptz+INTERVAL '24 hours'
      UNION ALL
      SELECT 'synthetic-follow-up-ready'::text, NULL::timestamptz
        WHERE ap.status='completed' AND EXISTS (
          SELECT 1 FROM nelyo_consultation.portal_visit pv
          JOIN nelyo_consultation.consultation c ON c.consultation_id=pv.consultation_ref
            AND c.appointment_ref=ap.appointment_id AND c.patient_ref=ap.patient_ref
            AND c.clinician_ref=ap.clinician_ref AND c.organization_ref=ap.organization_ref
            AND c.status='completed'
          JOIN nelyo_consultation.portal_visit_release rel ON rel.consultation_ref=pv.consultation_ref
          WHERE pv.appointment_ref=ap.appointment_id
            AND rel.signed_at<=$2::timestamptz
            AND rel.signed_at>=$2::timestamptz-INTERVAL '7 days'
        )
    ) candidate
    WHERE ap.organization_ref=$1
`;
interface Candidate {
  appointment_id: string;
  patient_ref: string;
  account_ref: string;
  kind: LocalKind;
  scheduled_start: string | null;
}
export interface LocalNotificationSweepResult {
  queued: number;
  sent: number;
  failed: number;
  deadLettered: number;
  suppressed: number;
  busy: boolean;
}

/**
 * Rehearsal worker tick. The only "delivery" here is a deterministic local
 * receipt or deliberate simulated rejection, with stable provider-idempotency
 * derivation from the EXISTING notification delivery contract. No destination
 * resolution, provider SDK, fetch, send, message body or live key exists.
 *
 * A signed follow-up alert means only "a follow-up is available in your
 * account", not clinical information or professional advice. This routine
 * cannot release a visit, change consent, book a slot or approve identity.
 */
export async function runLocalSyntheticNotificationSweep(
  pool: Pool,
  options: {
    now?: Date;
    authorize?: (client: ClientBase) => Promise<boolean>;
    actorAccountRef?: string;
  } = {}
): Promise<LocalNotificationSweepResult | null> {
  const scope = localSyntheticNotificationConfig(process.env, pool.options);
  if (!scope) return null;
  const now = (options.now ?? new Date()).toISOString();
  return withTransaction(pool, async (client) => {
    if (options.authorize && !(await options.authorize(client))) return null;
    const stats: LocalNotificationSweepResult = {
      queued: 0,
      sent: 0,
      failed: 0,
      deadLettered: 0,
      suppressed: 0,
      busy: false
    };
    if (!(await tenantLock(client, scope.tenant, false))) {
      stats.busy = true;
      return stats;
    }
    const outbox = new PgOutboxStore<Record<string, unknown>>(pool);
    const context = safeContext("notification.synthetic.sweep");

    const candidates = await client.query<Candidate>(
      `WITH due AS (${CANDIDATES_SQL})
       SELECT d.* FROM due d
       WHERE NOT EXISTS (
         SELECT 1 FROM nelyo_notification.synthetic_occurrence e
          WHERE e.organization_ref=$1 AND e.appointment_ref=d.appointment_id
            AND e.account_ref=d.account_ref AND e.kind=d.kind
            AND e.scheduled_start IS NOT DISTINCT FROM d.scheduled_start::timestamptz
       ) ORDER BY d.appointment_id,d.kind LIMIT $3`,
      [scope.tenant, now, MAX_BATCH]
    );
    for (const candidate of candidates.rows) {
      const occurrenceId = randomUUID();
      const notificationId = randomUUID();
      const inserted = await client.query(
        `INSERT INTO nelyo_notification.synthetic_occurrence
           (occurrence_id,notification_id,organization_ref,appointment_ref,account_ref,kind,scheduled_start,created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING occurrence_id`,
        [
          occurrenceId,
          notificationId,
          scope.tenant,
          candidate.appointment_id,
          candidate.account_ref,
          candidate.kind,
          candidate.scheduled_start,
          now
        ]
      );
      if (!inserted.rowCount) continue;
      const queued = await insertQueuedNotification(client, {
        notificationId,
        eventRef: occurrenceId,
        notificationType: candidate.kind,
        recipientActorRef: candidate.account_ref,
        patientRef: candidate.patient_ref,
        organizationRef: scope.tenant,
        targetRef: candidate.appointment_id,
        channel: "email", // reference-only rehearsal category; NO email leaves this process
        templateId:
          candidate.kind === "synthetic-appointment-reminder"
            ? "synthetic.appointment.reminder"
            : "synthetic.followup.ready",
        createdAt: now
      });
      if (!queued) throw new Error("local notification ledger/queue conflict");
      await outbox.insertPending(
        client,
        createDomainEventEnvelope({
          eventId: occurrenceId,
          eventType: "NotificationQueued",
          aggregateId: notificationId,
          safeContext: context,
          payload: {
            notificationRef: notificationId,
            organizationRef: scope.tenant,
            notificationType: candidate.kind,
            synthetic: true
          },
          createdAt: now
        })
      );
      stats.queued++;
    }

    // Read every eligible in-flight row. If eligibility disappeared (withdrawal,
    // opt-out, inactive account, appointment cancellation/reschedule, expiry),
    // suppress even before its next retry is due. Note: matching the entry's
    // stable occurrence time prevents an old reminder retry after rescheduling.
    const due = await client.query<{
      notification_id: string;
      appointment_ref: string;
      account_ref: string;
      kind: LocalKind;
      scheduled_start: string | null;
      eligible: boolean;
    }>(
      `WITH current_due AS (${CANDIDATES_SQL})
       SELECT n.notification_id, e.appointment_ref, e.account_ref, e.kind,
          e.scheduled_start::text AS scheduled_start,
          EXISTS (SELECT 1 FROM current_due d WHERE d.appointment_id=e.appointment_ref
            AND d.account_ref=e.account_ref AND d.kind=e.kind
            AND d.scheduled_start::timestamptz IS NOT DISTINCT FROM e.scheduled_start) AS eligible
       FROM nelyo_notification.synthetic_occurrence e
       JOIN nelyo_notification.notification n ON n.notification_id=e.notification_id
         AND n.event_ref=e.occurrence_id AND n.organization_ref=e.organization_ref
         AND n.target_ref=e.appointment_ref AND n.recipient_actor_ref=e.account_ref
         AND n.notification_type=e.kind
       WHERE e.organization_ref=$1 AND e.suppressed_at IS NULL
         AND n.status IN ('queued','failed')
         AND (n.status='queued' OR n.next_attempt_at IS NULL OR n.next_attempt_at<=$2::timestamptz
           OR NOT EXISTS (SELECT 1 FROM current_due d WHERE d.appointment_id=e.appointment_ref
              AND d.account_ref=e.account_ref AND d.kind=e.kind
              AND d.scheduled_start::timestamptz IS NOT DISTINCT FROM e.scheduled_start))
       ORDER BY e.created_at,e.notification_id LIMIT $3`,
      [scope.tenant, now, MAX_BATCH]
    );
    for (const entry of due.rows) {
      const notice = await loadNotification(client, entry.notification_id);
      if (
        !notice ||
        notice.organizationRef !== scope.tenant ||
        !LOCAL_TYPES.includes(notice.notificationType as LocalKind)
      ) {
        throw new Error("local notification scope mismatch");
      }
      // Lock the current authoritative rows and recheck immediately before the
      // simulated delivery. A concurrent appointment or consent change either
      // commits before this check (suppress) or after this transaction.
      const recheck = await client.query(
        CANDIDATES_SQL +
          `
          AND ap.appointment_id=$3 AND a.id=$4 AND candidate.kind=$5
          AND candidate.scheduled_start IS NOT DISTINCT FROM $6::timestamptz
          FOR SHARE OF ap,a,o,v,cr,p`,
        [
          scope.tenant,
          now,
          entry.appointment_ref,
          entry.account_ref,
          entry.kind,
          entry.scheduled_start
        ]
      );
      let eventType: string;
      if (!recheck.rowCount) {
        // Remove only unsent rehearsal queue rows, never clinical or sent rows.
        // Keep the durable suppression ledger + reference-only audit event.
        await client.query(
          "UPDATE nelyo_notification.synthetic_occurrence SET suppressed_at=$2 WHERE notification_id=$1 AND organization_ref=$3",
          [notice.notificationId, now, scope.tenant]
        );
        await client.query(
          "DELETE FROM nelyo_notification.notification WHERE notification_id=$1 AND organization_ref=$2 AND notification_type=$3 AND status IN ('queued','failed')",
          [notice.notificationId, scope.tenant, notice.notificationType]
        );
        eventType = "NotificationDeliverySuppressed";
        stats.suppressed++;
      } else if (scope.simulation === "accept") {
        const message = buildReferenceOnlyDeliveryMessage(notice, context);
        await markNotificationSent(client, {
          notificationId: notice.notificationId,
          providerMessageRef: "local-synthetic-" + message.safeContext.idempotencyKey,
          dispatchedAt: now,
          updatedAt: now
        });
        eventType = "NotificationSent";
        stats.sent++;
      } else {
        const result = await recordNotificationDeliveryFailure(client, {
          notificationId: notice.notificationId,
          failureReasonCode: "synthetic-delivery-rejected",
          now,
          retryPolicy: DEFAULT_NOTIFICATION_RETRY_POLICY
        });
        if (result.status === "dead-lettered") {
          eventType = "NotificationDeadLettered";
          stats.deadLettered++;
        } else {
          eventType = "NotificationFailed";
          stats.failed++;
        }
      }
      await outbox.insertPending(
        client,
        createDomainEventEnvelope({
          eventType,
          aggregateId: notice.notificationId,
          safeContext: context,
          payload: {
            notificationRef: notice.notificationId,
            organizationRef: scope.tenant,
            notificationType: notice.notificationType,
            synthetic: true
          },
          createdAt: now
        })
      );
    }

    if (
      options.actorAccountRef ||
      stats.queued + stats.sent + stats.failed + stats.deadLettered + stats.suppressed > 0
    ) {
      await outbox.insertPending(
        client,
        createDomainEventEnvelope({
          eventType: "NotificationSyntheticSweep",
          aggregateId: scope.tenant,
          safeContext: context,
          payload: {
            organizationRef: scope.tenant,
            synthetic: true,
            actorAccountRef: options.actorAccountRef ?? null,
            ...stats
          },
          createdAt: now
        })
      );
    }
    return stats;
  });
}

/** Operator dashboard aggregate only; no account, appointment, clinical or provider references. */
export async function readLocalNotificationMonitor(
  pool: Pool,
  authorize?: (client: ClientBase) => Promise<boolean>
) {
  const scope = localSyntheticNotificationConfig(process.env, pool.options);
  if (!scope) return null;
  return withTransaction(pool, async (client) => {
    if (authorize && !(await authorize(client))) return null;
    const result = await client.query<{
      queued: number;
      sent: number;
      failed: number;
      deadLettered: number;
      retryDue: number;
      suppressed: number;
      retainedOccurrences: number;
    }>(
      `SELECT COUNT(*) FILTER (WHERE n.status='queued')::int AS queued,
        COUNT(*) FILTER (WHERE n.status='sent')::int AS sent,
        COUNT(*) FILTER (WHERE n.status='failed')::int AS failed,
        COUNT(*) FILTER (WHERE n.status='dead-lettered')::int AS "deadLettered",
        COUNT(*) FILTER (WHERE n.status='failed' AND (n.next_attempt_at IS NULL OR n.next_attempt_at<=NOW()))::int AS "retryDue",
        COUNT(*) FILTER (WHERE e.suppressed_at IS NOT NULL)::int AS suppressed,
        COUNT(*)::int AS "retainedOccurrences"
     FROM nelyo_notification.synthetic_occurrence e
     LEFT JOIN nelyo_notification.notification n ON n.notification_id=e.notification_id
       AND n.event_ref=e.occurrence_id AND n.organization_ref=e.organization_ref
       AND n.target_ref=e.appointment_ref AND n.recipient_actor_ref=e.account_ref
       AND n.notification_type=e.kind
     WHERE e.organization_ref=$1`,
      [scope.tenant]
    );
    return { mode: "local-synthetic" as const, ...result.rows[0] };
  });
}
