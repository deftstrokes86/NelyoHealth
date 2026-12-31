import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand
} from "@nelyohealth/database";
import type { ActingContext } from "../acting-context-resolver.js";
import { isPatient, localReviewScope, localUuid } from "./synthetic-identity-rules.js";
import { nextReferralState, nextEscalationState, referralPriorities } from "./referral-rules.js";
import type {
  EscalationState,
  ReferralActor,
  ReferralPriority,
  ReferralState
} from "./referral-rules.js";

const object = (raw: unknown) =>
  raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
const uuid = (v: unknown): v is string => typeof v === "string" && localUuid.test(v);
const version = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v < 2147483647;
const reasons = ["follow-up-fixture", "in-person-review-fixture", "capability-fixture"];
type Result<T> = T | null | "invalid" | "conflict";
type ReferralRow = {
  id: string;
  source_tenant_id: string;
  appointment_id: string;
  consultation_id: string;
  patient_person_id: string;
  owner_account_id: string;
  facility_id: string;
  receiver_account_id: string;
  receiver_tenant_id: string;
  priority: ReferralPriority;
  reason: string;
  facility_name: string;
  capability: string;
  state: ReferralState;
  share_authorized: boolean;
  version: number;
  updated_at: Date;
};
type AcuteRow = {
  id: string;
  source_tenant_id: string;
  patient_person_id: string;
  owner_account_id: string;
  intake_id: string | null;
  intake_version: number | null;
  referral_id: string | null;
  severity: string;
  state: EscalationState;
  version: number;
  updated_at: Date;
};
const referralView = (r: ReferralRow, role: ReferralActor) => ({
  id: r.id,
  facility: r.facility_name,
  capability: r.capability,
  priority: r.priority,
  reason: r.reason,
  state: r.state,
  shareAuthorized: r.share_authorized,
  version: r.version,
  updatedAt: r.updated_at.toISOString(),
  role
});
const acuteView = (r: AcuteRow) => ({
  id: r.id,
  source: r.referral_id ? "referral" : "intake",
  severity: r.severity,
  state: r.state,
  version: r.version,
  updatedAt: r.updated_at.toISOString()
});
const directoryCols = "d.facility_id,d.display_name,d.capability";
const directoryJoin = `nelyo_foundation.synthetic_referral_directory d
 JOIN nelyo_tenancy.facility f ON f.id=d.facility_id AND f.organization_id=d.receiver_tenant_id
 JOIN nelyo_tenancy.organization o ON o.id=d.receiver_tenant_id
 JOIN nelyo_identity.user_account a ON a.id=d.receiver_account_id
 JOIN nelyo_tenancy.organization_membership m ON m.person_id=a.person_id AND m.organization_id=o.id
 JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=o.id AND (r.facility_id IS NULL OR r.facility_id=f.id)
 JOIN nelyo_foundation.synthetic_clinician_application app ON app.account_id=a.id AND app.tenant_id=o.id AND app.person_id=a.person_id AND app.membership_id=m.id AND app.role_assignment_id=r.id`;
const directoryActive = `d.enabled AND f.status='active' AND o.status='active' AND o.organization_type='hospital'
 AND a.status='active' AND a.login_email LIKE '%@example.invalid' AND m.status='active' AND r.status='active'
 AND r.role_code IN ('clinician','doctor') AND app.state='approved'`;

