import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand,
  insertLabOrder,
  createDomainEventEnvelope
} from "@nelyohealth/database";
import type { ActingContext } from "../acting-context-resolver.js";
import { isPatient, localReviewScope, localUuid } from "./synthetic-identity-rules.js";
import { validDiscoveryPoint } from "./pharmacy-inventory-service.js";
import {
  diagnosticTransition,
  CRITICAL_FIXTURE_RESULT,
  validFixtureResult,
  validFixtureTest,
  type DiagnosticAction,
  type DiagnosticState
} from "./diagnostics-rules.js";

type Result<T> = T | null | "invalid" | "conflict";
type Row = {
  request_id: string;
  test_code: string;
  state: DiagnosticState;
  version: number;
  patient_person_id: string;
  clinical_order_ref: string | null;
  clinician_account_id: string | null;
  consultation_ref: string | null;
  slot_id: string | null;
  price_minor: number | null;
  share_with_clinician: boolean;
  specimen_ref: string | null;
  result_value: string | null;
  result_author: string | null;
  result_reviewer: string | null;
  published_value: string | null;
  published_version: number | null;
  branch_id: string | null;
  provider_display_name: string | null;
  starts_at: Date | null;
  lab_org_id: string | null;
};
const uuid = (v: unknown): v is string => typeof v === "string" && localUuid.test(v);
const version = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v < 2147483647;
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const query = `SELECT r.*,s.branch_id,s.starts_at,b.provider_display_name,b.lab_org_id,p.result_value AS published_value,p.request_version AS published_version FROM nelyo_marketplace.synthetic_diagnostic_request r LEFT JOIN nelyo_marketplace.synthetic_lab_slot s ON s.slot_id=r.slot_id LEFT JOIN nelyo_marketplace.synthetic_lab_branch b ON b.branch_id=s.branch_id LEFT JOIN LATERAL (SELECT result_value,request_version FROM nelyo_marketplace.synthetic_lab_result_release WHERE request_id=r.request_id ORDER BY request_version DESC LIMIT 1) p ON true`;

