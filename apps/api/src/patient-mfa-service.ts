import { createHmac, randomUUID } from "node:crypto";
import type { ClientBase, Pool } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand,
  countRecentAuthenticationFailures,
  getPasswordCredentialByUserAccountId,
  lockAccountForPasswordSession,
  recordAuthenticationEvent,
  revokeSessionsForAccount
} from "@nelyohealth/database";
import type { ActingContext } from "./acting-context-resolver.js";
import { verifyPassword } from "./password-hashing.js";
import {
  createPatientTotpSeed,
  matchPatientCode,
  openPatientTotp,
  patientTotpEnrollmentSecret,
  sealPatientTotp
} from "./patient-totp.js";

const maxFailures = 5;
const windowMs = 15 * 60_000;
const enrollmentMs = 10 * 60_000;

function configKey(): Buffer | null {
  const raw = process.env.NELYO_PATIENT_MFA_KEY;
  if (
    process.env.RENDER ||
    ![undefined, "127.0.0.1", "::1"].includes(process.env.HOST) ||
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.NELYO_LOCAL_PATIENT_MFA !== "1" ||
    !raw ||
    !/^[0-9a-fA-F]{64}$/.test(raw)
  )
    return null;
  if (raw.toLowerCase() === process.env.NELYO_CLINICIAN_MFA_KEY?.toLowerCase()) return null;
  return Buffer.from(raw, "hex");
}
interface Factor {
  secret_box: string;
  last_accepted_step: string;
  failures: number;
  window_started_at: Date | null;
}
async function factor(client: ClientBase, id: string): Promise<Factor | undefined> {
  return (
    await client.query<Factor>(
      "SELECT secret_box,last_accepted_step,failures,window_started_at FROM nelyo_identity.patient_totp WHERE user_account_id=$1 AND revoked_at IS NULL FOR UPDATE",
      [id]
    )
  ).rows[0];
}
async function event(
  client: ClientBase,
  id: string,
  result: "success" | "failure",
  reasonCode: string
) {
  await recordAuthenticationEvent(client, { userAccountId: id, result, method: "mfa", reasonCode });
}

/** Called only under the account lock within password-backed session issuance. */
export async function verifyPatientFactorForLogin(
  client: ClientBase,
  id: string,
  code?: string
): Promise<"none" | "verified" | "denied"> {
  const current = await factor(client, id);
  if (!current) return "none";
  const key = configKey();
  if (!key) return "denied"; // Existing factors remain enforced even if configuration is disabled.
  const now = Date.now();
  const opened = current.window_started_at?.getTime() ?? 0;
  const failures = now - opened < windowMs ? current.failures : 0;
  if (failures >= maxFailures) return "denied";
  let step: number | null;
  try {
    step = matchPatientCode(
      openPatientTotp(current.secret_box, key, id),
      code ?? "",
      now,
      Number(current.last_accepted_step)
    );
  } catch {
    return "denied";
  }
  if (step === null) {
    await client.query(
      "UPDATE nelyo_identity.patient_totp SET failures=$2,window_started_at=$3 WHERE user_account_id=$1",
      [id, failures + 1, new Date(failures ? opened : now)]
    );
    await event(client, id, "failure", "patient-authenticator-not-accepted");
    return "denied";
  }
  await client.query(
    "UPDATE nelyo_identity.patient_totp SET last_accepted_step=$2,failures=0,window_started_at=NULL WHERE user_account_id=$1",
    [id, step]
  );
  await event(client, id, "success", "patient-authenticator-verified");
  return "verified";
}

