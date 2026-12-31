import { randomUUID, randomBytes, createHash } from "node:crypto";
import { appendFile } from "node:fs/promises";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand,
  getPasswordCredentialByUserAccountId,
  lockAccountForPasswordSession,
  countRecentAuthenticationFailures,
  recordAuthenticationEvent
} from "@nelyohealth/database";
import { verifyPassword } from "../password-hashing.js";
import { currentAccountSettings } from "./account-settings-service.js";
import { localUuid } from "./synthetic-identity-rules.js";
type Scope = { accountId: string; sessionId: string; staff?: { tenantId: string; role: string } };
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export function createLocalContactVerificationService(
  pool: Pool,
  env: Readonly<Record<string, string | undefined>> = process.env
) {
  const mail = () => {
    if (
      env.NELYO_DEPLOYMENT_ENV !== "local" ||
      env.NELYO_LOCAL_ACCOUNT_SETTINGS !== "1" ||
      env.RENDER ||
      pool.options.host !== "127.0.0.1" ||
      pool.options.ssl ||
      !/^nelyohealth_synthetic_[a-z0-9_]+$/.test(pool.options.database ?? "") ||
      !env.NELYO_SYNTHETIC_AUTH_MAIL_FILE ||
      !env.NELYO_PATIENT_EMAIL_ORIGIN
    )
      return null;
    try {
      const origin = new URL(env.NELYO_PATIENT_EMAIL_ORIGIN);
      if (
        !["http:", "https:"].includes(origin.protocol) ||
        origin.hostname !== "127.0.0.1" ||
        origin.pathname !== "/" ||
        origin.username ||
        origin.password ||
        origin.search ||
        origin.hash
      )
        return null;
      return { file: env.NELYO_SYNTHETIC_AUTH_MAIL_FILE, origin };
    } catch {
      return null;
    }
  };
  const valid = (s: Scope) => localUuid.test(s.accountId) && localUuid.test(s.sessionId);
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  const command = (s: Scope, action: string) => {
    const id = randomUUID();
    const tag = "identity.local-contact." + action;
    return {
      name: tag,
      aggregateId: s.accountId,
      action,
      actor: {
        accountRef: s.accountId,
        personaKind: s.staff ? "staff" : "personal",
        actorRole: s.staff?.role ?? "patient",
        tenantRef: s.staff?.tenantId ?? null
      } as const,
      safeContext: { requestId: id, correlationId: id, idempotencyKey: id, operationTag: tag }
    };
  };
  return {
    async status(s: Scope) {
      if (!mail() || !valid(s)) return null;
      const account = await currentAccountSettings(pool, s);
      if (!account) return null;
      const r = await pool.query<{ email: string; expires_at: Date }>(
        "SELECT email,expires_at FROM nelyo_identity.local_contact_verification WHERE account_id=$1 AND consumed_at IS NULL AND expires_at>NOW()",
        [s.accountId]
      );
      const row = r.rows[0];
      const contacts = s.staff
        ? await pool.query<{ kind: string; value: string; verified: boolean }>(
            "SELECT kind,value,verified FROM nelyo_identity.contact_point WHERE person_id=$1 ORDER BY created_at",
            [account.person_id]
          )
        : null;
      return {
        pending: row ? { email: row.email, expiresAt: row.expires_at.toISOString() } : null,
        ...(contacts ? { contacts: contacts.rows } : {})
      };
    },
    async start(s: Scope, email: unknown, password: unknown) {
      const config = mail();
      if (!config || !valid(s)) return null;
      if (
        typeof email !== "string" ||
        email.length > 254 ||
        !/^[-a-z0-9._+]+@example\.(invalid|test)$/i.test(email) ||
        typeof password !== "string" ||
        !password ||
        password.length > 128
      )
        return { status: "denied" };
      const normalized = email.toLowerCase();
      const credential = await pool.connect().then(async (c) => {
        try {
          return await getPasswordCredentialByUserAccountId(c, s.accountId);
        } finally {
          c.release();
        }
      });
      if (!credential) return { status: "denied" };
      const passwordOk = await verifyPassword(password, {
        hash: credential.passwordHash,
        algorithm: credential.algorithm
      });
      const token = randomBytes(32).toString("base64url");
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        boolean
      >({
        ...deps,
        command: command(s, "start"),
        work: async ({ client }) => {
          const deny = (reasonCode: string) => ({
            result: false,
            audit: { outcome: "denied", safeDetails: { reasonCode } }
          });
          if (!(await lockAccountForPasswordSession(client, s.accountId, credential.passwordHash)))
            return deny("account-unavailable");
          const account = await currentAccountSettings(client, s, true);
          if (!account || account.login_email.toLowerCase() === normalized)
            return deny("contact-unavailable");
          if (
            (await countRecentAuthenticationFailures(
              client,
              s.accountId,
              new Date(Date.now() - 15 * 60_000).toISOString()
            )) >= 5
          )
            return deny("reauthentication-limited");
          if (!passwordOk) {
            await recordAuthenticationEvent(client, {
              userAccountId: s.accountId,
              result: "failure",
              method: "password",
              reasonCode: "contact-reauthentication-failed"
            });
            return deny("reauthentication-failed");
          }
          if (
            (
              await client.query(
                "SELECT 1 FROM nelyo_identity.contact_point WHERE person_id=$1 AND kind='email' AND lower(value)=$2 AND verified",
                [account.person_id, normalized]
              )
            ).rowCount
          )
            return deny("contact-unavailable");
          const r = await client.query(
            `INSERT INTO nelyo_identity.local_contact_verification AS current(account_id,email,digest,expires_at) VALUES($1,$2,$3,NOW()+INTERVAL '15 minutes')
      ON CONFLICT(account_id) DO UPDATE SET email=EXCLUDED.email,digest=EXCLUDED.digest,issued_at=NOW(),expires_at=EXCLUDED.expires_at,consumed_at=NULL WHERE current.issued_at<NOW()-INTERVAL '2 minutes'`,
            [s.accountId, normalized, digest(token)]
          );
          return {
            result: r.rowCount === 1,
            audit: {
              outcome: r.rowCount === 1 ? "committed" : "noop",
              safeDetails: { kind: "secondary-email" }
            }
          };
        }
      });
      if (!result) return { status: "denied" };
      try {
        const url = new URL("/account/settings", config.origin);
        url.hash = new URLSearchParams({ contactToken: token }).toString();
        const message = s.staff
          ? { to: normalized, template: "verify-staff-secondary-contact", verificationCode: token }
          : { to: normalized, template: "verify-secondary-contact", actionUrl: url.toString() };
        await appendFile(config.file, JSON.stringify(message) + "\n", { mode: 0o600 });
      } catch {
        return { status: "unconfirmed" };
      }
      return { status: "accepted" };
    },
    async verify(s: Scope, token: unknown) {
      if (!mail() || !valid(s)) return null;
      if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token))
        return { status: "denied" };
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        boolean
      >({
        ...deps,
        command: command(s, "verify"),
        work: async ({ client }) => {
          const deny = () => ({
            result: false,
            audit: { outcome: "denied", safeDetails: { reasonCode: "contact-proof-unavailable" } }
          });
          const account = await currentAccountSettings(client, s, true);
          if (!account) return deny();
          const proof = await client.query<{ email: string }>(
            "UPDATE nelyo_identity.local_contact_verification SET consumed_at=NOW() WHERE account_id=$1 AND digest=$2 AND consumed_at IS NULL AND expires_at>NOW() RETURNING email",
            [s.accountId, digest(token)]
          );
          if (!proof.rows.length) return deny();
          const email = proof.rows[0].email;
          const existing = await client.query<{ id: string }>(
            "SELECT id FROM nelyo_identity.contact_point WHERE person_id=$1 AND kind='email' AND lower(value)=$2 FOR UPDATE",
            [account.person_id, email]
          );
          if (existing.rows.length)
            await client.query(
              "UPDATE nelyo_identity.contact_point SET verified=true,updated_at=NOW() WHERE person_id=$1 AND kind='email' AND lower(value)=$2",
              [account.person_id, email]
            );
          else
            await client.query(
              "INSERT INTO nelyo_identity.contact_point(person_id,kind,value,verified) VALUES($1,'email',$2,true)",
              [account.person_id, email]
            );
          return {
            result: true,
            audit: { outcome: "committed", safeDetails: { kind: "secondary-email" } }
          };
        }
      });
      return { status: result ? "verified" : "denied" };
    }
  };
}