export function createLocalDiagnosticsService(pool: Pool, env = process.env) {
  const scope = env.NELYO_LOCAL_DIAGNOSTICS === "1" ? localReviewScope(env, pool.options) : null;
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  async function tx<T>(
    ctx: ActingContext,
    action: string,
    work: (
      db: PoolClient,
      emit: (type: string, id: string, payload: Record<string, unknown>) => Promise<void>
    ) => Promise<Result<T>>
  ): Promise<Result<T>> {
    if (!scope || ctx.sessionStatus !== "active") return null;
    const id = randomUUID();
    const safeContext = {
      requestId: id,
      correlationId: id,
      idempotencyKey: id,
      operationTag: "local-diagnostics." + action
    };
    const { result } = await runTransactionalCommand({
      ...deps,
      command: {
        name: "local-diagnostics." + action,
        aggregateId: id,
        action,
        actor: {
          accountRef: ctx.identity.accountId,
          personaKind: ctx.workspace === "personal" ? "personal" : "staff",
          actorRole: ctx.persona.actorRole,
          tenantRef: ctx.activeTenantId
        },
        safeContext
      },
      work: async (command) => {
        await command.client.query("SELECT pg_advisory_xact_lock(hashtext($1)::bigint)", [
          "synthetic-diagnostics:" + scope.tenant
        ]);
        const answer = await work(command.client, async (type, aggregateId, payload) =>
          command.enqueueDomainEvent(
            createDomainEventEnvelope({ eventType: type, aggregateId, safeContext, payload })
          )
        );
        return {
          result: answer,
          audit: {
            outcome:
              answer === null
                ? "denied"
                : answer === "invalid" || answer === "conflict"
                  ? "noop"
                  : "committed"
          }
        };
      }
    });
    return result;
  }
  async function patient(db: PoolClient, ctx: ActingContext) {
    if (!scope || !isPatient(ctx)) return false;
    return (
      (
        await db.query(
          `SELECT 1 FROM nelyo_identity.user_account a JOIN nelyo_identity.session s ON s.user_account_id=a.id
      WHERE a.id=$1 AND a.person_id=$2 AND a.status='active' AND a.patient_self_service AND a.identity_verified_at IS NOT NULL AND a.login_email LIKE '%@example.invalid'
      AND s.id=$3 AND s.status='active' AND s.expires_at>NOW() FOR SHARE OF a,s`,
          [ctx.identity.accountId, ctx.identity.personId, ctx.sessionId]
        )
      ).rowCount === 1
    );
  }
  async function clinician(db: PoolClient, ctx: ActingContext) {
    if (
      !scope ||
      ctx.workspace !== "organization" ||
      !ctx.activeTenantValid ||
      ctx.activeTenantId !== scope.tenant ||
      ctx.authLevel !== "elevated" ||
      !ctx.persona.actorRoles.includes("clinician")
    )
      return false;
    return (
      (
        await db.query(
          `SELECT 1 FROM nelyo_identity.user_account a JOIN nelyo_identity.session s ON s.user_account_id=a.id
      JOIN nelyo_tenancy.organization_membership m ON m.person_id=a.person_id AND m.organization_id=$3
      JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=m.organization_id
      JOIN nelyo_tenancy.organization o ON o.id=m.organization_id
      WHERE a.id=$1 AND a.person_id=$2 AND a.status='active' AND a.login_email LIKE '%@example.invalid' AND s.id=$4 AND s.status='active' AND s.active_tenant_id=$3 AND s.auth_level='elevated' AND s.expires_at>NOW() AND m.status='active' AND r.status='active' AND r.role_code='clinician' AND o.status='active'
      AND NOT EXISTS (SELECT 1 FROM nelyo_foundation.synthetic_clinician_application ca WHERE ca.tenant_id=$3 AND ca.account_id=a.id AND ca.state<>'approved')
      FOR SHARE OF a,s,m,r,o`,
          [ctx.identity.accountId, ctx.identity.personId, scope.tenant, ctx.sessionId]
        )
      ).rowCount! > 0
    );
  }
  async function staff(db: PoolClient, ctx: ActingContext, branchId: string, review = false) {
    if (
      !scope ||
      ctx.workspace !== "organization" ||
      !ctx.activeTenantValid ||
      ctx.authLevel !== "elevated" ||
      !ctx.persona.actorRoles.includes("lab-technician")
    )
      return false;
    return (
      (
        await db.query(
          `SELECT 1 FROM nelyo_marketplace.synthetic_lab_branch b
      JOIN nelyo_marketplace.synthetic_lab_staff c ON c.branch_id=b.branch_id
      JOIN nelyo_tenancy.organization o ON o.id=b.lab_org_id JOIN nelyo_tenancy.facility f ON f.id=b.branch_id
      JOIN nelyo_identity.user_account a ON a.id=c.account_id JOIN nelyo_identity.session s ON s.user_account_id=a.id
      JOIN nelyo_tenancy.organization_membership m ON m.person_id=a.person_id AND m.organization_id=o.id
      JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=o.id
      WHERE b.branch_id=$1 AND b.care_tenant_id=$2 AND b.lab_org_id=$3 AND b.verified AND c.verified AND (NOT $6 OR c.qualified_reviewer)
      AND o.status='active' AND f.status='active' AND a.id=$4 AND a.status='active' AND a.login_email LIKE '%@example.invalid'
      AND s.id=$5 AND s.status='active' AND s.expires_at>NOW() AND s.auth_level='elevated' AND s.active_tenant_id=o.id
      AND m.status='active' AND r.status='active' AND r.role_code='lab-technician' AND (r.facility_id IS NULL OR r.facility_id=b.branch_id)
      FOR SHARE OF b,c,o,f,a,s,m,r`,
          [
            branchId,
            scope.tenant,
            ctx.activeTenantId,
            ctx.identity.accountId,
            ctx.sessionId,
            review
          ]
        )
      ).rowCount! > 0
    );
  }
  async function event(db: PoolClient, ctx: ActingContext, id: string, action: string, v: number) {
    await db.query(
      "INSERT INTO nelyo_marketplace.synthetic_lab_event(request_id,actor_account_id,action,version) VALUES($1,$2,$3,$4)",
      [id, ctx.identity.accountId, action, v]
    );
  }
  async function load(db: PoolClient, id: string) {
    return (
      await db.query<Row>(
        query + " WHERE r.request_id=$1 AND r.care_tenant_id=$2 FOR UPDATE OF r",
        [id, scope?.tenant]
      )
    ).rows[0];
  }
  function projection(r: Row) {
    const funded = [
      "booked",
      "collected",
      "recollection-required",
      "review",
      "verified",
      "released"
    ].includes(r.state);
    return {
      requestId: r.request_id,
      testCode: r.test_code,
      state: r.state,
      version: r.version,
      priceMinor: r.price_minor,
      currency: "NGN",
      shareWithClinician: r.share_with_clinician,
      clinicianOrdered: r.clinical_order_ref !== null,
      ...(funded
        ? {
            providerDisplayName: r.provider_display_name,
            appointmentTime: r.starts_at,
            specimenRef: r.specimen_ref
          }
        : {}),
      ...(r.published_value
        ? {
            result: r.published_value,
            resultVersion: r.published_version,
            correctionPending: r.state !== "released"
          }
        : {}),
      syntheticOnly: true
    };
  }
  async function create(
    db: PoolClient,
    ctx: ActingContext,
    code: unknown,
    person: string,
    clinicianOrder?: { orderId: string; consultationRef: string }
  ) {
    const catalog =
      typeof code === "string"
        ? (
            await db.query<{ code: string; self_request_allowed: boolean }>(
              "SELECT code,self_request_allowed FROM nelyo_marketplace.synthetic_lab_catalog WHERE code=$1 AND enabled FOR SHARE",
              [code]
            )
          ).rows[0]
        : undefined;
    if (!catalog || !validFixtureTest(code, !clinicianOrder, catalog.self_request_allowed))
      return "invalid" as const;
    if (!clinicianOrder) {
      const existing = (
        await db.query<{ request_id: string; version: number }>(
          "SELECT request_id,version FROM nelyo_marketplace.synthetic_diagnostic_request WHERE care_tenant_id=$1 AND patient_person_id=$2 AND test_code=$3 AND clinical_order_ref IS NULL AND state NOT IN ('cancelled','released')",
          [scope!.tenant, person, code]
        )
      ).rows[0];
      if (existing) return { requestId: existing.request_id, version: existing.version };
    }
    const requestId = randomUUID();
    await db.query(
      `INSERT INTO nelyo_marketplace.synthetic_diagnostic_request(request_id,patient_person_id,care_tenant_id,test_code,clinical_order_ref,clinician_account_id,consultation_ref)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [
        requestId,
        person,
        scope!.tenant,
        code,
        clinicianOrder?.orderId ?? null,
        clinicianOrder ? ctx.identity.accountId : null,
        clinicianOrder?.consultationRef ?? null
      ]
    );
    await event(db, ctx, requestId, "request", 1);
    return { requestId, version: 1 };
  }
  return {
    patientStatus: (ctx: ActingContext) =>
      tx(ctx, "patient-status", async (db) => {
        if (!(await patient(db, ctx))) return null;
        const rows = (
          await db.query<Row>(
            query +
              " WHERE r.patient_person_id=$1 AND r.care_tenant_id=$2 ORDER BY r.created_at DESC LIMIT 100",
            [ctx.identity.personId, scope!.tenant]
          )
        ).rows;
        const catalog = (
          await db.query(
            "SELECT code,display_name FROM nelyo_marketplace.synthetic_lab_catalog WHERE enabled AND self_request_allowed ORDER BY code"
          )
        ).rows;
        return { requests: rows.map(projection), catalog };
      }),
    request: (ctx: ActingContext, raw: unknown) =>
      tx(ctx, "request", async (db) => {
        if (!(await patient(db, ctx))) return null;
        const b = object(raw);
        if (Object.keys(b).length !== 1) return "invalid";
        return create(db, ctx, b.testCode, ctx.identity.personId);
      }),
    issue: (ctx: ActingContext, raw: unknown) =>
      tx(ctx, "issue", async (db, emit) => {
        if (!(await clinician(db, ctx))) return null;
        const b = object(raw);
        if (
          Object.keys(b).length !== 3 ||
          !uuid(b.appointmentId) ||
          typeof b.testCode !== "string" ||
          b.approved !== true ||
          !validFixtureTest(b.testCode, false, false)
        )
          return "invalid";
        const match = (
          await db.query<{ patient_ref: string; consultation_id: string }>(
            `SELECT a.patient_ref,c.consultation_id FROM nelyo_appointment.appointment a
        JOIN nelyo_consultation.portal_visit pv ON pv.appointment_ref=a.appointment_id JOIN nelyo_consultation.consultation c ON c.consultation_id=pv.consultation_ref
        JOIN nelyo_identity.user_account p ON p.person_id=a.patient_ref AND p.patient_self_service AND p.status='active' AND p.identity_verified_at IS NOT NULL AND p.login_email LIKE '%@example.invalid'
        JOIN nelyo_patient.patient_profile pp ON pp.person_ref=a.patient_ref AND pp.organization_ref=a.organization_ref AND pp.status='active'
        WHERE a.appointment_id=$1 AND a.organization_ref=$2 AND a.clinician_ref=$3 AND a.status='checked-in' AND c.status='in-progress' AND c.patient_ref=a.patient_ref AND c.organization_ref=a.organization_ref AND c.clinician_ref=a.clinician_ref AND c.appointment_ref=a.appointment_id FOR SHARE OF a,c,p,pp`,
            [b.appointmentId, scope!.tenant, ctx.identity.personId]
          )
        ).rows[0];
        if (!match) return null;
        if (
          !(
            await db.query(
              "SELECT 1 FROM nelyo_marketplace.synthetic_lab_catalog WHERE code=$1 AND enabled",
              [b.testCode]
            )
          ).rowCount
        )
          return "invalid";
        const existing = (
          await db.query<{ request_id: string; version: number }>(
            "SELECT request_id,version FROM nelyo_marketplace.synthetic_diagnostic_request WHERE care_tenant_id=$1 AND consultation_ref=$2 AND test_code=$3 AND state<>'cancelled'",
            [scope!.tenant, match.consultation_id, b.testCode]
          )
        ).rows[0];
        if (existing) return { requestId: existing.request_id, version: existing.version };
        const orderId = randomUUID(),
          now = new Date().toISOString();
        await insertLabOrder(db, {
          orderId,
          patientRef: match.patient_ref,
          orderingClinicianRef: ctx.identity.accountId,
          organizationRef: scope!.tenant,
          consultationRef: match.consultation_id,
          testCode: b.testCode,
          testName: b.testCode,
          priority: "routine",
          orderedAt: now,
          createdAt: now,
          updatedAt: now
        });
        const result = await create(db, ctx, b.testCode, match.patient_ref, {
          orderId,
          consultationRef: match.consultation_id
        });
        if (result === "invalid") throw new Error("fixture-catalog-changed");
        await emit("LabOrderPlaced", orderId, {
          orderRef: orderId,
          patientRef: match.patient_ref,
          organizationRef: scope!.tenant,
          orderingClinicianRef: ctx.identity.accountId,
          consultationRef: match.consultation_id,
          priority: "routine"
        });
        return result;
      }),
    discover: (ctx: ActingContext, raw: unknown) =>
      tx(ctx, "discover", async (db) => {
        if (!(await patient(db, ctx))) return null;
        const b = object(raw);
        if (
          Object.keys(b).length !== 4 ||
          !uuid(b.requestId) ||
          b.locationAuthorized !== true ||
          !validDiscoveryPoint(b.latitude, b.longitude)
        )
          return "invalid";
        const r = await load(db, b.requestId);
        if (!r || r.patient_person_id !== ctx.identity.personId) return null;
        if (r.state !== "requested") return "conflict";
        const slots = (
          await db.query<{
            slot_id: string;
            provider_display_name: string;
            price_minor: number;
            starts_at: Date;
          }>(
            `SELECT s.slot_id,b.provider_display_name,s.price_minor,s.starts_at FROM nelyo_marketplace.synthetic_lab_slot s JOIN nelyo_marketplace.synthetic_lab_branch b ON b.branch_id=s.branch_id
        JOIN nelyo_tenancy.organization o ON o.id=b.lab_org_id JOIN nelyo_tenancy.facility f ON f.id=b.branch_id
        WHERE b.care_tenant_id=$1 AND b.verified AND s.enabled AND o.status='active' AND f.status='active' AND s.test_code=$2 AND s.starts_at>NOW() AND ST_DWithin(b.position,ST_SetSRID(ST_MakePoint($3,$4),4326)::geography,4000)
        AND NOT EXISTS(SELECT 1 FROM nelyo_marketplace.synthetic_diagnostic_request x WHERE x.slot_id=s.slot_id AND x.state NOT IN ('requested','cancelled'))
        ORDER BY s.starts_at,s.price_minor LIMIT 20`,
            [scope!.tenant, r.test_code, b.longitude, b.latitude]
          )
        ).rows;
        return {
          offers: await Promise.all(
            slots.map(async (s) => {
              const token = randomUUID();
              await db.query(
                "INSERT INTO nelyo_marketplace.synthetic_lab_offer(token,request_id,slot_id,patient_account_id,price_minor,expires_at) VALUES($1,$2,$3,$4,$5,NOW()+INTERVAL '10 minutes')",
                [token, r.request_id, s.slot_id, ctx.identity.accountId, s.price_minor]
              );
              return {
                token,
                providerDisplayName: s.provider_display_name,
                appointmentTime: s.starts_at,
                priceMinor: s.price_minor,
                currency: "NGN"
              };
            })
          ),
          radiusMeters: 4000,
          homeCollectionAvailable: false
        };
      }),
    patientCommand: (ctx: ActingContext, raw: unknown) =>
      tx(ctx, "patient-command", async (db) => {
        if (!(await patient(db, ctx))) return null;
        const b = object(raw);
        if (
          !uuid(b.requestId) ||
          !version(b.version) ||
          typeof b.action !== "string" ||
          !["select", "fixture-pay", "cancel", "share"].includes(b.action)
        )
          return "invalid";
        const r = await load(db, b.requestId);
        if (!r || r.patient_person_id !== ctx.identity.personId) return null;
        if (r.version !== b.version) return "conflict";
        if (b.action === "share") {
          if (Object.keys(b).length !== 4 || typeof b.share !== "boolean" || !r.clinical_order_ref)
            return "invalid";
          await db.query(
            "UPDATE nelyo_marketplace.synthetic_diagnostic_request SET share_with_clinician=$2,version=version+1 WHERE request_id=$1",
            [r.request_id, b.share]
          );
        } else {
          const next = diagnosticTransition(r.state, b.action as DiagnosticAction);
          if (!next) return "conflict";
          if (b.action === "select") {
            if (Object.keys(b).length !== 4 || !uuid(b.token)) return "invalid";
            const offer = (
              await db.query<{ slot_id: string; price_minor: number }>(
                `SELECT q.slot_id,q.price_minor FROM nelyo_marketplace.synthetic_lab_offer q JOIN nelyo_marketplace.synthetic_lab_slot s ON s.slot_id=q.slot_id JOIN nelyo_marketplace.synthetic_lab_branch l ON l.branch_id=s.branch_id JOIN nelyo_tenancy.organization o ON o.id=l.lab_org_id JOIN nelyo_tenancy.facility f ON f.id=l.branch_id
           WHERE q.token=$1 AND q.request_id=$2 AND q.patient_account_id=$3 AND q.expires_at>NOW() AND s.enabled AND s.price_minor=q.price_minor AND s.starts_at>NOW() AND l.verified AND l.care_tenant_id=$4 AND o.status='active' AND f.status='active' AND NOT EXISTS(SELECT 1 FROM nelyo_marketplace.synthetic_diagnostic_request x WHERE x.slot_id=s.slot_id AND x.state NOT IN ('requested','cancelled')) FOR UPDATE OF s`,
                [b.token, r.request_id, ctx.identity.accountId, scope!.tenant]
              )
            ).rows[0];
            if (!offer) return "conflict";
            await db.query(
              "UPDATE nelyo_marketplace.synthetic_diagnostic_request SET state=$2,version=version+1,slot_id=$3,price_minor=$4 WHERE request_id=$1",
              [r.request_id, next, offer.slot_id, offer.price_minor]
            );
          } else {
            if (Object.keys(b).length !== 3) return "invalid";
            if (b.action === "cancel" && r.clinical_order_ref) {
              const changed = await db.query(
                "UPDATE nelyo_laboratory.lab_order SET status='cancelled',cancellation_reason_code='local-fixture-cancelled',updated_at=NOW() WHERE order_id=$1 AND status='ordered'",
                [r.clinical_order_ref]
              );
              if (changed.rowCount !== 1) return "conflict";
            }
            if (
              b.action === "fixture-pay" &&
              !(
                await db.query(
                  `SELECT 1 FROM nelyo_marketplace.synthetic_lab_slot s JOIN nelyo_marketplace.synthetic_lab_branch l ON l.branch_id=s.branch_id JOIN nelyo_tenancy.organization o ON o.id=l.lab_org_id JOIN nelyo_tenancy.facility f ON f.id=l.branch_id WHERE s.slot_id=$1 AND s.enabled AND s.starts_at>NOW() AND s.price_minor=$2 AND l.verified AND o.status='active' AND f.status='active'`,
                  [r.slot_id, r.price_minor]
                )
              ).rowCount
            )
              return "conflict";
            await db.query(
              "UPDATE nelyo_marketplace.synthetic_diagnostic_request SET state=$2,version=version+1,specimen_ref=CASE WHEN $2='booked' THEN gen_random_uuid() ELSE specimen_ref END WHERE request_id=$1",
              [r.request_id, next]
            );
          }
        }
        await event(db, ctx, r.request_id, b.action, r.version + 1);
        return projection((await load(db, r.request_id))!);
      }),
    staffStatus: (ctx: ActingContext) =>
      tx(ctx, "staff-status", async (db) => {
        if (!scope || !ctx.activeTenantId) return null;
        const branches = (
          await db.query<{ branch_id: string; provider_display_name: string }>(
            "SELECT branch_id,provider_display_name FROM nelyo_marketplace.synthetic_lab_branch WHERE lab_org_id=$1 AND care_tenant_id=$2",
            [ctx.activeTenantId, scope.tenant]
          )
        ).rows;
        const allowed = [];
        for (const b of branches)
          if (await staff(db, ctx, b.branch_id))
            allowed.push({ branchId: b.branch_id, providerDisplayName: b.provider_display_name });
        if (!allowed.length) return null;
        const rows = (
          await db.query<Row>(
            query +
              " WHERE s.branch_id=ANY($1::uuid[]) AND r.state IN ('booked','collected','recollection-required','review','verified','released') ORDER BY r.created_at DESC LIMIT 100",
            [allowed.map((b) => b.branchId)]
          )
        ).rows;
        return {
          branches: allowed,
          requests: rows.map((r) => ({
            requestId: r.request_id,
            branchId: r.branch_id,
            testCode: r.test_code,
            state: r.state,
            version: r.version,
            appointmentTime: r.starts_at,
            specimenRef: r.specimen_ref,
            criticalReviewRequired: r.result_value === CRITICAL_FIXTURE_RESULT,
            ...(r.state === "review" || r.state === "verified" || r.state === "released"
              ? { result: r.result_value }
              : {}),
            syntheticOnly: true
          }))
        };
      }),
    staffCommand: (ctx: ActingContext, raw: unknown) =>
      tx(ctx, "staff-command", async (db) => {
        const b = object(raw);
        if (
          !uuid(b.requestId) ||
          !uuid(b.branchId) ||
          !version(b.version) ||
          typeof b.action !== "string" ||
          !["collect", "reject", "result", "review", "release", "correct"].includes(b.action) ||
          Object.keys(b).some(
            (k) =>
              !["requestId", "branchId", "version", "action", "specimenRef", "result"].includes(k)
          )
        )
          return "invalid";
        if (
          !(await staff(
            db,
            ctx,
            b.branchId,
            b.action === "review" || b.action === "release" || b.action === "correct"
          ))
        )
          return null;
        const r = await load(db, b.requestId);
        if (!r || r.branch_id !== b.branchId) return null;
        if (r.version !== b.version) return "conflict";
        const next = diagnosticTransition(
          r.state,
          b.action as DiagnosticAction,
          uuid(b.specimenRef) && b.specimenRef === r.specimen_ref
        );
        if (!next) return "conflict";
        if (b.action === "result" && !validFixtureResult(b.result)) return "invalid";
        if (b.action === "review" && r.result_author === ctx.identity.accountId) return "conflict";
        // A fixed synthetic critical marker is never a clinical determination.
        // Hold release until an independently approved real escalation/acknowledgement design exists.
        if (b.action === "release" && r.result_value === CRITICAL_FIXTURE_RESULT) return "conflict";
        await db.query(
          `UPDATE nelyo_marketplace.synthetic_diagnostic_request SET state=$2,version=version+1,
        specimen_ref=CASE WHEN $2='recollection-required' THEN gen_random_uuid() ELSE specimen_ref END,
        result_value=CASE WHEN $3='correct' THEN NULL WHEN $3='result' THEN $4 ELSE result_value END,
        result_author=CASE WHEN $3='correct' THEN NULL WHEN $3='result' THEN $5::uuid ELSE result_author END,
        result_reviewer=CASE WHEN $3='correct' THEN NULL WHEN $3='review' THEN $5::uuid ELSE result_reviewer END WHERE request_id=$1`,
          [
            r.request_id,
            next,
            b.action,
            b.action === "result" ? b.result : null,
            ctx.identity.accountId
          ]
        );
        if (b.action === "review" && r.result_value === CRITICAL_FIXTURE_RESULT) {
          if (!r.specimen_ref) throw new Error("Missing fixture specimen reference");
          await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_lab_critical_review(request_id,request_version,specimen_ref,reviewer_account_id) VALUES($1,$2,$3,$4)",
            [r.request_id, r.version + 1, r.specimen_ref, ctx.identity.accountId]
          );
        }
        if (b.action === "release") {
          if (!r.result_value || !r.result_author || !r.result_reviewer)
            throw new Error("Missing verified fixture result");
          await db.query(
            "INSERT INTO nelyo_marketplace.synthetic_lab_result_release(request_id,request_version,result_value,author_account_id,reviewer_account_id,released_by) VALUES($1,$2,$3,$4,$5,$6)",
            [
              r.request_id,
              r.version + 1,
              r.result_value,
              r.result_author,
              r.result_reviewer,
              ctx.identity.accountId
            ]
          );
        }
        if (b.action === "release" && r.clinical_order_ref) {
          // The local release stays consent-scoped; never emit an event referencing a nonexistent canonical observation.
          const changed = await db.query(
            "UPDATE nelyo_laboratory.lab_order SET status='resulted',updated_at=NOW() WHERE order_id=$1 AND status IN ('ordered','resulted')",
            [r.clinical_order_ref]
          );
          if (changed.rowCount !== 1) throw new Error("synthetic-clinical-order-changed");
        }
        await event(db, ctx, r.request_id, b.action, r.version + 1);
        return { requestId: r.request_id, state: next, version: r.version + 1 };
      }),
    clinicianStatus: (ctx: ActingContext) =>
      tx(ctx, "clinician-status", async (db) => {
        if (!(await clinician(db, ctx))) return null;
        const rows = (
          await db.query<Row>(
            query +
              " WHERE r.care_tenant_id=$1 AND r.clinician_account_id=$2 ORDER BY r.created_at DESC LIMIT 100",
            [scope!.tenant, ctx.identity.accountId]
          )
        ).rows;
        return {
          requests: rows.map((r) => ({
            requestId: r.request_id,
            clinicalOrderRef: r.clinical_order_ref,
            consultationRef: r.consultation_ref,
            testCode: r.test_code,
            state: r.state,
            ...(r.published_value && r.share_with_clinician
              ? {
                  result: r.published_value,
                  resultVersion: r.published_version,
                  correctionPending: r.state !== "released"
                }
              : {})
          }))
        };
      })
  };
}
