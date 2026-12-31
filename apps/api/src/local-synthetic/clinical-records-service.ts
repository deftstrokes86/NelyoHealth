import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  createDomainEventEnvelope,
  insertMessage,
  insertMessageThread,
  loadMessage,
  loadMessageThread,
  runTransactionalCommand,
  touchMessageThread
} from "@nelyohealth/database";
import type { ActingContext } from "../acting-context-resolver.js";
import { isPatient, localReviewScope, localUuid } from "./synthetic-identity-rules.js";

type Result<T> = T | null | "invalid" | "conflict";
type Side = "patient" | "clinician";
type Visit = {
  id: string;
  consultation: string;
  patient: string;
  clinician: string;
  signer: string;
  when: Date;
};
type Consent = { consent_id: string; current_version: number };
type Share = {
  version: number;
  authorized: boolean;
  consent_id: string;
  consent_version: number;
  created_at: Date;
};
const uuid = (v: unknown): v is string => typeof v === "string" && localUuid.test(v);
const version = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v < 2147483647;
const fixtureText = (v: unknown): v is string =>
  typeof v === "string" && /^SYN-[A-Z0-9 -]{1,240}$/.test(v) && v.trim() === v;
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const codes: Record<Side, readonly string[]> = {
  patient: ["question-fixture", "follow-up-fixture"],
  clinician: ["acknowledged-fixture", "follow-up-reviewed-fixture"]
};

const visitJoin = `FROM nelyo_appointment.appointment a
JOIN nelyo_consultation.portal_visit pv ON pv.appointment_ref=a.appointment_id
JOIN nelyo_consultation.consultation c ON c.consultation_id=pv.consultation_ref
 AND c.appointment_ref=a.appointment_id AND c.patient_ref=a.patient_ref
 AND c.organization_ref=a.organization_ref AND c.clinician_ref=a.clinician_ref
JOIN nelyo_consultation.portal_visit_release r ON r.consultation_ref=c.consultation_id
JOIN nelyo_identity.user_account signer ON signer.id=r.signed_by_account_ref AND signer.person_id=a.clinician_ref AND signer.login_email LIKE '%@example.invalid'
JOIN nelyo_patient.patient_profile p ON p.person_ref=a.patient_ref AND p.organization_ref=a.organization_ref AND p.status='active'
JOIN nelyo_identity.user_account patient_account ON patient_account.person_id=a.patient_ref AND patient_account.status='active' AND patient_account.patient_self_service AND patient_account.identity_verified_at IS NOT NULL AND patient_account.login_email LIKE '%@example.invalid'
WHERE a.organization_ref=$1 AND a.status='completed' AND c.status='completed'`;
const visitCols =
  "a.appointment_id AS id,c.consultation_id AS consultation,a.patient_ref AS patient,a.clinician_ref AS clinician,r.signed_by_account_ref AS signer,a.scheduled_start AS when";

