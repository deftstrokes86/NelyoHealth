import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { appendFile } from "node:fs/promises";
import type { Pool, PoolClient } from "pg";
import {
  cancelClinicianChallenge,
  consumeClinicianChallenge,
  countRecentAuthenticationFailures,
  createSession,
  ExternalCallPolicy,
  findUserAccountByLoginEmail,
  getUserAccountById,
  getOrganizationById,
  getPasswordCredentialByUserAccountId,
  listMembershipsForPerson,
  listRoleAssignmentsForMembership,
  loadClinicianChallenge,
  loadClinicianFactor,
  lockAccountForPasswordSession,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  recordAuthenticationEvent,
  recordClinicianCodeFailure,
  runTransactionalCommand,
  revokeSessionsForAccount,
  storeClinicianChallenge
} from "@nelyohealth/database";
import { personaIdForRoleCode } from "./acting-context-resolver.js";
import { matchClinicianCode, openClinicianTotp, sealClinicianTotp } from "./clinician-totp.js";
import { patientTotpEnrollmentSecret } from "./patient-totp.js";
import { hashPassword, verifyPassword } from "./password-hashing.js";
import { currentAccountSettings } from "./local-synthetic/account-settings-service.js";
import { localUuid } from "./local-synthetic/synthetic-identity-rules.js";

const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
const tenantPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const dummyCredential = {
  hash: `${"00".repeat(16)}:${"00".repeat(64)}`,
  algorithm: "scrypt-n16384-r8-p1"
};
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const windowStart = () => new Date(Date.now() - 15 * 60_000).toISOString();

export function clinicianMfaConfig(env: NodeJS.ProcessEnv) {
  if (
    env.NELYO_CLINICIAN_MFA_ENABLED !== "1" ||
    !["local", "staging"].includes(env.NELYO_DEPLOYMENT_ENV ?? "")
  )
    return null;
  const tenantId = env.NELYO_CLINICIAN_MFA_TENANT_ID;
  const raw = env.NELYO_CLINICIAN_MFA_KEY;
  if (!tenantId || !tenantPattern.test(tenantId) || !raw || !/^[0-9a-f]{64}$/i.test(raw))
    return null;
  return { tenantId, key: Buffer.from(raw, "hex") };
}

async function hasStaffRole(
  client: PoolClient,
  personId: string,
  tenantId: string,
  role:
    | "clinician"
    | "platform-admin"
    | "pharmacist"
    | "organization-admin"
    | "pharmacy-operations"
    | "lab-technician"
) {
  const org = await getOrganizationById(client, tenantId);
  if (org?.status !== "active") return false;
  const membership = (await listMembershipsForPerson(client, personId)).find(
    (m) => m.status === "active" && m.organizationId === tenantId
  );
  if (!membership) return false;
  if (role === "pharmacist" || role === "pharmacy-operations") {
    const credential = await client.query(
      "SELECT c.account_id FROM nelyo_marketplace.synthetic_pharmacy_staff_credential c JOIN nelyo_identity.user_account a ON a.id=c.account_id WHERE a.person_id=$1 AND c.pharmacy_org_id=$2 AND c.status='verified-fixture' AND c.staff_kind=$3",
      [personId, tenantId, role]
    );
    if (credential.rowCount !== 1) return false;
  }

  if (role === "lab-technician") {
    const credential = await client.query(
      "SELECT 1 FROM nelyo_marketplace.synthetic_lab_staff s JOIN nelyo_marketplace.synthetic_lab_branch b ON b.branch_id=s.branch_id JOIN nelyo_identity.user_account a ON a.id=s.account_id WHERE a.person_id=$1 AND b.lab_org_id=$2 AND b.verified AND s.verified",
      [personId, tenantId]
    );
    if (!credential.rowCount) return false;
  }
  return (await listRoleAssignmentsForMembership(client, membership.id)).some(
    (a) => a.status === "active" && personaIdForRoleCode(a.roleCode) === role
  );
}

export function createClinicianMfaService(pool: Pool) {
  return createStaffMfaService(pool, clinicianMfaConfig(process.env), "clinician");
}

// The operator tenant and key must be distinct from all clinical and personal
// enrollment settings. Never make it a second path into a clinician tenant.
export function localOperatorMfaConfig(pool: Pool) {
  const env = process.env;
  const tenantId = env.NELYO_LOCAL_OPERATOR_TENANT;
  const raw = env.NELYO_LOCAL_OPERATOR_MFA_KEY;
  const enabled =
    env.NELYO_DEPLOYMENT_ENV === "local" &&
    env.NELYO_LOCAL_OPERATOR_MFA === "1" &&
    !env.RENDER &&
    [undefined, "127.0.0.1", "::1"].includes(env.HOST) &&
    pool.options.host === "127.0.0.1" &&
    !pool.options.ssl &&
    /^nelyohealth_synthetic_[a-z0-9_]+$/.test(pool.options.database ?? "") &&
    tenantId &&
    tenantPattern.test(tenantId) &&
    tenantId !== env.NELYO_CLINICIAN_MFA_TENANT_ID &&
    raw &&
    /^[0-9a-f]{64}$/i.test(raw) &&
    ![env.NELYO_CLINICIAN_MFA_KEY, env.NELYO_PATIENT_MFA_KEY].some(
      (v) => v?.toLowerCase() === raw.toLowerCase()
    );
  return enabled ? { tenantId, key: Buffer.from(raw, "hex") } : null;
}

export function createLocalOperatorMfaService(pool: Pool) {
  return createStaffMfaService(pool, localOperatorMfaConfig(pool), "platform-admin");
}