function binding(key: Buffer, hash: string) {
  return createHmac("sha256", key)
    .update("patient-enrollment:" + hash)
    .digest("hex");
}
interface Pending {
  secret_box: string;
  password_binding: string;
  expires_at: Date;
  failures: number;
}
export function createPatientMfaService(pool: Pool) {
  const localScope =
    pool.options.host === "127.0.0.1" &&
    !pool.options.ssl &&
    /^nelyohealth_synthetic_[a-z0-9_]+$/.test(pool.options.database ?? "");

  const transaction = new PgTransactionAdapter(pool);
  const outbox = new PgOutboxStore<Record<string, unknown>>(pool);
  const auditSink = new PgAuditSink();
  const externalCallPolicy = new ExternalCallPolicy();

  async function withAccount<T>(
    context: ActingContext,
    password: string,
    action: "start" | "confirm" | "disable",
    work: (client: ClientBase, key: Buffer, id: string, hash: string) => Promise<T>
  ): Promise<T | null> {
    const key = localScope ? configKey() : null;
    if (
      !key ||
      context.sessionStatus !== "active" ||
      context.workspace !== "personal" ||
      context.persona.actorRole !== "patient" ||
      !password ||
      password.length > 128
    )
      return null;
    const id = context.identity.accountId;
    const credential = await pool.connect().then(async (client) => {
      try {
        return await getPasswordCredentialByUserAccountId(client, id);
      } finally {
        client.release();
      }
    });
    if (!credential) return null;
    // Slow password hashing occurs before the transaction. The current hash is rechecked under the account lock.
    const valid = await verifyPassword(password, {
      hash: credential.passwordHash,
      algorithm: credential.algorithm
    });
    const requestId = randomUUID();
    const { result } = await runTransactionalCommand({
      transaction,
      outbox,
      auditSink,
      externalCallPolicy,
      command: {
        name: "identity.patient-mfa." + action,
        action,
        aggregateId: id,
        actor: { accountRef: id, personaKind: "personal", actorRole: "patient", tenantRef: null },
        safeContext: {
          requestId,
          correlationId: requestId,
          idempotencyKey: requestId,
          operationTag: "identity.patient-mfa." + action
        }
      },
      work: async ({ client }) => {
        const denied = { result: null, audit: { outcome: "denied" } };
        if (!(await lockAccountForPasswordSession(client, id, credential.passwordHash)))
          return denied;
        const owned = await client.query(
          `SELECT s.id FROM nelyo_identity.session s JOIN nelyo_identity.user_account a ON a.id=s.user_account_id
           WHERE s.id=$1 AND s.user_account_id=$2 AND s.active_tenant_id IS NULL AND s.status='active'
           AND s.expires_at>NOW() AND a.patient_self_service=TRUE FOR UPDATE OF s`,
          [context.sessionId, id]
        );
        if (
          !owned.rowCount ||
          (await countRecentAuthenticationFailures(
            client,
            id,
            new Date(Date.now() - windowMs).toISOString()
          )) >= maxFailures
        )
          return denied;
        if (!valid) {
          await event(client, id, "failure", "patient-mfa-reauthentication-failed");
          return denied;
        }
        const outcome = await work(client, key, id, credential.passwordHash);
        // Never place passwords, TOTP seeds, enrollment payloads or recovery data in audit details.
        return { result: outcome, audit: { outcome: outcome === null ? "denied" : "committed" } };
      }
    });
    return result;
  }
  return {
    async status(context: ActingContext) {
      if (
        !localScope ||
        !configKey() ||
        context.sessionStatus !== "active" ||
        context.workspace !== "personal" ||
        context.persona.actorRole !== "patient"
      )
        return null;
      const { rows } = await pool.query<{ active: boolean }>(
        "SELECT EXISTS(SELECT 1 FROM nelyo_identity.patient_totp WHERE user_account_id=$1 AND revoked_at IS NULL) AS active",
        [context.identity.accountId]
      );
      return { enabled: rows[0]?.active ?? false };
    },
    async cancel(context: ActingContext) {
      if (
        !localScope ||
        !configKey() ||
        context.sessionStatus !== "active" ||
        context.workspace !== "personal" ||
        context.persona.actorRole !== "patient"
      )
        return null;
      const id = context.identity.accountId;
      const requestId = randomUUID();
      const { result } = await runTransactionalCommand({
        transaction,
        outbox,
        auditSink,
        externalCallPolicy,
        command: {
          name: "identity.patient-mfa.cancel",
          action: "cancel",
          aggregateId: id,
          actor: { accountRef: id, personaKind: "personal", actorRole: "patient", tenantRef: null },
          safeContext: {
            requestId,
            correlationId: requestId,
            idempotencyKey: requestId,
            operationTag: "identity.patient-mfa.cancel"
          }
        },
        work: async ({ client }) => {
          const denied = { result: null, audit: { outcome: "denied" } };
          // Serialize with enrollment confirmation and password-backed session issuance.
          const account = await client.query(
            "SELECT id FROM nelyo_identity.user_account WHERE id=$1 AND status='active' AND patient_self_service=TRUE FOR UPDATE",
            [id]
          );
          if (!account.rowCount) return denied;
          const session = await client.query(
            "SELECT id FROM nelyo_identity.session WHERE id=$1 AND user_account_id=$2 AND status='active' AND active_tenant_id IS NULL AND expires_at>NOW() FOR UPDATE",
            [context.sessionId, id]
          );
          if (!session.rowCount) return denied;
          const cancelled = await client.query(
            "DELETE FROM nelyo_identity.patient_totp_enrollment WHERE user_account_id=$1 AND session_id=$2",
            [id, context.sessionId]
          );
          return cancelled.rowCount
            ? { result: { cancelled: true }, audit: { outcome: "committed" } }
            : denied;
        }
      });
      return result;
    },
    start(context: ActingContext, password: string) {
      return withAccount(context, password, "start", async (client, key, id, hash) => {
        if (await factor(client, id)) return null;
        const seed = createPatientTotpSeed();
        await client.query(
          `INSERT INTO nelyo_identity.patient_totp_enrollment(user_account_id,session_id,secret_box,password_binding,expires_at)
           VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_account_id) DO UPDATE SET session_id=EXCLUDED.session_id,secret_box=EXCLUDED.secret_box,
           password_binding=EXCLUDED.password_binding,issued_at=NOW(),expires_at=EXCLUDED.expires_at,failures=0`,
          [
            id,
            context.sessionId,
            sealPatientTotp(seed, key, id),
            binding(key, hash),
            new Date(Date.now() + enrollmentMs)
          ]
        );
        return { secret: patientTotpEnrollmentSecret(seed) };
      });
    },
    confirm(context: ActingContext, password: string, code: string) {
      return withAccount(context, password, "confirm", async (client, key, id, hash) => {
        if (await factor(client, id)) return null;
        const pending = (
          await client.query<Pending>(
            "SELECT secret_box,password_binding,expires_at,failures FROM nelyo_identity.patient_totp_enrollment WHERE user_account_id=$1 AND session_id=$2 FOR UPDATE",
            [id, context.sessionId]
          )
        ).rows[0];
        if (
          !pending ||
          pending.expires_at.getTime() <= Date.now() ||
          pending.failures >= maxFailures ||
          pending.password_binding !== binding(key, hash)
        )
          return null;
        const step = matchPatientCode(
          openPatientTotp(pending.secret_box, key, id),
          code,
          Date.now(),
          -1
        );
        if (step === null) {
          await client.query(
            "UPDATE nelyo_identity.patient_totp_enrollment SET failures=failures+1 WHERE user_account_id=$1",
            [id]
          );
          await event(client, id, "failure", "patient-mfa-enrollment-not-accepted");
          return null;
        }
        await client.query(
          `INSERT INTO nelyo_identity.patient_totp(user_account_id,secret_box,last_accepted_step) VALUES($1,$2,$3)
           ON CONFLICT(user_account_id) DO UPDATE SET secret_box=EXCLUDED.secret_box,last_accepted_step=EXCLUDED.last_accepted_step,
           enrolled_at=NOW(),revoked_at=NULL,failures=0,window_started_at=NULL`,
          [id, pending.secret_box, step]
        );
        await client.query(
          "DELETE FROM nelyo_identity.patient_totp_enrollment WHERE user_account_id=$1",
          [id]
        );
        await revokeSessionsForAccount(client, id);
        await event(client, id, "success", "patient-mfa-enrolled-sessions-revoked");
        return { enabled: true, signInRequired: true };
      });
    },
    disable(context: ActingContext, password: string, code: string) {
      return withAccount(context, password, "disable", async (client, _key, id) => {
        if ((await verifyPatientFactorForLogin(client, id, code)) !== "verified") return null;
        await client.query(
          "UPDATE nelyo_identity.patient_totp SET revoked_at=NOW() WHERE user_account_id=$1",
          [id]
        );
        await revokeSessionsForAccount(client, id);
        await event(client, id, "success", "patient-mfa-revoked-sessions-revoked");
        return { enabled: false, signInRequired: true };
      });
    }
  };
}
export type PatientMfaService = ReturnType<typeof createPatientMfaService>;
