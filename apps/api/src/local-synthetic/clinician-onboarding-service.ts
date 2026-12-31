import { randomUUID } from "node:crypto";
import type { ClientBase, Pool } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  assignRole,
  createMembership,
  runTransactionalCommand
} from "@nelyohealth/database";
import { personaIdForRoleCode, type ActingContext } from "../acting-context-resolver.js";
import { clinicianMfaConfig, localOperatorMfaConfig } from "../clinician-mfa-service.js";
import { openClinicianTotp } from "../clinician-totp.js";
import {
  operatorHasCapability,
  operatorHasCapabilityInTransaction
} from "./operator-capabilities.js";
import { localUuid } from "./synthetic-identity-rules.js";

const decisions = {
  "request-information": {
    from: "submitted",
    to: "needs-information",
    reason: "fixture-correction-needed"
  },
  reject: { from: "submitted", to: "rejected", reason: "fixture-ineligible" },
  approve: { from: "submitted", to: "approved", reason: "fixture-verified" },
  suspend: { from: "approved", to: "suspended", reason: "fixture-compliance-suspension" },
  expire: { from: "approved", to: "suspended", reason: "fixture-credential-expired" },
  reinstate: { from: "suspended", to: "approved", reason: "fixture-compliance-cleared" }
} as const;
type State = "submitted" | "needs-information" | "rejected" | "approved" | "suspended";
type Specialty = "general-practice" | "family-medicine";
type Result = {
  id: string;
  state: State;
  version: number;
  credentialRef: string;
  specialty: Specialty;
  updatedAt: Date;
  credentialExpiredAt: Date | null;
};
type AppRow = Result & {
  account_id: string;
  person_id: string;
  membership_id: string | null;
  role_assignment_id: string | null;
};
type ChangeResult = Result | null | "invalid" | "conflict";
const publicColumns =
  'id,state,version,credential_ref AS "credentialRef",specialty,updated_at AS "updatedAt",credential_expired_at AS "credentialExpiredAt"';
const internalColumns = publicColumns + ",account_id,person_id,membership_id,role_assignment_id";