function pharmacyMfaConfig(pool: Pool) {
  const env = process.env,
    tenantId = env.NELYO_LOCAL_PHARMACY_TENANT,
    raw = env.NELYO_LOCAL_PHARMACY_MFA_KEY;
  const enabled =
    env.NELYO_LOCAL_PHARMACY === "1" &&
    env.NELYO_DEPLOYMENT_ENV === "local" &&
    !env.RENDER &&
    pool.options.host === "127.0.0.1" &&
    !pool.options.ssl &&
    /^nelyohealth_synthetic_[a-z0-9_]+$/.test(pool.options.database ?? "") &&
    [undefined, "127.0.0.1", "::1"].includes(env.HOST) &&
    tenantId &&
    tenantPattern.test(tenantId) &&
    tenantId !== env.NELYO_CLINICIAN_MFA_TENANT_ID &&
    tenantId !== env.NELYO_LOCAL_OPERATOR_TENANT &&
    raw &&
    /^[0-9a-f]{64}$/i.test(raw) &&
    ![
      env.NELYO_CLINICIAN_MFA_KEY,
      env.NELYO_PATIENT_MFA_KEY,
      env.NELYO_LOCAL_OPERATOR_MFA_KEY
    ].some((v) => v?.toLowerCase() === raw.toLowerCase());
  return enabled ? { tenantId, key: Buffer.from(raw, "hex") } : null;
}
export function createLocalPharmacistMfaService(pool: Pool) {
  return createStaffMfaService(pool, pharmacyMfaConfig(pool), "pharmacist");
}
export function createLocalPharmacyOperationsMfaService(pool: Pool) {
  return createStaffMfaService(pool, pharmacyMfaConfig(pool), "pharmacy-operations");
}
export function createLocalPharmacyAdminMfaService(pool: Pool) {
  return createStaffMfaService(pool, pharmacyMfaConfig(pool), "organization-admin");
}

export function createLocalLaboratoryMfaService(
  pool: Pool,
  role: "lab-technician" | "organization-admin"
) {
  const env = process.env,
    tenantId = env.NELYO_LOCAL_LABORATORY_TENANT,
    raw = env.NELYO_LOCAL_LABORATORY_MFA_KEY;
  const enabled =
    env.NELYO_LOCAL_DIAGNOSTICS === "1" &&
    env.NELYO_DEPLOYMENT_ENV === "local" &&
    !env.RENDER &&
    pool.options.host === "127.0.0.1" &&
    !pool.options.ssl &&
    /^nelyohealth_synthetic_[a-z0-9_]+$/.test(pool.options.database ?? "") &&
    [undefined, "127.0.0.1", "::1"].includes(env.HOST) &&
    tenantId &&
    tenantPattern.test(tenantId) &&
    ![
      env.NELYO_CLINICIAN_MFA_TENANT_ID,
      env.NELYO_LOCAL_OPERATOR_TENANT,
      env.NELYO_LOCAL_PHARMACY_TENANT
    ].includes(tenantId) &&
    raw &&
    /^[0-9a-f]{64}$/i.test(raw) &&
    ![
      env.NELYO_CLINICIAN_MFA_KEY,
      env.NELYO_PATIENT_MFA_KEY,
      env.NELYO_LOCAL_OPERATOR_MFA_KEY,
      env.NELYO_LOCAL_PHARMACY_MFA_KEY
    ].some((v) => v?.toLowerCase() === raw.toLowerCase());
  return createStaffMfaService(
    pool,
    enabled ? { tenantId, key: Buffer.from(raw, "hex") } : null,
    role
  );
}

