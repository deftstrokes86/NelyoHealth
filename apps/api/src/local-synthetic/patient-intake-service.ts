import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand,
  syntheticAccount,
  loadPatientProfileByPersonOrg
} from "@nelyohealth/database";
import type { ActingContext } from "../acting-context-resolver.js";
import {
  createPatientProfile,
  createPgPatientProfileServiceDeps,
  readPatientProfile,
  updatePatientProfile,
  type PatientProfileWriteAccessContext
} from "../patient-profile-service.js";
import { isPatient, isAssignedReviewer, localUuid } from "./synthetic-identity-rules.js";
import {
  localIntakeScope,
  canResubmit,
  submissionState,
  reviewState,
  intakeReasons,
  intakeUrgencies,
  communicationOptions,
  type IntakeState
} from "./patient-intake-rules.js";

type IntakeRow = {
  intake_id: string;
  fixture_ref: string;
  reason: string;
  urgency: string;
  communication: string;
  state: IntakeState;
  share_authorized: boolean;
  version: number;
  updated_at: Date;
};
function project(r: IntakeRow) {
  return {
    id: r.intake_id,
    fixtureRef: r.fixture_ref,
    reason: r.reason,
    urgency: r.urgency,
    communication: r.communication,
    state: r.state,
    shareAuthorized: r.share_authorized,
    version: r.version,
    updatedAt: r.updated_at.toISOString()
  };
}
const cols =
  "intake_id,fixture_ref,reason,urgency,communication,state,share_authorized,version,updated_at";
type CaseResult = ReturnType<typeof project> | "invalid" | "conflict" | null;
const profileProjection = (p: {
  preferredName?: string;
  preferredLanguage?: string;
  status: string;
}) => ({
  preferredName: p.preferredName ?? "",
  preferredLanguage: p.preferredLanguage ?? "",
  status: p.status
});
const object = (v: unknown) =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const only = (b: Record<string, unknown>, allowed: string[]) =>
  Object.keys(b).every((x) => allowed.includes(x));
const inSet = <T extends readonly string[]>(values: T, value: unknown): value is T[number] =>
  typeof value === "string" && (values as readonly string[]).includes(value);