function configuredScope(pool: Pool) {
  const operator = localOperatorMfaConfig(pool);
  const clinician = clinicianMfaConfig(process.env);
  const target = process.env.NELYO_LOCAL_CLINICIAN_ONBOARDING_TENANT;
  return process.env.NELYO_LOCAL_SYNTHETIC_CLINICIAN_ONBOARDING === "1" &&
    operator &&
    clinician &&
    target &&
    localUuid.test(target) &&
    target === clinician.tenantId &&
    target !== operator.tenantId &&
    !clinician.key.equals(operator.key)
    ? { target, operator: operator.tenantId, clinicianKey: clinician.key }
    : null;
}
function personalApplicant(ctx: ActingContext) {
  return (
    ctx.sessionStatus === "active" &&
    ctx.authLevel === "elevated" &&
    ctx.workspace === "personal" &&
    ctx.activeTenantId === null &&
    ctx.persona.actorRole === "patient"
  );
}
function validVersion(x: unknown, min: number): x is number {
  return Number.isSafeInteger(x) && Number(x) >= min && Number(x) < 2147483647;
}
function specialty(x: unknown): x is Specialty {
  return x === "general-practice" || x === "family-medicine";
}
function strictBody(value: unknown, fields: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  return Object.keys(body).length === fields.length &&
    Object.keys(body).every((k) => fields.includes(k))
    ? body
    : null;
}
function publicResult(row: AppRow): Result {
  return {
    id: row.id,
    state: row.state,
    version: row.version,
    credentialRef: row.credentialRef,
    specialty: row.specialty,
    updatedAt: row.updatedAt,
    credentialExpiredAt: row.credentialExpiredAt
  };
}
async function targetActive(db: ClientBase, target: string, lock = false) {
  const found = await db.query(
    `SELECT id FROM nelyo_tenancy.organization WHERE id=$1 AND status='active' AND organization_type='hospital' ${lock ? "FOR SHARE" : ""}`,
    [target]
  );
  return found.rowCount === 1;
}
// No caller can submit for another account. The fixture account, activation
// and prior identity check must be persisted; the operator cannot perform those
// checks here. For mutations, locking the account serializes MFA issuance.
async function eligibleAccount(db: ClientBase, account: string, person: string, lock = false) {
  const found = await db.query(
    `SELECT id FROM nelyo_identity.user_account
      WHERE id=$1 AND person_id=$2 AND status='active'
        AND patient_self_service AND email_activated_at IS NOT NULL
        AND identity_verified_at IS NOT NULL AND login_email LIKE '%@example.invalid'
      ${lock ? "FOR UPDATE" : ""}`,
    [account, person]
  );
  return found.rowCount === 1;
}
async function applicantSession(db: ClientBase, ctx: ActingContext, lock = false) {
  const session = await db.query(
    `SELECT id FROM nelyo_identity.session WHERE id=$1 AND user_account_id=$2
      AND status='active' AND auth_level='elevated' AND active_tenant_id IS NULL AND expires_at>NOW()
      ${lock ? "FOR SHARE" : ""}`,
    [ctx.sessionId, ctx.identity.accountId]
  );
  return session.rowCount === 1;
}
async function membershipExists(db: ClientBase, target: string, person: string) {
  const result = await db.query(
    "SELECT id FROM nelyo_tenancy.organization_membership WHERE organization_id=$1 AND person_id=$2",
    [target, person]
  );
  return Boolean(result.rowCount);
}
// Pre-provisioned fixture MFA is required for approval. No authenticator
// seed or password is accepted or returned by any onboarding route.
async function clinicianFactorReady(db: ClientBase, target: string, account: string, key: Buffer) {
  const result = await db.query<{ secret_box: string }>(
    `SELECT t.secret_box FROM nelyo_identity.password_credential p
       INNER JOIN nelyo_identity.clinician_totp t ON t.user_account_id=p.user_account_id
       WHERE p.user_account_id=$1 AND t.tenant_id=$2 AND t.revoked_at IS NULL FOR SHARE OF p,t`,
    [account, target]
  );
  if (result.rowCount !== 1) return false;
  try {
    // Successful AEAD authentication proves the fixture box belongs to this
    // account, tenant and configured clinician key. Do not copy the seed into
    // the response, application, logs or audit.
    const seed = openClinicianTotp(result.rows[0].secret_box, key, account, target);
    seed.fill(0);
    return true;
  } catch {
    return false;
  }
}
export function createClinicianOnboardingService(pool: Pool) {
  const scope = configuredScope(pool);
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  const noop = (result: ChangeResult, reasonCode: string) => ({
    result,
    audit: { outcome: "noop", safeDetails: { reasonCode } }
  });
  const command = (ctx: ActingContext, action: string, aggregateId: string) => {
    const requestId = randomUUID();
    return {
      name: "operations.synthetic-clinician-onboarding." + action,
      aggregateId,
      action,
      actor: {
        accountRef: ctx.identity.accountId,
        personaKind: ctx.workspace === "personal" ? "personal" : "staff",
        actorRole: ctx.workspace === "personal" ? "patient" : "platform-admin",
        tenantRef: ctx.activeTenantId
      },
      safeContext: {
        requestId,
        correlationId: requestId,
        idempotencyKey: requestId,
        operationTag: "synthetic-clinician-onboarding-" + action
      }
    };
  };
  return {
    async applicant(ctx: ActingContext) {
      if (!scope || !personalApplicant(ctx)) return null;
      const client = await pool.connect();
      try {
        if (
          !(await eligibleAccount(client, ctx.identity.accountId, ctx.identity.personId)) ||
          !(await applicantSession(client, ctx)) ||
          !(await targetActive(client, scope.target))
        )
          return null;
        const { rows } = await client.query<Result>(
          `SELECT ${publicColumns} FROM nelyo_foundation.synthetic_clinician_application
             WHERE tenant_id=$1 AND account_id=$2 AND person_id=$3`,
          [scope.target, ctx.identity.accountId, ctx.identity.personId]
        );
        return rows[0] ?? { state: "not-submitted" as const, version: 0 };
      } finally {
        client.release();
      }
    },
    async submit(ctx: ActingContext, value: unknown): Promise<ChangeResult> {
      if (!scope || !personalApplicant(ctx)) return null;
      const input = strictBody(value, ["version", "credentialRef", "specialty"]);
      if (
        !input ||
        !validVersion(input.version, 0) ||
        typeof input.credentialRef !== "string" ||
        !/^SYN-LIC-[A-Z0-9]{8}$/.test(input.credentialRef) ||
        !specialty(input.specialty)
      )
        return "invalid";
      const { accountId, personId } = ctx.identity;
      const { result } = await runTransactionalCommand({
        ...deps,
        command: command(ctx, "submit", accountId),
        work: async ({ client }) => {
          if (
            !(await targetActive(client, scope.target, true)) ||
            !(await eligibleAccount(client, accountId, personId, true)) ||
            !(await applicantSession(client, ctx, true)) ||
            (await membershipExists(client, scope.operator, personId))
          )
            return noop(null, "unavailable");
          // Only new candidates, not already-provisioned tenant members.
          if (await membershipExists(client, scope.target, personId))
            return noop("conflict", "membership-exists");
          const { rows } = await client.query<AppRow>(
            `SELECT ${internalColumns} FROM nelyo_foundation.synthetic_clinician_application
               WHERE tenant_id=$1 AND account_id=$2 FOR UPDATE`,
            [scope.target, accountId]
          );
          const existing = rows[0];
          if (
            existing
              ? existing.state !== "needs-information" || existing.version !== input.version
              : input.version !== 0
          )
            return noop("conflict", "version-or-state-conflict");
          const saved = existing
            ? await client.query<AppRow>(
                `UPDATE nelyo_foundation.synthetic_clinician_application
                 SET state='submitted',version=version+1,credential_ref=$3,specialty=$4,updated_at=NOW()
                 WHERE tenant_id=$1 AND account_id=$2 AND state='needs-information' AND version=$5
                 RETURNING ${internalColumns}`,
                [scope.target, accountId, input.credentialRef, input.specialty, input.version]
              )
            : await client.query<AppRow>(
                `INSERT INTO nelyo_foundation.synthetic_clinician_application
                 (tenant_id,account_id,person_id,credential_ref,specialty,state,version)
                 VALUES($1,$2,$3,$4,$5,'submitted',1) RETURNING ${internalColumns}`,
                [scope.target, accountId, personId, input.credentialRef, input.specialty]
              );
          const row = saved.rows[0];
          if (!row) return noop("conflict", "version-or-state-conflict");
          await client.query(
            `INSERT INTO nelyo_foundation.synthetic_clinician_application_history
             (application_id,version,actor_account_id,action,reason,state) VALUES($1,$2,$3,'submit','fixture-submitted','submitted')`,
            [row.id, row.version, accountId]
          );
          return {
            result: publicResult(row),
            audit: {
              outcome: "committed",
              safeDetails: {
                applicationRef: row.id,
                version: row.version,
                reasonCode: "fixture-submitted"
              }
            }
          };
        }
      });
      return result;
    },
    async queue(ctx: ActingContext) {
      if (!scope || !(await operatorHasCapability(pool, ctx, "clinicians.read"))) return null;
      const client = await pool.connect();
      try {
        if (!(await targetActive(client, scope.target))) return null;
        const { rows } = await client.query<Result>(
          `SELECT ${publicColumns} FROM nelyo_foundation.synthetic_clinician_application
             WHERE tenant_id=$1 ORDER BY CASE state WHEN 'submitted' THEN 0 WHEN 'needs-information' THEN 1 ELSE 2 END,
             updated_at DESC,id LIMIT 100`,
          [scope.target]
        );
        return rows;
      } finally {
        client.release();
      }
    },
    async change(ctx: ActingContext, id: string, value: unknown): Promise<ChangeResult> {
      if (
        !scope ||
        !localUuid.test(id) ||
        !(await operatorHasCapability(pool, ctx, "clinicians.manage"))
      )
        return null;
      const input = strictBody(value, ["version", "action", "reason"]);
      if (
        !input ||
        !validVersion(input.version, 1) ||
        typeof input.action !== "string" ||
        !Object.hasOwn(decisions, input.action)
      )
        return "invalid";
      const action = input.action as keyof typeof decisions;
      const step = decisions[action];
      if (input.reason !== step.reason) return "invalid";
      const { result } = await runTransactionalCommand({
        ...deps,
        command: command(ctx, action, id),
        work: async ({ client }) => {
          if (
            !(await operatorHasCapabilityInTransaction(client, ctx, "clinicians.manage")) ||
            !(await targetActive(client, scope.target, true))
          )
            return noop(null, "unavailable");
          // Resolve target, then lock the account *before* application and role
          // rows (the password+MFA flow locks this same account first).
          const initial = await client.query<AppRow>(
            `SELECT ${internalColumns} FROM nelyo_foundation.synthetic_clinician_application WHERE tenant_id=$1 AND id=$2`,
            [scope.target, id]
          );
          const candidate = initial.rows[0];
          if (
            !candidate ||
            candidate.account_id === ctx.identity.accountId ||
            candidate.person_id === ctx.identity.personId ||
            !(await eligibleAccount(client, candidate.account_id, candidate.person_id, true))
          )
            return noop(null, "unavailable");
          const locked = await client.query<AppRow>(
            `SELECT ${internalColumns} FROM nelyo_foundation.synthetic_clinician_application
             WHERE tenant_id=$1 AND id=$2 AND account_id=$3 AND person_id=$4 FOR UPDATE`,
            [scope.target, id, candidate.account_id, candidate.person_id]
          );
          const row = locked.rows[0];
          if (!row || row.version !== input.version || row.state !== step.from)
            return noop("conflict", "version-or-state-conflict");
          let membershipId = row.membership_id,
            roleId = row.role_assignment_id;
          if (action === "approve") {
            // No granting clinical role to a pre-existing or foreign membership.
            if (
              (await membershipExists(client, scope.operator, row.person_id)) ||
              (await membershipExists(client, scope.target, row.person_id)) ||
              !(await clinicianFactorReady(
                client,
                scope.target,
                row.account_id,
                scope.clinicianKey
              ))
            )
              return noop("conflict", "credential-setup-incomplete");
            const membership = await createMembership(client, {
              organizationId: scope.target,
              personId: row.person_id,
              status: "active"
            });
            const role = await assignRole(client, {
              organizationId: scope.target,
              membershipId: membership.id,
              roleCode: "clinician",
              status: "active"
            });
            membershipId = membership.id;
            roleId = role.id;
          } else if (action === "suspend" || action === "expire" || action === "reinstate") {
            // Only change the dedicated membership created by this workflow.
            // Lock membership before slot rows; availability provisioning takes the same lock.
            const membership = await client.query<{ status: string }>(
              `SELECT status FROM nelyo_tenancy.organization_membership WHERE id=$1 AND organization_id=$2
                 AND person_id=$3 AND status IN ('active','suspended') FOR UPDATE`,
              [membershipId, scope.target, row.person_id]
            );
            const roles = await client.query<{ id: string; role_code: string; status: string }>(
              "SELECT id,role_code,status FROM nelyo_tenancy.role_assignment WHERE membership_id=$1 AND organization_id=$2 FOR UPDATE",
              [membershipId, scope.target]
            );
            const ownerRole = roles.rows.find(
              (r) => r.id === roleId && r.role_code === "clinician"
            );
            const clinicalRoles = roles.rows.filter(
              (r) => personaIdForRoleCode(r.role_code) === "clinician"
            );
            const unrelatedActive = roles.rows.some(
              (r) => personaIdForRoleCode(r.role_code) !== "clinician" && r.status === "active"
            );
            if (membership.rowCount !== 1 || !ownerRole)
              return noop("conflict", "membership-state-conflict");
            if (action === "suspend" || action === "expire") {
              if (membership.rows[0].status !== "active" || ownerRole.status !== "active")
                return noop("conflict", "membership-state-conflict");
              // Remove all clinical capacities (including historic role aliases)
              // but leave unrelated role assignments alone. A clinician-only
              // membership is suspended; a mixed-role one retains its nonclinical
              // access. Existing sessions for the target tenant still expire.
              const activeClinicalIds = clinicalRoles
                .filter((r) => r.status === "active")
                .map((r) => r.id);
              await client.query(
                "UPDATE nelyo_tenancy.role_assignment SET status='suspended',updated_at=NOW() WHERE id=ANY($1::uuid[]) AND organization_id=$2",
                [activeClinicalIds, scope.target]
              );
              if (!unrelatedActive)
                await client.query(
                  "UPDATE nelyo_tenancy.organization_membership SET status='suspended',updated_at=NOW() WHERE id=$1 AND organization_id=$2",
                  [membershipId, scope.target]
                );
            } else {
              if (
                ownerRole.status !== "suspended" ||
                clinicalRoles.some((r) => r.status === "active")
              )
                return noop("conflict", "membership-state-conflict");
              // Never silently restore someone else's active role in an otherwise
              // suspended membership. That needs separate clinic management.
              if (membership.rows[0].status === "suspended" && unrelatedActive)
                return noop("conflict", "membership-state-conflict");
              if (
                !(await clinicianFactorReady(
                  client,
                  scope.target,
                  row.account_id,
                  scope.clinicianKey
                ))
              )
                return noop("conflict", "credential-setup-incomplete");
              await client.query(
                "UPDATE nelyo_tenancy.role_assignment SET status='active',updated_at=NOW() WHERE id=$1 AND organization_id=$2",
                [roleId, scope.target]
              );
              if (membership.rows[0].status === "suspended")
                await client.query(
                  "UPDATE nelyo_tenancy.organization_membership SET status='active',updated_at=NOW() WHERE id=$1 AND organization_id=$2",
                  [membershipId, scope.target]
                );
            }
            if (action === "suspend" || action === "expire") {
              await client.query(
                `UPDATE nelyo_identity.session SET status='revoked',updated_at=NOW(),revoked_at=NOW()
                   WHERE user_account_id=$1 AND active_tenant_id=$2 AND status='active'`,
                [row.account_id, scope.target]
              );
              await client.query(
                `UPDATE nelyo_identity.clinician_mfa_challenge SET consumed_at=NOW()
                  WHERE user_account_id=$1 AND tenant_id=$2 AND consumed_at IS NULL`,
                [row.account_id, scope.target]
              );
              // Existing appointments require separate operational handling; do not silently cancel care.
              await client.query(
                `UPDATE nelyo_appointment.availability_slot SET status='closed',updated_at=NOW()
                  WHERE clinician_ref=$1 AND organization_ref=$2 AND status='open'`,
                [row.person_id, scope.target]
              );
            }
          }
          const updated = await client.query<AppRow>(
            `UPDATE nelyo_foundation.synthetic_clinician_application SET state=$3,version=version+1,
               membership_id=$4,role_assignment_id=$5,updated_at=NOW(),
               credential_expired_at=CASE WHEN $8='expire' THEN NOW() WHEN $8='reinstate' THEN NULL ELSE credential_expired_at END
               WHERE tenant_id=$1 AND id=$2 AND version=$6 AND state=$7 RETURNING ${internalColumns}`,
            [scope.target, id, step.to, membershipId, roleId, input.version, step.from, action]
          );
          if (!updated.rows[0]) throw new Error("Locked application update failed");
          await client.query(
            "INSERT INTO nelyo_foundation.synthetic_clinician_application_history(application_id,version,actor_account_id,action,reason,state) VALUES($1,$2,$3,$4,$5,$6)",
            [id, updated.rows[0].version, ctx.identity.accountId, action, step.reason, step.to]
          );
          return {
            result: publicResult(updated.rows[0]),
            audit: {
              outcome: "committed",
              safeDetails: { reasonCode: step.reason, version: updated.rows[0].version }
            }
          };
        }
      });
      return result;
    }
  };
}