// Local disposable rehearsal only. All identities, roles, exact visit ownership,
// consent epochs and permissions are reloaded under lock before a protected read
// or mutation. No payment, partner, storage download, or external message path.
export function createLocalClinicalRecordsService(pool: Pool, env = process.env) {
  const scope =
    env.NELYO_LOCAL_CLINICAL_RECORDS === "1" ? localReviewScope(env, pool.options) : null;
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  async function tx<T>(
    ctx: ActingContext,
    action: string,
    aggregate: string,
    work: (
      db: PoolClient,
      emit: (
        eventType: string,
        aggregateId: string,
        payload: Record<string, unknown>
      ) => Promise<void>
    ) => Promise<Result<T>>
  ): Promise<Result<T>> {
    if (!scope) return null;
    const key = randomUUID();
    const safeContext = {
      requestId: key,
      correlationId: key,
      idempotencyKey: key,
      operationTag: "local-clinical-record." + action
    };
    try {
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        Result<T>
      >({
        ...deps,
        command: {
          name: "local-clinical-record." + action,
          aggregateId: aggregate,
          action: "local-clinical-record." + action,
          actor: {
            accountRef: ctx.identity.accountId,
            personaKind: ctx.persona.kind,
            actorRole: ctx.persona.actorRole,
            tenantRef: ctx.activeTenantId
          },
          safeContext
        },
        work: async (c) => {
          const result = await work(c.client, (eventType, aggregateId, payload) =>
            c.enqueueDomainEvent(
              createDomainEventEnvelope({ eventType, aggregateId, safeContext, payload })
            )
          );
          return {
            result,
            audit: {
              outcome:
                result === null ? "denied" : typeof result === "string" ? "noop" : "committed"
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
  async function live(db: PoolClient, ctx: ActingContext, side: Side) {
    if (!scope || ctx.sessionStatus !== "active") return false;
    if (side === "patient") {
      if (!isPatient(ctx)) return false;
      return !!(
        await db.query(
          `SELECT 1 FROM nelyo_identity.session s
      JOIN nelyo_identity.user_account a ON a.id=s.user_account_id
      JOIN nelyo_patient.patient_profile p ON p.person_ref=a.person_id AND p.organization_ref=$4
      WHERE s.id=$1 AND a.id=$2 AND a.person_id=$3 AND s.status='active' AND s.expires_at>NOW()
      AND s.active_tenant_id IS NULL AND a.status='active' AND a.patient_self_service
      AND a.identity_verified_at IS NOT NULL AND a.login_email LIKE '%@example.invalid' AND p.status='active'
      FOR SHARE OF s,a,p`,
          [ctx.sessionId, ctx.identity.accountId, ctx.identity.personId, scope.tenant]
        )
      ).rowCount;
    }
    if (
      ctx.workspace !== "organization" ||
      !ctx.activeTenantValid ||
      ctx.activeTenantId !== scope.tenant ||
      ctx.authLevel !== "elevated" ||
      !ctx.persona.actorRoles.includes("clinician")
    )
      return false;
    return !!(
      await db.query(
        `SELECT 1 FROM nelyo_identity.session s
    JOIN nelyo_identity.user_account a ON a.id=s.user_account_id
    JOIN nelyo_tenancy.organization o ON o.id=s.active_tenant_id
    JOIN nelyo_tenancy.organization_membership m ON m.organization_id=o.id AND m.person_id=a.person_id
    JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=o.id
    JOIN nelyo_foundation.synthetic_clinician_application app ON app.account_id=a.id AND app.tenant_id=o.id
      AND app.person_id=a.person_id AND app.membership_id=m.id AND app.role_assignment_id=r.id
    WHERE s.id=$1 AND a.id=$2 AND a.person_id=$3 AND o.id=$4 AND s.status='active'
      AND s.auth_level='elevated' AND s.expires_at>NOW() AND a.status='active' AND a.login_email LIKE '%@example.invalid'
      AND o.status='active' AND o.organization_type='hospital' AND m.status='active' AND r.status='active'
      AND r.facility_id IS NULL AND r.role_code IN ('clinician','doctor') AND app.state='approved'
    FOR SHARE OF s,a,o,m,r,app`,
        [ctx.sessionId, ctx.identity.accountId, ctx.identity.personId, scope.tenant]
      )
    ).rowCount;
  }
  async function visits(db: PoolClient, ctx: ActingContext, side: Side, id?: string) {
    const match =
      side === "patient" ? "a.patient_ref=$2" : "a.clinician_ref=$2 AND r.signed_by_account_ref=$3";
    const args: unknown[] = [scope!.tenant, ctx.identity.personId];
    if (side === "clinician") args.push(ctx.identity.accountId);
    if (id) args.push(id);
    return (
      await db.query<Visit>(
        `SELECT ${visitCols} ${visitJoin} AND ${match}
      ${id ? `AND a.appointment_id=$${args.length}` : ""} ORDER BY a.scheduled_start DESC,a.appointment_id LIMIT 100 FOR UPDATE OF a,c FOR SHARE OF p,patient_account`,
        args
      )
    ).rows;
  }
  async function consent(db: PoolClient, visit: Visit): Promise<Consent | null> {
    return (
      (
        await db.query<Consent>(
          `SELECT cr.consent_id,cr.current_version
      FROM nelyo_consent.consent_record cr JOIN nelyo_consent.consent_version cv ON cv.consent_id=cr.consent_id AND cv.version=cr.current_version
      WHERE cr.patient_ref=$1 AND cr.organization_ref=$2 AND cv.status='granted'
        AND cv.effective_date<=NOW() AND (cv.expiry_date IS NULL OR cv.expiry_date>NOW())
        AND cv.revoked_at IS NULL AND cv.superseded_by_version IS NULL FOR SHARE OF cr,cv`,
          [visit.patient, scope!.tenant]
        )
      ).rows[0] ?? null
    );
  }
  async function shares(db: PoolClient, visit: Visit) {
    const history = (
      await db.query<Share>(
        "SELECT version,authorized,consent_id,consent_version,created_at FROM nelyo_consultation.synthetic_visit_share_history WHERE consultation_ref=$1 ORDER BY version",
        [visit.consultation]
      )
    ).rows;
    const latest = history.at(-1),
      base = await consent(db, visit);
    const sharing = !!(
      latest?.authorized &&
      base &&
      latest.consent_id === base.consent_id &&
      latest.consent_version === base.current_version
    );
    return { history, latest, base, sharing, shareVersion: latest?.version ?? 0 };
  }
  async function thread(db: PoolClient, visit: Visit) {
    const ref = (
      await db.query<{ thread_ref: string }>(
        "SELECT thread_ref FROM nelyo_consultation.synthetic_visit_message_thread WHERE consultation_ref=$1",
        [visit.consultation]
      )
    ).rows[0]?.thread_ref;
    if (!ref) return null;
    const item = await loadMessageThread(db, ref);
    return item?.patientRef === visit.patient && item.organizationRef === scope!.tenant
      ? item
      : null;
  }
  async function releases(db: PoolClient, visit: Visit) {
    const { rows } = await db.query<{
      version: number;
      patient_summary: string;
      next_steps: string;
      correction_reason: string | null;
      signed_at: Date;
    }>(
      "SELECT version,patient_summary,next_steps,correction_reason,signed_at FROM nelyo_consultation.portal_visit_release_versions WHERE consultation_ref=$1 ORDER BY version",
      [visit.consultation]
    );
    return rows.map((r) => ({
      version: r.version,
      summary: r.patient_summary,
      nextSteps: r.next_steps,
      reason: r.correction_reason,
      signedAt: r.signed_at.toISOString()
    }));
  }
  async function view(db: PoolClient, visit: Visit, share: Awaited<ReturnType<typeof shares>>) {
    const messages = (await thread(db, visit))?.messages ?? [];
    return {
      id: visit.id,
      visitDate: visit.when.toISOString(),
      shareVersion: share.shareVersion,
      sharing: share.sharing,
      shareHistory: share.history.map((h) => ({
        version: h.version,
        authorized: h.authorized,
        at: h.created_at.toISOString()
      })),
      releases: await releases(db, visit),
      messages: messages
        .filter(
          (m) =>
            (m.senderRole === "patient" || m.senderRole === "clinician") &&
            codes[m.senderRole].includes(m.body)
        )
        .map((m) => ({
          id: m.messageId,
          role: m.senderRole,
          code: m.body,
          recordedAt: m.sentAt,
          status: "recorded" as const
        }))
    };
  }
  async function recordMetadata(db: PoolClient, ctx: ActingContext) {
    const refs = [ctx.identity.personId, scope!.tenant];
    const recordEntries = (
      await db.query(
        `SELECT e.entry_id AS id,e.entry_type AS type,e.status,e.supersedes_entry_ref AS "supersedes",e.recorded_at AS "recordedAt"
      FROM nelyo_medical_record.medical_record_entry e JOIN nelyo_medical_record.medical_record r ON r.record_id=e.record_id
      WHERE r.patient_ref=$1 AND r.organization_ref=$2 ORDER BY e.recorded_at DESC,e.entry_id LIMIT 100`,
        refs
      )
    ).rows;
    const documents = (
      await db.query(
        `SELECT document_id AS id,document_type AS type,status,uploaded_at AS "recordedAt"
      FROM nelyo_document.document WHERE patient_ref=$1 AND organization_ref=$2 AND status='active' ORDER BY uploaded_at DESC,document_id LIMIT 100`,
        refs
      )
    ).rows;
    const diagnostics = (
      await db.query(
        `SELECT r.request_id AS id,r.test_code AS code,r.state,r.version,lr.request_version AS "releasedVersion",lr.result_value AS result,lr.released_at AS "releasedAt"
      FROM nelyo_marketplace.synthetic_diagnostic_request r
      JOIN LATERAL (SELECT request_version,result_value,released_at FROM nelyo_marketplace.synthetic_lab_result_release WHERE request_id=r.request_id ORDER BY request_version DESC LIMIT 1) lr ON TRUE
      WHERE r.patient_person_id=$1 AND r.care_tenant_id=$2 ORDER BY lr.released_at DESC,r.request_id LIMIT 100`,
        refs
      )
    ).rows;
    const referrals = (
      await db.query(
        `SELECT id,state,priority,version,updated_at AS "recordedAt"
      FROM nelyo_foundation.synthetic_referral WHERE patient_person_id=$1 AND source_tenant_id=$2 ORDER BY updated_at DESC,id LIMIT 100`,
        refs
      )
    ).rows;
    return { recordEntries, documents, diagnostics, referrals };
  }
  async function list(ctx: ActingContext, side: Side) {
    return tx(ctx, side + ".list", ctx.identity.personId, async (db) => {
      if (!(await live(db, ctx, side))) return null;
      const rows = await visits(db, ctx, side);
      const result = [];
      for (const row of rows) {
        const share = await shares(db, row);
        if (side === "clinician" && !share.sharing) continue;
        result.push(await view(db, row, share));
      }
      return side === "patient" ? { visits: result, ...(await recordMetadata(db, ctx)) } : result;
    });
  }
  async function command(ctx: ActingContext, side: Side, id: string, raw: unknown) {
    if (!uuid(id)) return "invalid";
    return tx(ctx, side + ".command", id, async (db, emit) => {
      if (!(await live(db, ctx, side))) return null;
      const visit = (await visits(db, ctx, side, id))[0];
      if (!visit) return null;
      const b = object(raw),
        share = await shares(db, visit);
      if (side === "clinician" && !share.sharing) return null;
      if (b.action === "grant" || b.action === "withdraw") {
        if (side !== "patient") return null;
        if (Object.keys(b).length !== 2 || !version(b.version)) return "invalid";
        if (b.version !== share.shareVersion) return "conflict";
        const grant = b.action === "grant";
        if (grant && !share.base) return null;
        if ((grant && share.sharing) || (!grant && !share.latest?.authorized)) return "conflict";
        const source = grant
          ? share.base!
          : {
              consent_id: share.latest!.consent_id,
              current_version: share.latest!.consent_version
            };
        await db.query(
          `INSERT INTO nelyo_consultation.synthetic_visit_share_history
          (consultation_ref,version,authorized,actor_account_id,consent_id,consent_version)
          VALUES($1,$2,$3,$4,$5,$6)`,
          [
            visit.consultation,
            share.shareVersion + 1,
            grant,
            ctx.identity.accountId,
            source.consent_id,
            source.current_version
          ]
        );
        return { shareVersion: share.shareVersion + 1, sharing: grant };
      }
      if (!share.sharing) return null;
      if (!version(b.scopeVersion)) return "invalid";
      if (b.scopeVersion !== share.shareVersion) return "conflict";
      if (b.action === "amend") {
        if (side !== "clinician") return null;
        if (
          Object.keys(b).length !== 7 ||
          !version(b.version) ||
          b.approved !== true ||
          !fixtureText(b.summary) ||
          !fixtureText(b.nextSteps) ||
          !fixtureText(b.reason)
        )
          return "invalid";
        const latest = (await releases(db, visit)).at(-1)!;
        if (b.version !== latest.version) return "conflict";
        await db.query(
          `INSERT INTO nelyo_consultation.synthetic_visit_release_amendment
          (consultation_ref,version,signed_by_account_ref,patient_summary,next_steps,correction_reason)
          VALUES($1,$2,$3,$4,$5,$6)`,
          [
            visit.consultation,
            latest.version + 1,
            ctx.identity.accountId,
            b.summary,
            b.nextSteps,
            b.reason
          ]
        );
        // No clinical contents in the transactional event's safe metadata.
        await emit("SyntheticClinicalReleaseAmended", visit.consultation, {
          consultationRef: visit.consultation,
          patientRef: visit.patient,
          organizationRef: scope!.tenant,
          version: latest.version + 1
        });
        return { releaseVersion: latest.version + 1 };
      }
      if (
        b.action !== "message" ||
        Object.keys(b).length !== 4 ||
        !uuid(b.id) ||
        typeof b.code !== "string" ||
        !codes[side].includes(b.code)
      )
        return "invalid";
      const current = await thread(db, visit);
      const duplicate = await loadMessage(db, b.id);
      if (duplicate)
        return duplicate.threadRef === current?.threadId &&
          duplicate.senderRef === ctx.identity.accountId &&
          duplicate.body === b.code
          ? { messageId: b.id, status: "recorded" }
          : "conflict";
      if (current && current.status !== "open") return "conflict";
      const threadId = current?.threadId ?? randomUUID(),
        now = new Date().toISOString();
      if (!current) {
        await insertMessageThread(db, {
          threadId,
          patientRef: visit.patient,
          organizationRef: scope!.tenant,
          startedByRef: ctx.identity.accountId,
          createdAt: now,
          updatedAt: now
        });
        await db.query(
          "INSERT INTO nelyo_consultation.synthetic_visit_message_thread(consultation_ref,thread_ref) VALUES($1,$2)",
          [visit.consultation, threadId]
        );
      }
      await insertMessage(db, {
        messageId: b.id,
        threadRef: threadId,
        senderRef: ctx.identity.accountId,
        senderRole: side,
        body: b.code,
        sentAt: now,
        createdAt: now
      });
      await touchMessageThread(db, { threadId, organizationRef: scope!.tenant, updatedAt: now });
      // Synthetic local record only, no email/SMS/partner delivery handler.
      await emit(current ? "MessagePosted" : "MessageThreadStarted", threadId, {
        threadRef: threadId,
        patientRef: visit.patient,
        messageRef: b.id,
        organizationRef: scope!.tenant,
        senderRole: side
      });
      return { messageId: b.id, status: "recorded" };
    });
  }
  return { list, command };
}