const languages = ["English", "Yoruba", "Igbo", "Hausa", "Other"] as const;
export function createPatientIntakeService(pool: Pool) {
  const scope = localIntakeScope(process.env, pool.options);
  const deps = createPgPatientProfileServiceDeps(pool);
  const tx = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  const actor = (ctx: ActingContext) => ({
    accountRef: ctx.identity.accountId,
    personaKind: ctx.workspace === "personal" ? "personal" : "staff",
    actorRole: ctx.persona.actorRole,
    tenantRef: ctx.activeTenantId
  });
  const safe = (tag: string) => {
    const id = randomUUID();
    return { requestId: id, correlationId: id, idempotencyKey: id, operationTag: tag };
  };
  async function withClient<T>(fn: (db: PoolClient) => Promise<T>) {
    const db = await pool.connect();
    try {
      return await fn(db);
    } finally {
      db.release();
    }
  }
  async function own(ctx: ActingContext) {
    return (
      !!scope &&
      isPatient(ctx) &&
      ctx.identity.accountId !== scope.reviewer &&
      (await withClient(
        async (db) =>
          (await syntheticAccount(db, ctx.identity.accountId, ctx.identity.personId))?.verified ===
          true
      ))
    );
  }
  async function profile(ctx: ActingContext) {
    return scope
      ? withClient((db) => loadPatientProfileByPersonOrg(db, ctx.identity.personId, scope.tenant))
      : null;
  }
  function access(ctx: ActingContext, patientId: string): PatientProfileWriteAccessContext {
    return {
      decisionRequestId: randomUUID(),
      actorId: ctx.identity.accountId,
      actorRole: "patient",
      actorType: "patient",
      patientId,
      organizationId: scope!.tenant,
      purpose: "care-delivery",
      requiresRelationship: false,
      relationshipType: "none",
      requestedConsentDomains: [],
      sessionStatus: "active",
      sameTenant: true,
      emergencyStatus: "none",
      activeEncounter: false,
      evaluatedAt: new Date().toISOString()
    };
  }
  async function reviewerActive(db: PoolClient, ctx: ActingContext, lock = false) {
    if (!scope || !isAssignedReviewer(ctx, scope)) return false;
    const result = await db.query(
      `SELECT s.id FROM nelyo_identity.session s JOIN nelyo_identity.user_account a ON a.id=s.user_account_id
      JOIN nelyo_tenancy.organization o ON o.id=s.active_tenant_id
      JOIN nelyo_tenancy.organization_membership m ON m.person_id=a.person_id AND m.organization_id=o.id
      JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=o.id
      WHERE s.id=$1 AND a.id=$2 AND s.active_tenant_id=$3 AND s.status='active' AND s.auth_level='elevated' AND s.expires_at>NOW()
       AND a.status='active' AND o.status='active' AND m.status='active' AND r.status='active' AND r.role_code IN ('clinician','doctor')
      ${lock ? "FOR SHARE OF s,a,o,m,r" : ""}`,
      [ctx.sessionId, ctx.identity.accountId, scope.tenant]
    );
    return (result.rowCount ?? 0) > 0;
  }
  return {
    async status(ctx: ActingContext) {
      if (!(await own(ctx))) return null;
      const p = await profile(ctx);
      let visible = null;
      if (p) {
        const read = await readPatientProfile(deps, {
          ...access(ctx, p.patientId),
          requestedAction: "read"
        });
        if (read.status === "allowed") visible = profileProjection(read.profile);
      }
      const row = await withClient(
        async (db) =>
          (
            await db.query<IntakeRow>(
              "SELECT " +
                cols +
                " FROM nelyo_patient.synthetic_intake WHERE tenant_id=$1 AND account_id=$2 AND person_id=$3",
              [scope!.tenant, ctx.identity.accountId, ctx.identity.personId]
            )
          ).rows[0]
      );
      return { profile: visible, intake: row ? project(row) : null, clinicalRulesApproved: false };
    },
    async saveProfile(ctx: ActingContext, input: unknown) {
      if (!(await own(ctx))) return null;
      const b = object(input);
      if (
        !only(b, ["preferredName", "preferredLanguage", "acceptProfileConsent"]) ||
        typeof b.preferredName !== "string" ||
        !/^SYN-[A-Za-z0-9 -]{2,40}$/.test(b.preferredName) ||
        !inSet(languages, b.preferredLanguage) ||
        b.acceptProfileConsent !== true
      )
        return "invalid" as const;
      const existing = await profile(ctx);
      try {
        if (existing) {
          if (existing.status !== "active") return "conflict" as const;
          const result = await updatePatientProfile(deps, {
            patientId: existing.patientId,
            preferredName: b.preferredName,
            preferredLanguage: b.preferredLanguage,
            access: access(ctx, existing.patientId),
            actor: actor(ctx),
            safeContext: safe("local-intake.profile-update")
          });
          return result.status === "updated" ? { saved: true } : null;
        }
        const result = await createPatientProfile(deps, {
          personRef: ctx.identity.personId,
          organizationRef: scope!.tenant,
          registrationMode: "self",
          preferredName: b.preferredName,
          preferredLanguage: b.preferredLanguage,
          access: {
            decisionRequestId: randomUUID(),
            actorId: ctx.identity.accountId,
            actorRole: "patient",
            actorType: "patient",
            organizationId: scope!.tenant,
            purpose: "care-delivery",
            sameTenant: true,
            sessionStatus: "active",
            evaluatedAt: new Date().toISOString()
          },
          actor: actor(ctx),
          safeContext: safe("local-intake.profile-create")
        });
        return result.status === "created"
          ? { saved: true }
          : result.status === "possible-existing-identity"
            ? ("conflict" as const)
            : null;
      } catch (error) {
        if ((error as { code?: string }).code === "23505") return "conflict" as const;
        throw error;
      }
    },
    async submit(ctx: ActingContext, input: unknown): Promise<CaseResult> {
      if (!(await own(ctx))) return null;
      const b = object(input);
      if (
        !only(b, [
          "fixtureRef",
          "reason",
          "urgency",
          "communication",
          "shareWithReviewer",
          "version"
        ]) ||
        typeof b.fixtureRef !== "string" ||
        !/^SYN-INTAKE-[A-Z0-9]{8}$/.test(b.fixtureRef) ||
        !inSet(intakeReasons, b.reason) ||
        !inSet(intakeUrgencies, b.urgency) ||
        !inSet(communicationOptions, b.communication) ||
        b.shareWithReviewer !== true ||
        !Number.isSafeInteger(b.version) ||
        Number(b.version) < 0 ||
        Number(b.version) >= 2147483647
      )
        return "invalid";
      const p = await profile(ctx);
      if (!p || p.status !== "active") return "conflict";
      const version = Number(b.version),
        state = submissionState(b.urgency),
        id = randomUUID(),
        tenant = scope!.tenant;
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        CaseResult
      >({
        ...tx,
        command: {
          name: "local-intake.submit",
          aggregateId: id,
          action: "submit",
          actor: actor(ctx),
          safeContext: safe("local-intake.submit")
        },
        work: async ({ client }) => {
          const a = await syntheticAccount(
            client,
            ctx.identity.accountId,
            ctx.identity.personId,
            true
          );
          if (!a?.verified)
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "identity-restricted" } }
            };
          const current = (
            await client.query<IntakeRow>(
              "SELECT " +
                cols +
                " FROM nelyo_patient.synthetic_intake WHERE tenant_id=$1 AND account_id=$2 FOR UPDATE",
              [tenant, ctx.identity.accountId]
            )
          ).rows[0];
          if (!canResubmit(current?.urgency, String(b.urgency)))
            return {
              result: "conflict",
              audit: {
                outcome: "noop",
                safeDetails: { reasonCode: "high-concern-requires-independent-review" }
              }
            };
          if ((current?.version ?? 0) !== version)
            return {
              result: "conflict",
              audit: { outcome: "noop", safeDetails: { reasonCode: "version-conflict" } }
            };
          const inserted = await client.query<IntakeRow>(
            `INSERT INTO nelyo_patient.synthetic_intake(intake_id,tenant_id,account_id,person_id,profile_id,reviewer_id,fixture_ref,reason,urgency,communication,state,share_authorized,version)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,TRUE,$12)
      ON CONFLICT(tenant_id,account_id) DO UPDATE SET fixture_ref=EXCLUDED.fixture_ref,reason=EXCLUDED.reason,urgency=EXCLUDED.urgency,communication=EXCLUDED.communication,state=EXCLUDED.state,share_authorized=TRUE,version=EXCLUDED.version,updated_at=NOW()
      WHERE synthetic_intake.person_id=EXCLUDED.person_id AND synthetic_intake.profile_id=EXCLUDED.profile_id AND synthetic_intake.reviewer_id=EXCLUDED.reviewer_id AND synthetic_intake.version=EXCLUDED.version-1 RETURNING ${cols}`,
            [
              id,
              tenant,
              ctx.identity.accountId,
              ctx.identity.personId,
              p.patientId,
              scope!.reviewer,
              b.fixtureRef,
              b.reason,
              b.urgency,
              b.communication,
              state,
              version + 1
            ]
          );
          const row = inserted.rows[0];
          if (!row)
            return {
              result: "conflict",
              audit: { outcome: "noop", safeDetails: { reasonCode: "scope-or-version-conflict" } }
            };
          await client.query(
            "INSERT INTO nelyo_patient.synthetic_intake_history(intake_id,version,actor_account_id,state) VALUES($1,$2,$3,$4)",
            [row.intake_id, row.version, ctx.identity.accountId, row.state]
          );
          return {
            result: project(row),
            audit: { outcome: "committed", safeDetails: { version: row.version } }
          };
        }
      });
      return result;
    },
    async withdraw(ctx: ActingContext, input: unknown): Promise<CaseResult> {
      if (!(await own(ctx))) return null;
      const b = object(input);
      if (
        !only(b, ["version"]) ||
        !Number.isSafeInteger(b.version) ||
        Number(b.version) < 1 ||
        Number(b.version) >= 2147483647
      )
        return "invalid";
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        CaseResult
      >({
        ...tx,
        command: {
          name: "local-intake.withdraw",
          aggregateId: ctx.identity.accountId,
          action: "withdraw",
          actor: actor(ctx),
          safeContext: safe("local-intake.withdraw")
        },
        work: async ({ client }) => {
          const row = (
            await client.query<IntakeRow>(
              "UPDATE nelyo_patient.synthetic_intake SET state='withdrawn',share_authorized=FALSE,version=version+1,updated_at=NOW() WHERE tenant_id=$1 AND account_id=$2 AND person_id=$3 AND version=$4 AND state<>'withdrawn' RETURNING " +
                cols,
              [scope!.tenant, ctx.identity.accountId, ctx.identity.personId, b.version]
            )
          ).rows[0];
          if (!row)
            return {
              result: "conflict",
              audit: { outcome: "noop", safeDetails: { reasonCode: "version-conflict" } }
            };
          await client.query(
            "INSERT INTO nelyo_patient.synthetic_intake_history(intake_id,version,actor_account_id,state) VALUES($1,$2,$3,$4)",
            [row.intake_id, row.version, ctx.identity.accountId, row.state]
          );
          return {
            result: project(row),
            audit: { outcome: "committed", safeDetails: { version: row.version } }
          };
        }
      });
      return result;
    },
    async queue(ctx: ActingContext) {
      if (
        !scope ||
        !isAssignedReviewer(ctx, scope) ||
        !(await withClient((db) => reviewerActive(db, ctx)))
      )
        return null;
      return withClient(async (db) =>
        (
          await db.query<IntakeRow>(
            "SELECT " +
              cols +
              " FROM nelyo_patient.synthetic_intake i WHERE tenant_id=$1 AND reviewer_id=$2 AND share_authorized AND state IN ('pending-review','urgent-review','emergency-guidance') AND EXISTS(SELECT 1 FROM nelyo_identity.user_account a JOIN nelyo_patient.patient_profile p ON p.patient_id=i.profile_id WHERE a.id=i.account_id AND a.person_id=i.person_id AND a.status='active' AND a.identity_verified_at IS NOT NULL AND a.patient_self_service AND a.login_email LIKE '%@example.invalid' AND p.status='active' AND p.person_ref=i.person_id AND p.organization_ref=i.tenant_id) ORDER BY CASE state WHEN 'emergency-guidance' THEN 0 WHEN 'urgent-review' THEN 1 ELSE 2 END,updated_at LIMIT 50",
            [scope.tenant, scope.reviewer]
          )
        ).rows.map(project)
      );
    },
    async decide(ctx: ActingContext, id: string, input: unknown): Promise<CaseResult> {
      if (!scope || !isAssignedReviewer(ctx, scope) || !localUuid.test(id)) return null;
      const b = object(input);
      if (
        !only(b, ["action", "version"]) ||
        !["require-in-person", "clear-routine-fixture"].includes(String(b.action)) ||
        !Number.isSafeInteger(b.version) ||
        Number(b.version) < 1 ||
        Number(b.version) >= 2147483647
      )
        return "invalid";
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        CaseResult
      >({
        ...tx,
        command: {
          name: "local-intake.review",
          aggregateId: id,
          action: "review",
          actor: actor(ctx),
          safeContext: safe("local-intake.review")
        },
        work: async ({ client }) => {
          if (!(await reviewerActive(client, ctx, true)))
            return {
              result: null,
              audit: {
                outcome: "noop",
                safeDetails: { reasonCode: "reviewer-no-longer-authorized" }
              }
            };
          const current = (
            await client.query<IntakeRow>(
              "SELECT " +
                cols +
                " FROM nelyo_patient.synthetic_intake i WHERE intake_id=$1 AND tenant_id=$2 AND reviewer_id=$3 AND share_authorized AND EXISTS(SELECT 1 FROM nelyo_identity.user_account a JOIN nelyo_patient.patient_profile p ON p.patient_id=i.profile_id WHERE a.id=i.account_id AND a.person_id=i.person_id AND a.status='active' AND a.identity_verified_at IS NOT NULL AND a.patient_self_service AND a.login_email LIKE '%@example.invalid' AND p.status='active' AND p.person_ref=i.person_id AND p.organization_ref=i.tenant_id) FOR UPDATE OF i",
              [id, scope.tenant, scope.reviewer]
            )
          ).rows[0];
          if (!current)
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "case-unavailable" } }
            };
          const next = reviewState(current.state, current.urgency, String(b.action));
          if (!next || current.version !== b.version)
            return {
              result: "conflict",
              audit: { outcome: "noop", safeDetails: { reasonCode: "invalid-or-stale" } }
            };
          const row = (
            await client.query<IntakeRow>(
              "UPDATE nelyo_patient.synthetic_intake SET state=$2,version=version+1,updated_at=NOW() WHERE intake_id=$1 RETURNING " +
                cols,
              [id, next]
            )
          ).rows[0]!;
          await client.query(
            "INSERT INTO nelyo_patient.synthetic_intake_history(intake_id,version,actor_account_id,state) VALUES($1,$2,$3,$4)",
            [row.intake_id, row.version, ctx.identity.accountId, row.state]
          );
          return {
            result: project(row),
            audit: { outcome: "committed", safeDetails: { version: row.version } }
          };
        }
      });
      return result;
    }
  };
}
