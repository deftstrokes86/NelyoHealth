import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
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
  storeClinicianChallenge
} from "@nelyohealth/database";
import { personaIdForRoleCode } from "./acting-context-resolver.js";
import { matchClinicianCode, openClinicianTotp } from "./clinician-totp.js";
import { verifyPassword } from "./password-hashing.js";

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
  return {
    enabled: config !== null,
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
      if (!config || !tokenPattern.test(token) || !/^\d{6}$/.test(code)) return null;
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