// No external messages, real clinical records, payment, clinical categorization, or clinical-rule approval.
export function createLocalReferralService(pool: Pool, env = process.env) {
  const scope = env.NELYO_LOCAL_REFERRALS === "1" ? localReviewScope(env, pool.options) : null;
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  async function withClient<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await pool.connect();
    try {
      return await fn(db);
    } finally {
      db.release();
    }
  }
  async function tx<T>(
    ctx: ActingContext,
    action: string,
    id: string,
    fn: (db: PoolClient) => Promise<Result<T>>
  ): Promise<Result<T>> {
    const key = randomUUID();
    try {
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        Result<T>
      >({
        ...deps,
        command: {
          name: "local-referral." + action,
          aggregateId: id,
          action,
          actor: {
            accountRef: ctx.identity.accountId,
            personaKind: ctx.workspace === "personal" ? "personal" : "staff",
            actorRole: ctx.persona.actorRole,
            tenantRef: ctx.activeTenantId
          },
          safeContext: {
            requestId: key,
            correlationId: key,
            idempotencyKey: key,
            operationTag: "local-referral." + action
          }
        },
        work: async ({ client }) => {
          const result = await fn(client);
          return {
            result,
            audit: {
              outcome:
                result === null
                  ? "denied"
                  : result === "conflict" || result === "invalid"
                    ? "noop"
                    : "committed"
            }
          };
        }
      });
      return result;
    } catch (error) {
      if ((error as { code?: string }).code === "23505") return "conflict";
      throw error;
    }
  }
  async function livePatient(db: PoolClient, ctx: ActingContext, lock = false) {
    if (!scope || !isPatient(ctx)) return false;
    return !!(
      await db.query(
        `SELECT s.id FROM nelyo_identity.session s
      JOIN nelyo_identity.user_account a ON a.id=s.user_account_id
      JOIN nelyo_patient.patient_profile p ON p.person_ref=a.person_id AND p.organization_ref=$4
      WHERE s.id=$1 AND a.id=$2 AND a.person_id=$3 AND s.status='active' AND s.expires_at>NOW()
      AND s.active_tenant_id IS NULL AND a.status='active' AND a.patient_self_service
      AND a.identity_verified_at IS NOT NULL AND a.login_email LIKE '%@example.invalid' AND p.status='active'
      ${lock ? "FOR SHARE OF s,a,p" : ""}`,
        [ctx.sessionId, ctx.identity.accountId, ctx.identity.personId, scope.tenant]
      )
    ).rowCount;
  }
  async function liveClinician(
    db: PoolClient,
    ctx: ActingContext,
    tenant: string,
    facility: string | null = null,
    lock = false
  ) {
    if (
      !scope ||
      ctx.sessionStatus !== "active" ||
      ctx.workspace !== "organization" ||
      !ctx.activeTenantValid ||
      ctx.activeTenantId !== tenant ||
      ctx.authLevel !== "elevated" ||
      !ctx.persona.actorRoles.includes("clinician")
    )
      return false;
    return !!(
      await db.query(
        `SELECT s.id FROM nelyo_identity.session s
      JOIN nelyo_identity.user_account a ON a.id=s.user_account_id
      JOIN nelyo_tenancy.organization o ON o.id=s.active_tenant_id
      JOIN nelyo_tenancy.organization_membership m ON m.organization_id=o.id AND m.person_id=a.person_id
      JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=o.id
      JOIN nelyo_foundation.synthetic_clinician_application app ON app.account_id=a.id AND app.tenant_id=o.id
        AND app.person_id=a.person_id AND app.membership_id=m.id AND app.role_assignment_id=r.id
      WHERE s.id=$1 AND a.id=$2 AND a.person_id=$3 AND o.id=$4 AND s.status='active' AND s.auth_level='elevated' AND s.expires_at>NOW()
      AND a.status='active' AND a.login_email LIKE '%@example.invalid' AND o.status='active'
      AND o.organization_type='hospital' AND m.status='active' AND r.status='active' AND r.role_code IN('clinician','doctor')
      AND (($5::uuid IS NULL AND r.facility_id IS NULL) OR ($5::uuid IS NOT NULL AND (r.facility_id IS NULL OR r.facility_id=$5)))
      AND app.state='approved' ${lock ? "FOR SHARE OF s,a,o,m,r,app" : ""}`,
        [ctx.sessionId, ctx.identity.accountId, ctx.identity.personId, tenant, facility]
      )
    ).rowCount;
  }
  async function selectedDirectory(db: PoolClient, r: ReferralRow, lock = false) {
    return !!(
      await db.query(
        `SELECT d.facility_id FROM ${directoryJoin}
      WHERE d.source_tenant_id=$1 AND d.facility_id=$2 AND d.receiver_account_id=$3 AND d.receiver_tenant_id=$4
      AND ${directoryActive} ${lock ? "FOR SHARE OF d,f,o,a,m,r,app" : ""}`,
        [r.source_tenant_id, r.facility_id, r.receiver_account_id, r.receiver_tenant_id]
      )
    ).rowCount;
  }
  async function referralActor(
    db: PoolClient,
    ctx: ActingContext,
    r: ReferralRow,
    lock = false
  ): Promise<ReferralActor | null> {
    if (!scope || r.source_tenant_id !== scope.tenant) return null;
    if (ctx.identity.personId === r.patient_person_id && (await livePatient(db, ctx, lock)))
      return "patient";
    if (
      ctx.identity.accountId === r.owner_account_id &&
      (await liveClinician(db, ctx, scope.tenant, null, lock))
    )
      return "owner";
    if (
      r.share_authorized &&
      ctx.identity.accountId === r.receiver_account_id &&
      (await liveClinician(db, ctx, r.receiver_tenant_id, r.facility_id, lock)) &&
      (await selectedDirectory(db, r, lock))
    )
      return "receiver";
    return null;
  }
  async function history(db: PoolClient, r: ReferralRow, ctx: ActingContext, action: string) {
    await db.query(
      "INSERT INTO nelyo_foundation.synthetic_referral_history(referral_id,version,actor_account_id,action,state) VALUES($1,$2,$3,$4,$5)",
      [r.id, r.version, ctx.identity.accountId, action, r.state]
    );
  }
  async function acuteHistory(db: PoolClient, row: AcuteRow, ctx: ActingContext, action: string) {
    await db.query(
      "INSERT INTO nelyo_foundation.synthetic_acute_escalation_history(escalation_id,version,actor_account_id,action,state) VALUES($1,$2,$3,$4,$5)",
      [row.id, row.version, ctx.identity.accountId, action, row.state]
    );
  }
  async function referralEscalation(db: PoolClient, r: ReferralRow, ctx: ActingContext) {
    const created = (
      await db.query<AcuteRow>(
        `INSERT INTO nelyo_foundation.synthetic_acute_escalation(source_tenant_id,patient_person_id,owner_account_id,referral_id,severity,state)
      VALUES($1,$2,$3,$4,$5,'open') ON CONFLICT(referral_id) DO NOTHING RETURNING *`,
        [
          r.source_tenant_id,
          r.patient_person_id,
          r.owner_account_id,
          r.id,
          r.priority === "emergency" ? "emergency-or-unsure" : "urgent"
        ]
      )
    ).rows[0];
    if (created) await acuteHistory(db, created, ctx, "open-referral");
  }
  return {
    async directory(ctx: ActingContext) {
      if (!scope) return null;
      return withClient(async (db) => {
        if (!(await liveClinician(db, ctx, scope.tenant))) return null;
        return (
          await db.query<{
            facility_id: string;
            display_name: string;
            capability: string;
          }>(
            `SELECT DISTINCT ${directoryCols} FROM ${directoryJoin} WHERE d.source_tenant_id=$1 AND ${directoryActive} ORDER BY d.display_name LIMIT 50`,
            [scope.tenant]
          )
        ).rows.map((r) => ({ id: r.facility_id, name: r.display_name, capability: r.capability }));
      });
    },
    async issue(ctx: ActingContext, appointmentId: string, raw: unknown) {
      if (!scope || !uuid(appointmentId)) return null;
      const b = object(raw);
      if (
        Object.keys(b).length !== 4 ||
        !uuid(b.facilityId) ||
        !referralPriorities.includes(b.priority as ReferralPriority) ||
        typeof b.reason !== "string" ||
        !reasons.includes(b.reason) ||
        b.approved !== true
      )
        return "invalid" as const;
      return tx(ctx, "issue", appointmentId, async (db) => {
        if (!(await liveClinician(db, ctx, scope.tenant, null, true))) return null;
        const visit = (
          await db.query<{ patient_ref: string; consultation_id: string }>(
            `SELECT a.patient_ref,c.consultation_id
          FROM nelyo_appointment.appointment a JOIN nelyo_consultation.portal_visit pv ON pv.appointment_ref=a.appointment_id
          JOIN nelyo_consultation.consultation c ON c.consultation_id=pv.consultation_ref AND c.appointment_ref=a.appointment_id
            AND c.patient_ref=a.patient_ref AND c.clinician_ref=a.clinician_ref AND c.organization_ref=a.organization_ref
          JOIN nelyo_patient.patient_profile p ON p.person_ref=a.patient_ref AND p.organization_ref=a.organization_ref
          JOIN nelyo_identity.user_account u ON u.person_id=a.patient_ref
          WHERE a.appointment_id=$1 AND a.organization_ref=$2 AND a.clinician_ref=$3 AND a.status='checked-in' AND c.status='in-progress'
          AND p.status='active' AND u.status='active' AND u.patient_self_service AND u.identity_verified_at IS NOT NULL
          AND u.login_email LIKE '%@example.invalid' FOR SHARE OF a,pv,c,p,u`,
            [appointmentId, scope.tenant, ctx.identity.personId]
          )
        ).rows[0];
        if (!visit) return null;
        const facility = (
          await db.query<{
            receiver_account_id: string;
            receiver_tenant_id: string;
            display_name: string;
            capability: string;
          }>(
            `SELECT d.receiver_account_id,d.receiver_tenant_id,d.display_name,d.capability FROM ${directoryJoin}
          WHERE d.source_tenant_id=$1 AND d.facility_id=$2 AND ${directoryActive} FOR SHARE OF d,f,o,a,m,r,app`,
            [scope.tenant, b.facilityId]
          )
        ).rows[0];
        if (!facility || facility.receiver_account_id === ctx.identity.accountId) return "conflict";
        const row = (
          await db.query<ReferralRow>(
            `INSERT INTO nelyo_foundation.synthetic_referral(source_tenant_id,appointment_id,consultation_id,patient_person_id,owner_account_id,facility_id,receiver_account_id,receiver_tenant_id,priority,reason,facility_name,capability,state)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'issued') RETURNING *`,
            [
              scope.tenant,
              appointmentId,
              visit.consultation_id,
              visit.patient_ref,
              ctx.identity.accountId,
              b.facilityId,
              facility.receiver_account_id,
              facility.receiver_tenant_id,
              b.priority,
              b.reason,
              facility.display_name,
              facility.capability
            ]
          )
        ).rows[0]!;
        await history(db, row, ctx, "issue");
        if (row.priority === "urgent" || row.priority === "emergency")
          await referralEscalation(db, row, ctx);
        return referralView(row, "owner");
      });
    },
    async list(ctx: ActingContext) {
      if (!scope) return null;
      return withClient(async (db) => {
        const personal = await livePatient(db, ctx);
        const staff =
          ctx.activeTenantId !== null && (await liveClinician(db, ctx, ctx.activeTenantId));
        // Facility-scoped receivers may have no tenant-wide role. Their exact row is checked below.
        const possibleFacilityReceiver =
          ctx.activeTenantId !== null &&
          ctx.activeTenantId !== scope.tenant &&
          ctx.workspace === "organization" &&
          ctx.authLevel === "elevated" &&
          ctx.activeTenantValid;
        if (!personal && !staff && !possibleFacilityReceiver) return null;
        const rows = (
          await db.query<ReferralRow>(
            `SELECT * FROM nelyo_foundation.synthetic_referral
         WHERE source_tenant_id=$1 AND ((patient_person_id=$2 AND $3::boolean) OR owner_account_id=$4 OR (receiver_account_id=$4 AND share_authorized))
         ORDER BY updated_at DESC LIMIT 100`,
            [scope.tenant, ctx.identity.personId, personal, ctx.identity.accountId]
          )
        ).rows;
        const output = [];
        for (const row of rows) {
          const role = await referralActor(db, ctx, row);
          if (role) output.push(referralView(row, role));
        }
        return output;
      });
    },
    async transition(ctx: ActingContext, id: string, raw: unknown) {
      if (!scope || !uuid(id)) return null;
      const b = object(raw);
      if (Object.keys(b).length !== 2 || typeof b.action !== "string" || !version(b.version))
        return "invalid" as const;
      return tx(ctx, "transition", id, async (db) => {
        const row = (
          await db.query<ReferralRow>(
            "SELECT * FROM nelyo_foundation.synthetic_referral WHERE id=$1 AND source_tenant_id=$2 FOR UPDATE",
            [id, scope.tenant]
          )
        ).rows[0];
        if (!row) return null;
        const role = await referralActor(db, ctx, row, true);
        if (!role) return null;
        const next = nextReferralState(row.state, b.action as string, role);
        if (
          !next ||
          row.version !== b.version ||
          (b.action === "withdraw-sharing" && !row.share_authorized)
        )
          return "conflict";
        if ((next === "sent" || next === "issued") && !(await selectedDirectory(db, row, true)))
          return "conflict";
        if (next === "closed") {
          const acute = (
            await db.query<AcuteRow>(
              "SELECT * FROM nelyo_foundation.synthetic_acute_escalation WHERE referral_id=$1 FOR SHARE",
              [id]
            )
          ).rows[0];
          if ((row.state === "escalated" && !acute) || (acute && acute.state !== "closed"))
            return "conflict";
        }
        const saved = (
          await db.query<ReferralRow>(
            `UPDATE nelyo_foundation.synthetic_referral SET state=$2,
          share_authorized=$3,version=version+1,updated_at=NOW() WHERE id=$1 RETURNING *`,
            [
              id,
              next,
              b.action !== "withdraw-sharing" && !["issued", "cancelled", "expired"].includes(next)
            ]
          )
        ).rows[0]!;
        await history(db, saved, ctx, b.action as string);
        if (next === "escalated") await referralEscalation(db, saved, ctx);
        return referralView(saved, role);
      });
    },
    async acuteQueue(ctx: ActingContext) {
      if (!scope) return null;
      return withClient(async (db) => {
        if (!(await liveClinician(db, ctx, scope.tenant))) return null;
        const pending = (
          await db.query<{
            intake_id: string;
            version: number;
            fixture_ref: string;
            urgency: string;
          }>(
            `SELECT i.intake_id,i.version,i.fixture_ref,i.urgency
          FROM nelyo_patient.synthetic_intake i WHERE i.tenant_id=$1 AND i.reviewer_id=$2 AND i.share_authorized
          AND i.urgency IN ('urgent','emergency-or-unsure') AND i.state IN('urgent-review','emergency-guidance','in-person-guidance')
          AND NOT EXISTS(SELECT 1 FROM nelyo_foundation.synthetic_acute_escalation e WHERE e.intake_id=i.intake_id AND e.intake_version=i.version)
          ORDER BY CASE WHEN i.urgency='emergency-or-unsure' THEN 0 ELSE 1 END,i.updated_at LIMIT 50`,
            [scope.tenant, ctx.identity.accountId]
          )
        ).rows;
        const rows = (
          await db.query<AcuteRow>(
            `SELECT e.* FROM nelyo_foundation.synthetic_acute_escalation e
          WHERE e.source_tenant_id=$1 AND e.owner_account_id=$2 AND (e.referral_id IS NOT NULL OR EXISTS(SELECT 1 FROM nelyo_patient.synthetic_intake i WHERE i.intake_id=e.intake_id AND i.share_authorized AND i.reviewer_id=e.owner_account_id AND i.tenant_id=e.source_tenant_id))
          ORDER BY CASE WHEN e.severity='emergency-or-unsure' THEN 0 ELSE 1 END,e.updated_at DESC LIMIT 100`,
            [scope.tenant, ctx.identity.accountId]
          )
        ).rows;
        return {
          pending: pending.map((r) => ({
            id: r.intake_id,
            version: r.version,
            fixtureRef: r.fixture_ref,
            urgency: r.urgency
          })),
          cases: rows.map(acuteView)
        };
      });
    },
    async openIntakeEscalation(ctx: ActingContext, id: string, raw: unknown) {
      if (!scope || !uuid(id)) return null;
      const b = object(raw);
      if (Object.keys(b).length !== 1 || !version(b.version)) return "invalid" as const;
      return tx(ctx, "open-acute", id, async (db) => {
        if (!(await liveClinician(db, ctx, scope.tenant, null, true))) return null;
        const row = (
          await db.query<{ person_id: string; urgency: string }>(
            `SELECT person_id,urgency FROM nelyo_patient.synthetic_intake
          WHERE intake_id=$1 AND tenant_id=$2 AND reviewer_id=$3 AND share_authorized AND version=$4
          AND urgency IN ('urgent','emergency-or-unsure') AND state IN ('urgent-review','emergency-guidance','in-person-guidance') FOR UPDATE`,
            [id, scope.tenant, ctx.identity.accountId, b.version]
          )
        ).rows[0];
        if (!row) return null;
        const created = (
          await db.query<AcuteRow>(
            `INSERT INTO nelyo_foundation.synthetic_acute_escalation(source_tenant_id,patient_person_id,owner_account_id,intake_id,intake_version,severity,state)
          VALUES($1,$2,$3,$4,$5,$6,'open') ON CONFLICT(intake_id,intake_version) DO NOTHING RETURNING *`,
            [scope.tenant, row.person_id, ctx.identity.accountId, id, b.version, row.urgency]
          )
        ).rows[0];
        if (!created) return "conflict";
        await acuteHistory(db, created, ctx, "open-intake");
        return acuteView(created);
      });
    },
    async advanceAcute(ctx: ActingContext, id: string, raw: unknown) {
      if (!scope || !uuid(id)) return null;
      const b = object(raw);
      if (Object.keys(b).length !== 2 || typeof b.action !== "string" || !version(b.version))
        return "invalid" as const;
      return tx(ctx, "acute-transition", id, async (db) => {
        if (!(await liveClinician(db, ctx, scope.tenant, null, true))) return null;
        const row = (
          await db.query<AcuteRow>(
            `SELECT * FROM nelyo_foundation.synthetic_acute_escalation
          WHERE id=$1 AND source_tenant_id=$2 AND owner_account_id=$3 FOR UPDATE`,
            [id, scope.tenant, ctx.identity.accountId]
          )
        ).rows[0];
        if (!row) return null;
        if (
          row.intake_id &&
          !(
            await db.query(
              "SELECT intake_id FROM nelyo_patient.synthetic_intake WHERE intake_id=$1 AND tenant_id=$2 AND reviewer_id=$3 AND share_authorized FOR SHARE",
              [row.intake_id, scope.tenant, ctx.identity.accountId]
            )
          ).rowCount
        )
          return null;
        const next = nextEscalationState(row.state, b.action as string, "owner");
        if (!next || row.version !== b.version) return "conflict";
        const saved = (
          await db.query<AcuteRow>(
            "UPDATE nelyo_foundation.synthetic_acute_escalation SET state=$2,version=version+1,updated_at=NOW() WHERE id=$1 RETURNING *",
            [id, next]
          )
        ).rows[0]!;
        await acuteHistory(db, saved, ctx, b.action as string);
        return acuteView(saved);
      });
    }
  };
}