function createStaffMfaService(
  pool: Pool,
  config: ReturnType<typeof clinicianMfaConfig>,
  role:
    | "clinician"
    | "platform-admin"
    | "pharmacist"
    | "organization-admin"
    | "pharmacy-operations"
    | "lab-technician"
) {
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  async function withClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      return await fn(client);
    } finally {
      client.release();
    }
  }
  function command(action: string, accountId: string, tenantId: string) {
    const id = randomUUID();
    return {
      name: `identity.${role === "clinician" ? "clinician" : role === "pharmacist" ? "pharmacist" : role === "organization-admin" ? "pharmacy-admin" : role === "pharmacy-operations" ? "pharmacy-operations" : role === "lab-technician" ? "laboratory" : "operator"}-mfa.${action}`,
      action,
      aggregateId: accountId,
      actor: {
        accountRef: accountId,
        personaKind: "staff",
        actorRole: role,
        tenantRef: tenantId
      },
      safeContext: { requestId: id, correlationId: id, idempotencyKey: id, operationTag: action }
    };
  }
  const binding = (key: Buffer, passwordHash: string, accountId: string, tenantId: string) =>
    createHmac("sha256", key)
      .update(JSON.stringify(["password-binding", accountId, tenantId, passwordHash]))
      .digest("hex");
  const recoveryEnabled = () =>
    config !== null &&
    process.env.NELYO_DEPLOYMENT_ENV === "local" &&
    process.env.NELYO_LOCAL_STAFF_RECOVERY === "1" &&
    !process.env.RENDER &&
    [undefined, "127.0.0.1", "::1"].includes(process.env.HOST) &&
    pool.options.host === "127.0.0.1" &&
    !pool.options.ssl &&
    /^nelyohealth_synthetic_[a-z0-9_]+$/.test(pool.options.database ?? "");
  const fictionalEmail = (value: string) =>
    /^[-a-z0-9._+]+@example\.(invalid|test)$/i.test(value) && value.length <= 254;
  const passwordRecoveryEnabled = () => {
    if (
      !recoveryEnabled() ||
      process.env.NELYO_LOCAL_STAFF_PASSWORD_RECOVERY !== "1" ||
      !process.env.NELYO_SYNTHETIC_AUTH_MAIL_FILE ||
      !process.env.NELYO_PATIENT_EMAIL_ORIGIN
    )
      return false;
    try {
      const origin = new URL(process.env.NELYO_PATIENT_EMAIL_ORIGIN);
      return (
        ["http:", "https:"].includes(origin.protocol) &&
        origin.hostname === "127.0.0.1" &&
        origin.pathname === "/" &&
        !origin.username &&
        !origin.password &&
        !origin.search &&
        !origin.hash
      );
    } catch {
      return false;
    }
  };
  const passwordProofDigest = (key: Buffer, accountId: string, tenantId: string, token: string) =>
    createHmac("sha256", key)
      .update(JSON.stringify(["staff-password-recovery-v1", accountId, tenantId, role, token]))
      .digest("hex");
  async function verifiedSecondary(
    client: PoolClient,
    personId: string,
    login: string,
    email: string
  ) {
    if (email.toLowerCase() === login.toLowerCase() || !fictionalEmail(email)) return null;
    const r = await client.query<{ id: string; value: string }>(
      `SELECT id,value FROM nelyo_identity.contact_point
      WHERE person_id=$1 AND kind='email' AND lower(value)=lower($2) AND verified
      AND NOT EXISTS(SELECT 1 FROM nelyo_identity.contact_point other WHERE other.person_id<>$1 AND other.kind='email' AND lower(other.value)=lower($2) AND other.verified)
      FOR SHARE`,
      [personId, email]
    );
    return r.rows.length === 1 ? r.rows[0] : null;
  }
  const recoveryDigest = (key: Buffer, accountId: string, tenantId: string, code: string) =>
    createHmac("sha256", key)
      .update(JSON.stringify(["staff-recovery-v1", accountId, tenantId, role, code]))
      .digest("hex");
  async function recoveryWork<T>(
    scope: { accountId: string; sessionId: string },
    password: string,
    action: string,
    fn: (client: PoolClient, tenantId: string, key: Buffer, hash: string) => Promise<T | null>
  ): Promise<T | null> {
    if (
      !config ||
      !recoveryEnabled() ||
      !localUuid.test(scope.accountId) ||
      !localUuid.test(scope.sessionId) ||
      !password ||
      password.length > 128
    )
      return null;
    const { tenantId, key } = config,
      { accountId, sessionId } = scope;
    const { result } = await runTransactionalCommand({
      ...deps,
      command: command(action, accountId, tenantId),
      work: async ({ client }) => {
        const fail = { result: null, audit: { outcome: "noop" as const, safeDetails: {} } };
        const credential = await getPasswordCredentialByUserAccountId(client, accountId);
        if (
          !credential ||
          !(await lockAccountForPasswordSession(client, accountId, credential.passwordHash))
        )
          return fail;
        const account = await currentAccountSettings(
          client,
          { ...scope, staff: { tenantId, role } },
          true
        );
        if (
          !account ||
          !(await hasStaffRole(client, account.person_id, tenantId, role)) ||
          !(await loadClinicianFactor(client, accountId, tenantId, true))
        )
          return fail;
        const marker = await client.query(
          "SELECT 1 FROM nelyo_identity.staff_recovery_session WHERE session_id=$1 AND user_account_id=$2 AND tenant_id=$3 AND role_code=$4 AND expires_at>NOW() AND failures<5 AND EXISTS(SELECT 1 FROM nelyo_identity.clinician_totp f WHERE f.user_account_id=$2 AND f.tenant_id=$3 AND f.enrolled_at<=nelyo_identity.staff_recovery_session.expires_at-INTERVAL '10 minutes') FOR UPDATE",
          [sessionId, accountId, tenantId, role]
        );
        if (marker.rowCount !== 1) return fail;
        if (
          !(await verifyPassword(password, {
            hash: credential.passwordHash,
            algorithm: credential.algorithm
          }))
        ) {
          await client.query(
            "UPDATE nelyo_identity.staff_recovery_session SET failures=failures+1 WHERE session_id=$1",
            [sessionId]
          );
          await recordAuthenticationEvent(client, {
            userAccountId: accountId,
            tenantId,
            result: "failure",
            method: "password",
            reasonCode: "staff-replacement-proof-invalid"
          });
          return fail;
        }
        const value = await fn(client, tenantId, key, credential.passwordHash);
        return value === null
          ? fail
          : { result: value, audit: { outcome: "committed" as const, safeDetails: {} } };
      }
    });
    return result;
  }
  return {
    enabled: config !== null,
    recoveryEnabled,
    passwordRecoveryEnabled,
    async requestPasswordRecovery(email: string, secondary: string) {
      const accepted = { accepted: true };
      if (
        !config ||
        !passwordRecoveryEnabled() ||
        !fictionalEmail(email) ||
        !fictionalEmail(secondary)
      )
        return accepted;
      const { tenantId, key } = config;
      const initial = await withClient((db) => findUserAccountByLoginEmail(db, email.trim()));
      if (!initial || initial.status !== "active") return accepted;
      const accountId = initial.id,
        token = randomBytes(32).toString("base64url");
      const { result } = await runTransactionalCommand({
        ...deps,
        command: command("staff-password-recovery-request", accountId, tenantId),
        work: async ({ client }) => {
          const fail = { result: null, audit: { outcome: "noop" as const, safeDetails: {} } };
          const credential = await getPasswordCredentialByUserAccountId(client, accountId);
          if (
            !credential ||
            !(await lockAccountForPasswordSession(client, accountId, credential.passwordHash))
          )
            return fail;
          const account = await getUserAccountById(client, accountId);
          const factor = await loadClinicianFactor(client, accountId, tenantId, true);
          if (
            !account ||
            account.status !== "active" ||
            !fictionalEmail(account.loginEmail ?? "") ||
            !factor ||
            factor.recent_failures >= 5 ||
            !(await hasStaffRole(client, account.personId, tenantId, role)) ||
            (await countRecentAuthenticationFailures(client, accountId, windowStart())) >= 5
          )
            return fail;
          const contact = await verifiedSecondary(
            client,
            account.personId,
            account.loginEmail!,
            secondary
          );
          if (!contact) return fail;
          const issued = await client.query(
            `INSERT INTO nelyo_identity.staff_password_recovery AS existing(user_account_id,tenant_id,role_code,contact_id,digest,password_binding,expires_at)
            VALUES($1,$2,$3,$4,$5,$6,NOW()+INTERVAL '15 minutes') ON CONFLICT(user_account_id,tenant_id,role_code)
            DO UPDATE SET contact_id=EXCLUDED.contact_id,digest=EXCLUDED.digest,password_binding=EXCLUDED.password_binding,issued_at=NOW(),expires_at=EXCLUDED.expires_at,failures=0
            WHERE existing.expires_at<=NOW()`,
            [
              accountId,
              tenantId,
              role,
              contact.id,
              passwordProofDigest(key, accountId, tenantId, token),
              binding(key, credential.passwordHash, accountId, tenantId)
            ]
          );
          return issued.rowCount === 1
            ? { result: contact.value, audit: { outcome: "committed" as const, safeDetails: {} } }
            : fail;
        }
      });
      if (result) {
        try {
          await appendFile(
            process.env.NELYO_SYNTHETIC_AUTH_MAIL_FILE!,
            JSON.stringify({
              to: result,
              template: "staff-password-recovery",
              verificationCode: token
            }) + "\n",
            { mode: 0o600 }
          );
        } catch {
          /* Generic result: no account or delivery disclosure. */
        }
      }
      return accepted;
    },
    async completePasswordRecovery(
      email: string,
      token: string,
      proof: string,
      password: string
    ): Promise<boolean> {
      if (
        !config ||
        !passwordRecoveryEnabled() ||
        !fictionalEmail(email) ||
        !tokenPattern.test(token) ||
        password.length < 12 ||
        password.length > 128 ||
        !(/^[0-9a-f]{32}$/.test(proof) || /^\d{6}$/.test(proof))
      )
        return false;
      const { tenantId, key } = config;
      const account = await withClient((db) => findUserAccountByLoginEmail(db, email.trim()));
      if (!account || account.status !== "active") return false;
      const accountId = account.id,
        replacement = await hashPassword(password);
      const { result } = await runTransactionalCommand({
        ...deps,
        command: command("staff-password-recovery-complete", accountId, tenantId),
        work: async ({ client }) => {
          const fail = { result: false, audit: { outcome: "noop" as const, safeDetails: {} } };
          const credential = await getPasswordCredentialByUserAccountId(client, accountId);
          if (
            !credential ||
            !(await lockAccountForPasswordSession(client, accountId, credential.passwordHash))
          )
            return fail;
          const current = await getUserAccountById(client, accountId);
          const factor = await loadClinicianFactor(client, accountId, tenantId, true);
          if (
            !current ||
            current.status !== "active" ||
            !fictionalEmail(current.loginEmail ?? "") ||
            !factor ||
            factor.recent_failures >= 5 ||
            !(await hasStaffRole(client, current.personId, tenantId, role)) ||
            (await countRecentAuthenticationFailures(client, accountId, windowStart())) >= 5
          )
            return fail;
          const challenge = (
            await client.query<{ contact_id: string; value: string; password_binding: string }>(
              `SELECT r.contact_id,c.value,r.password_binding FROM nelyo_identity.staff_password_recovery r
            JOIN nelyo_identity.clinician_totp f ON f.user_account_id=r.user_account_id AND f.tenant_id=r.tenant_id
            JOIN nelyo_identity.contact_point c ON c.id=r.contact_id AND c.person_id=$4
            WHERE r.user_account_id=$1 AND r.tenant_id=$2 AND r.role_code=$3 AND r.digest=$5 AND r.expires_at>NOW() AND r.failures<5 AND EXISTS(SELECT 1 FROM nelyo_identity.clinician_totp f WHERE f.user_account_id=r.user_account_id AND f.tenant_id=r.tenant_id AND f.enrolled_at<=r.expires_at-INTERVAL '10 minutes') AND f.enrolled_at<=r.issued_at AND c.verified AND c.kind='email' FOR UPDATE OF r`,
              [
                accountId,
                tenantId,
                role,
                current.personId,
                passwordProofDigest(key, accountId, tenantId, token)
              ]
            )
          ).rows[0];
          if (
            !challenge ||
            challenge.password_binding !==
              binding(key, credential.passwordHash, accountId, tenantId)
          )
            return fail;
          const contact = await verifiedSecondary(
            client,
            current.personId,
            current.loginEmail!,
            challenge.value
          );
          if (!contact || contact.id !== challenge.contact_id) return fail;
          let accepted = false;
          if (/^[0-9a-f]{32}$/.test(proof)) {
            const unused = await client.query<{ n: string }>(
              `SELECT count(*)::text AS n FROM nelyo_identity.staff_recovery_code c JOIN nelyo_identity.clinician_totp f ON f.user_account_id=c.user_account_id AND f.tenant_id=c.tenant_id
              WHERE c.user_account_id=$1 AND c.tenant_id=$2 AND c.role_code=$3 AND c.used_at IS NULL AND c.created_at>=f.enrolled_at`,
              [accountId, tenantId, role]
            );
            if (Number(unused.rows[0]?.n) > 1) {
              const used = await client.query(
                `UPDATE nelyo_identity.staff_recovery_code c SET used_at=NOW() FROM nelyo_identity.clinician_totp f
                WHERE c.user_account_id=$1 AND c.tenant_id=$2 AND c.role_code=$3 AND c.digest=$4 AND c.used_at IS NULL AND f.user_account_id=c.user_account_id AND f.tenant_id=c.tenant_id AND c.created_at>=f.enrolled_at`,
                [accountId, tenantId, role, recoveryDigest(key, accountId, tenantId, proof)]
              );
              accepted = used.rowCount === 1;
            }
          } else {
            let step: number | null = null;
            try {
              const seed = openClinicianTotp(factor.secret_box, key, accountId, tenantId);
              try {
                step = matchClinicianCode(
                  seed,
                  proof,
                  Date.now(),
                  Number(factor.last_accepted_step)
                );
              } finally {
                seed.fill(0);
              }
            } catch {
              return fail;
            }
            if (step !== null) {
              const updated = await client.query(
                "UPDATE nelyo_identity.clinician_totp SET last_accepted_step=$3,failures=0,window_started_at=NULL WHERE user_account_id=$1 AND tenant_id=$2 AND last_accepted_step<$3",
                [accountId, tenantId, step]
              );
              accepted = updated.rowCount === 1;
            }
          }
          if (!accepted) {
            await client.query(
              "UPDATE nelyo_identity.staff_password_recovery SET failures=failures+1 WHERE user_account_id=$1 AND tenant_id=$2 AND role_code=$3",
              [accountId, tenantId, role]
            );
            await recordAuthenticationEvent(client, {
              userAccountId: accountId,
              tenantId,
              result: "failure",
              method: "mfa",
              reasonCode: "staff-password-recovery-proof-invalid"
            });
            return fail;
          }
          const changed = await client.query(
            "UPDATE nelyo_identity.password_credential SET password_hash=$2,algorithm=$3,updated_at=NOW() WHERE user_account_id=$1 AND password_hash=$4",
            [accountId, replacement.hash, replacement.algorithm, credential.passwordHash]
          );
          if (changed.rowCount !== 1) throw new Error("Staff password changed");
          await client.query(
            "DELETE FROM nelyo_identity.staff_password_recovery WHERE user_account_id=$1",
            [accountId]
          );
          await client.query(
            "DELETE FROM nelyo_identity.staff_recovery_session WHERE user_account_id=$1",
            [accountId]
          );
          await client.query(
            "DELETE FROM nelyo_identity.clinician_mfa_challenge WHERE user_account_id=$1",
            [accountId]
          );
          await revokeSessionsForAccount(client, accountId);
          await recordAuthenticationEvent(client, {
            userAccountId: accountId,
            tenantId,
            result: "success",
            method: "mfa",
            reasonCode: "staff-password-recovery-completed"
          });
          return { result: true, audit: { outcome: "committed" as const, safeDetails: {} } };
        }
      });
      return result;
    },
    async recoveryStatus(scope: { accountId: string; sessionId: string }) {
      if (
        !config ||
        !recoveryEnabled() ||
        !localUuid.test(scope.accountId) ||
        !localUuid.test(scope.sessionId)
      )
        return null;
      const { tenantId } = config;
      return withClient(async (client) => {
        const account = await currentAccountSettings(client, {
          ...scope,
          staff: { tenantId, role }
        });
        const factor = await loadClinicianFactor(client, scope.accountId, tenantId);
        if (!account || !factor || !(await hasStaffRole(client, account.person_id, tenantId, role)))
          return null;
        const marker = (
          await client.query(
            "SELECT EXISTS(SELECT 1 FROM nelyo_identity.staff_totp_replacement p WHERE p.session_id=r.session_id AND p.expires_at>NOW()) AS pending FROM nelyo_identity.staff_recovery_session r WHERE r.session_id=$1 AND r.user_account_id=$2 AND r.tenant_id=$3 AND r.role_code=$4 AND r.expires_at>NOW() AND r.failures<5 AND EXISTS(SELECT 1 FROM nelyo_identity.clinician_totp f WHERE f.user_account_id=r.user_account_id AND f.tenant_id=r.tenant_id AND f.enrolled_at<=r.expires_at-INTERVAL '10 minutes')",
            [scope.sessionId, scope.accountId, tenantId, role]
          )
        ).rows[0];
        return {
          canIssue:
            factor.recent_failures < 5 &&
            (await countRecentAuthenticationFailures(client, scope.accountId, windowStart())) < 5,
          canReplace: !!marker,
          pending: marker?.pending === true
        };
      });
    },
    async recoveryCodes(
      scope: { accountId: string; sessionId: string },
      password: string,
      code: string
    ) {
      if (
        !config ||
        !recoveryEnabled() ||
        !localUuid.test(scope.accountId) ||
        !localUuid.test(scope.sessionId) ||
        !password ||
        password.length > 128 ||
        !/^\d{6}$/.test(code)
      )
        return null;
      const { tenantId, key } = config;
      const { accountId } = scope;
      const { result } = await runTransactionalCommand({
        ...deps,
        command: command("recovery-codes", accountId, tenantId),
        work: async ({ client }) => {
          const fail = { result: null, audit: { outcome: "noop" as const, safeDetails: {} } };
          const credential = await getPasswordCredentialByUserAccountId(client, accountId);
          if (
            !credential ||
            !(await lockAccountForPasswordSession(client, accountId, credential.passwordHash))
          )
            return fail;
          const account = await currentAccountSettings(
            client,
            { ...scope, staff: { tenantId, role } },
            true
          );
          const factor = await loadClinicianFactor(client, accountId, tenantId, true);
          if (
            !account ||
            !factor ||
            factor.recent_failures >= 5 ||
            !(await hasStaffRole(client, account.person_id, tenantId, role)) ||
            (await countRecentAuthenticationFailures(client, accountId, windowStart())) >= 5
          )
            return fail;
          let step: number | null = null;
          const verified = await verifyPassword(password, {
            hash: credential.passwordHash,
            algorithm: credential.algorithm
          });
          if (verified) {
            try {
              const seed = openClinicianTotp(factor.secret_box, key, accountId, tenantId);
              try {
                step = matchClinicianCode(
                  seed,
                  code,
                  Date.now(),
                  Number(factor.last_accepted_step)
                );
              } finally {
                seed.fill(0);
              }
            } catch {
              return fail;
            }
          }
          if (step === null) {
            await recordAuthenticationEvent(client, {
              userAccountId: accountId,
              tenantId,
              result: "failure",
              method: verified ? "mfa" : "password",
              reasonCode: "staff-recovery-proof-invalid"
            });
            return fail;
          }
          const update = await client.query(
            "UPDATE nelyo_identity.clinician_totp SET last_accepted_step=$3,failures=0,window_started_at=NULL WHERE user_account_id=$1 AND tenant_id=$2 AND revoked_at IS NULL AND last_accepted_step<$3",
            [accountId, tenantId, step]
          );
          if (update.rowCount !== 1) return fail;
          const codes = Array.from({ length: 8 }, () => randomBytes(16).toString("hex"));
          await client.query(
            "DELETE FROM nelyo_identity.staff_recovery_code WHERE user_account_id=$1 AND tenant_id=$2 AND role_code=$3",
            [accountId, tenantId, role]
          );
          for (const recovery of codes)
            await client.query(
              "INSERT INTO nelyo_identity.staff_recovery_code(user_account_id,tenant_id,role_code,digest) VALUES($1,$2,$3,$4)",
              [accountId, tenantId, role, recoveryDigest(key, accountId, tenantId, recovery)]
            );
          return {
            result: { recoveryCodes: codes },
            audit: { outcome: "committed" as const, safeDetails: {} }
          };
        }
      });
      return result;
    },
    recoverStart(scope: { accountId: string; sessionId: string }, password: string) {
      return recoveryWork(scope, password, "recover-start", async (client, tenantId, key, hash) => {
        const seed = randomBytes(20);
        try {
          await client.query(
            "INSERT INTO nelyo_identity.staff_totp_replacement(session_id,secret_box,password_binding,expires_at) SELECT session_id,$2,$3,expires_at FROM nelyo_identity.staff_recovery_session WHERE session_id=$1 ON CONFLICT(session_id) DO UPDATE SET secret_box=EXCLUDED.secret_box,password_binding=EXCLUDED.password_binding,expires_at=EXCLUDED.expires_at",
            [
              scope.sessionId,
              sealClinicianTotp(seed, key, scope.accountId, tenantId),
              binding(key, hash, scope.accountId, tenantId)
            ]
          );
          return { secret: patientTotpEnrollmentSecret(seed) };
        } finally {
          seed.fill(0);
        }
      });
    },
    recoverCancel(scope: { accountId: string; sessionId: string }, password: string) {
      return recoveryWork(scope, password, "recover-cancel", async (client) => {
        await client.query(
          "DELETE FROM nelyo_identity.staff_totp_replacement WHERE session_id=$1",
          [scope.sessionId]
        );
        return { cancelled: true };
      });
    },
    recoverConfirm(
      scope: { accountId: string; sessionId: string },
      password: string,
      code: string
    ) {
      if (!/^\d{6}$/.test(code)) return Promise.resolve(null);
      return recoveryWork(
        scope,
        password,
        "recover-confirm",
        async (client, tenantId, key, hash) => {
          const pending = (
            await client.query<{ secret_box: string; password_binding: string }>(
              "SELECT secret_box,password_binding FROM nelyo_identity.staff_totp_replacement WHERE session_id=$1 AND expires_at>NOW() FOR UPDATE",
              [scope.sessionId]
            )
          ).rows[0];
          if (
            !pending ||
            pending.password_binding !== binding(key, hash, scope.accountId, tenantId)
          )
            return null;
          let step: number | null;
          try {
            const seed = openClinicianTotp(pending.secret_box, key, scope.accountId, tenantId);
            try {
              step = matchClinicianCode(seed, code, Date.now(), -1);
            } finally {
              seed.fill(0);
            }
          } catch {
            return null;
          }
          if (step === null) {
            await client.query(
              "UPDATE nelyo_identity.staff_recovery_session SET failures=failures+1 WHERE session_id=$1",
              [scope.sessionId]
            );
            await recordAuthenticationEvent(client, {
              userAccountId: scope.accountId,
              tenantId,
              result: "failure",
              method: "mfa",
              reasonCode: "staff-replacement-proof-invalid"
            });
            return null;
          }
          const factor = await client.query(
            "UPDATE nelyo_identity.clinician_totp SET secret_box=$3,last_accepted_step=$4,enrolled_at=NOW(),failures=0,window_started_at=NULL WHERE user_account_id=$1 AND tenant_id=$2 AND revoked_at IS NULL",
            [scope.accountId, tenantId, pending.secret_box, step]
          );
          if (factor.rowCount !== 1) throw new Error("Staff authenticator changed");
          await client.query(
            "DELETE FROM nelyo_identity.staff_recovery_code WHERE user_account_id=$1",
            [scope.accountId]
          );
          await client.query(
            "DELETE FROM nelyo_identity.staff_recovery_session WHERE user_account_id=$1",
            [scope.accountId]
          );
          await client.query(
            "DELETE FROM nelyo_identity.clinician_mfa_challenge WHERE user_account_id=$1",
            [scope.accountId]
          );
          await revokeSessionsForAccount(client, scope.accountId);
          await recordAuthenticationEvent(client, {
            userAccountId: scope.accountId,
            tenantId,
            result: "success",
            method: "mfa",
            reasonCode: "staff-replacement-completed"
          });
          return { signInRequired: true };
        }
      );
    },
    async start(email: string, password: string): Promise<string | null> {
      if (
        !config ||
        !email ||
        email.length > 254 ||
        !password ||
        password.length > 128 ||
        ((role === "pharmacist" ||
          role === "organization-admin" ||
          role === "pharmacy-operations" ||
          role === "lab-technician") &&
          !email.toLowerCase().endsWith("@example.invalid"))
      )
        return null;
      const { tenantId, key } = config;
      const loaded = await withClient(async (db) => {
        const account = await findUserAccountByLoginEmail(db, email.trim());
        const failures = account
          ? await countRecentAuthenticationFailures(db, account.id, windowStart())
          : 0;
        const credential = account
          ? await getPasswordCredentialByUserAccountId(db, account.id)
          : null;
        return { account, credential, failures };
      });
      const { account, credential, failures } = loaded;
      if (failures >= 5) return null;
      const verified = await verifyPassword(
        password,
        credential
          ? { hash: credential.passwordHash, algorithm: credential.algorithm }
          : dummyCredential
      );
      if (!verified || !credential || account?.status !== "active") {
        if (account)
          await withClient((db) =>
            recordAuthenticationEvent(db, {
              userAccountId: account.id,
              tenantId,
              result: "failure",
              method: "password",
              reasonCode: "credentials-invalid"
            })
          );
        return null;
      }
      const challengeToken = randomBytes(32).toString("base64url");
      const { result } = await runTransactionalCommand({
        ...deps,
        command: command("start", account.id, tenantId),
        work: async ({ client }) => {
          const locked = await lockAccountForPasswordSession(
            client,
            account.id,
            credential.passwordHash
          );
          const factor = locked
            ? await loadClinicianFactor(client, account.id, tenantId, true)
            : null;
          const issued = Boolean(
            factor &&
            factor.recent_failures < 5 &&
            (await hasStaffRole(client, account.personId, tenantId, role)) &&
            (await storeClinicianChallenge(client, {
              accountId: account.id,
              tenantId,
              digest: digest(challengeToken),
              passwordBinding: binding(key, credential.passwordHash, account.id, tenantId)
            }))
          );
          return {
            result: issued,
            audit: { outcome: issued ? "committed" : "noop", safeDetails: {} }
          };
        }
      });
      return result ? challengeToken : null;
    },
    async cancel(token: string): Promise<void> {
      if (!config || !tokenPattern.test(token)) return;
      const { tenantId } = config;
      const tokenDigest = digest(token);
      const challenge = await withClient((db) => loadClinicianChallenge(db, tokenDigest, tenantId));
      if (!challenge) return;
      const accountId = challenge.user_account_id;
      await runTransactionalCommand({
        ...deps,
        command: command("cancel", accountId, tenantId),
        work: async ({ client }) => {
          const cancelled = await cancelClinicianChallenge(client, {
            accountId,
            tenantId,
            digest: tokenDigest
          });
          return {
            result: undefined,
            audit: { outcome: cancelled ? "committed" : "noop", safeDetails: {} }
          };
        }
      });
    },
    async complete(token: string, code: string): Promise<string | null> {
      const recovery = recoveryEnabled() && /^[0-9a-f]{32}$/.test(code);
      if (!config || !tokenPattern.test(token) || (!recovery && !/^\d{6}$/.test(code))) return null;
      const { tenantId, key } = config;
      const tokenDigest = digest(token);
      const initial = await withClient((db) => loadClinicianChallenge(db, tokenDigest, tenantId));
      if (!initial) return null;
      const accountId = initial.user_account_id;
      const { result } = await runTransactionalCommand({
        ...deps,
        command: command("complete", accountId, tenantId),
        work: async ({ client }) => {
          const fail = { result: null, audit: { outcome: "noop" as const, safeDetails: {} } };
          const credential = await getPasswordCredentialByUserAccountId(client, accountId);
          if (
            !credential ||
            !(await lockAccountForPasswordSession(client, accountId, credential.passwordHash))
          )
            return fail;
          const factor = await loadClinicianFactor(client, accountId, tenantId, true);
          const challenge = await loadClinicianChallenge(client, tokenDigest, tenantId, true);
          if (
            !factor ||
            factor.recent_failures >= 5 ||
            !challenge ||
            challenge.failures >= 5 ||
            !challenge.factor_predates_challenge
          )
            return fail;
          // Locked password state must match the first factor, even across password reset.
          const expected = binding(key, credential.passwordHash, accountId, tenantId);
          if (!timingSafeEqual(Buffer.from(expected), Buffer.from(challenge.password_binding)))
            return fail;
          const account = await getUserAccountById(client, accountId);
          if (
            !account ||
            account.status !== "active" ||
            !(await hasStaffRole(client, account.personId, tenantId, role))
          )
            return fail;
          if (recovery) {
            if (
              !/@example\.(invalid|test)$/.test(account.loginEmail ?? "") ||
              (await countRecentAuthenticationFailures(client, accountId, windowStart())) >= 5
            )
              return fail;
            const consumed = await client.query(
              "UPDATE nelyo_identity.staff_recovery_code c SET used_at=NOW() FROM nelyo_identity.clinician_totp f WHERE c.user_account_id=$1 AND c.tenant_id=$2 AND c.role_code=$3 AND c.digest=$4 AND c.used_at IS NULL AND f.user_account_id=c.user_account_id AND f.tenant_id=c.tenant_id AND c.created_at>=f.enrolled_at",
              [accountId, tenantId, role, recoveryDigest(key, accountId, tenantId, code)]
            );
            if (consumed.rowCount !== 1) {
              await recordClinicianCodeFailure(client, {
                accountId,
                tenantId,
                digest: tokenDigest
              });
              await recordAuthenticationEvent(client, {
                userAccountId: accountId,
                tenantId,
                result: "failure",
                method: "mfa",
                reasonCode: "staff-recovery-proof-invalid"
              });
              return fail;
            }
            if (
              !(await cancelClinicianChallenge(client, {
                accountId,
                tenantId,
                digest: tokenDigest
              }))
            )
              throw new Error("Staff recovery challenge changed");
            await revokeSessionsForAccount(client, accountId);
            const recovered = await createSession(client, {
              userAccountId: accountId,
              activeTenantId: tenantId,
              authLevel: "elevated",
              expiresAtIso: new Date(Date.now() + 8 * 60 * 60_000).toISOString()
            });
            await client.query(
              "DELETE FROM nelyo_identity.staff_recovery_session WHERE user_account_id=$1",
              [accountId]
            );
            await client.query(
              "INSERT INTO nelyo_identity.staff_recovery_session(session_id,user_account_id,tenant_id,role_code,expires_at) VALUES($1,$2,$3,$4,NOW()+INTERVAL '10 minutes')",
              [recovered.id, accountId, tenantId, role]
            );
            await recordAuthenticationEvent(client, {
              userAccountId: accountId,
              tenantId,
              result: "success",
              method: "mfa",
              reasonCode: "staff-recovery-accepted"
            });
            return {
              result: recovered.id,
              audit: { outcome: "committed" as const, safeDetails: {} }
            };
          }
          let seed: Buffer;
          try {
            seed = openClinicianTotp(factor.secret_box, key, accountId, tenantId);
          } catch {
            return fail;
          }
          let step: number | null;
          try {
            step = matchClinicianCode(seed, code, Date.now(), Number(factor.last_accepted_step));
          } finally {
            seed.fill(0);
          }
          if (step === null) {
            await recordClinicianCodeFailure(client, { accountId, tenantId, digest: tokenDigest });
            await recordAuthenticationEvent(client, {
              userAccountId: accountId,
              tenantId,
              result: "failure",
              method: "mfa",
              reasonCode: "authenticator-not-accepted"
            });
            return fail;
          }
          if (
            !(await consumeClinicianChallenge(client, {
              accountId,
              tenantId,
              digest: tokenDigest,
              step
            }))
          )
            return fail;
          const session = await createSession(client, {
            userAccountId: accountId,
            activeTenantId: tenantId,
            authLevel: "elevated",
            expiresAtIso: new Date(Date.now() + 8 * 60 * 60_000).toISOString()
          });
          await recordAuthenticationEvent(client, {
            userAccountId: accountId,
            tenantId,
            result: "success",
            method: "mfa"
          });
          return { result: session.id, audit: { outcome: "committed" as const, safeDetails: {} } };
        }
      });
      return result;
    }
  };
}
export type ClinicianMfaService = ReturnType<typeof createClinicianMfaService>;

/** Choose only the MFA configuration for the already-authenticated tenant and role. */
export function staffRecoveryForContext(
  pool: Pool,
  tenantId: string,
  role: string
): ClinicianMfaService | null {
  const env = process.env;
  if (role === "clinician" && tenantId === env.NELYO_CLINICIAN_MFA_TENANT_ID)
    return createClinicianMfaService(pool);
  if (role === "platform-admin" && tenantId === env.NELYO_LOCAL_OPERATOR_TENANT)
    return createLocalOperatorMfaService(pool);
  if (tenantId === env.NELYO_LOCAL_PHARMACY_TENANT) {
    if (role === "pharmacist") return createLocalPharmacistMfaService(pool);
    if (role === "pharmacy-operations") return createLocalPharmacyOperationsMfaService(pool);
    if (role === "organization-admin") return createLocalPharmacyAdminMfaService(pool);
  }
  if (
    tenantId === env.NELYO_LOCAL_LABORATORY_TENANT &&
    (role === "lab-technician" || role === "organization-admin")
  )
    return createLocalLaboratoryMfaService(pool, role);
  return null;
}
