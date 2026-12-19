import { createHash, randomBytes, randomUUID } from "node:crypto";
import { appendFile } from "node:fs/promises";
import type { Pool } from "pg";
import {
  completeAccountEmailChallenge,
  ExternalCallPolicy,
  findAccountEmailChallenge,
  findUserAccountByLoginEmail,
  issueAccountEmailChallenge,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  requiresPatientIdentityReview,
  runTransactionalCommand,
  type AccountEmailPurpose
} from "@nelyohealth/database";
import { hashPassword } from "./password-hashing.js";

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const OTP_PATTERN = /^[a-zA-Z0-9_-]{43}$/;

function emailDelivery():
  | ((to: string, purpose: AccountEmailPurpose, token: string) => Promise<void>)
  | null {
  const configuredOrigin = process.env.NELYO_PATIENT_EMAIL_ORIGIN;
  if (!configuredOrigin) return null;
  const origin = new URL(configuredOrigin);
  if (
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  ) {
    throw new Error("Invalid patient email origin.");
  }
  const localFile = process.env.NELYO_SYNTHETIC_AUTH_MAIL_FILE;
  if (localFile) {
    if (process.env.NELYO_DEPLOYMENT_ENV !== "local" || origin.hostname !== "127.0.0.1") {
      throw new Error("Synthetic email delivery requires local deployment and a loopback origin.");
    }
  } else if (origin.protocol !== "https:") {
    throw new Error("Patient email requires HTTPS.");
  }
  const endpoint = process.env.NELYO_AUTH_MAIL_ENDPOINT;
  const secret = process.env.NELYO_AUTH_MAIL_BEARER;
  if (!localFile && (!endpoint || !secret)) return null;
  const provider = endpoint && !localFile ? new URL(endpoint) : null;
  if (
    provider &&
    (provider.protocol !== "https:" ||
      provider.username ||
      provider.password ||
      provider.search ||
      provider.hash)
  ) {
    throw new Error("Invalid authentication email endpoint.");
  }
  return async (to, purpose, token) => {
    const route = purpose === "activate" ? "/verify-email" : "/reset-password";
    const url = new URL(route, origin);
    // The fragment stays out of server/access logs and is never sent as a referrer.
    url.hash = new URLSearchParams({ token }).toString();
    const payload = { to, template: purpose, actionUrl: url.toString() };
    if (localFile) {
      if (!/@(?:[^@.]+\.)*(?:example\.invalid|example\.test)$/i.test(to)) return;
      await appendFile(localFile, JSON.stringify(payload) + "\n", { mode: 0o600 });
      return;
    }
    const sent = await fetch(provider!, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
      redirect: "error"
    });
    if (!sent.ok) throw new Error("Authentication email provider rejected delivery.");
  };
}

export function createPgAccountOnboarding(pool: Pool) {
  const send = emailDelivery();
  const dependencies = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  function command(accountId: string, action: string) {
    const id = randomUUID();
    return {
      name: `identity.account-email.${action}`,
      aggregateId: accountId,
      action,
      actor: {
        accountRef: "public:account-email",
        personaKind: "personal",
        actorRole: "anonymous",
        tenantRef: null
      } as const,
      safeContext: { requestId: id, correlationId: id, idempotencyKey: id, operationTag: action }
    };
  }
  return {
    emailDeliveryConfigured: send !== null,
    async request(email: string, purpose: AccountEmailPurpose): Promise<void> {
      if (!send || typeof email !== "string" || email.length > 254) return;
      const client = await pool.connect();
      let account;
      try {
        account = await findUserAccountByLoginEmail(client, email.trim());
      } finally {
        client.release();
      }
      if (
        !account?.loginEmail ||
        account.status !== (purpose === "activate" ? "pending" : "active")
      )
        return;
      const token = randomBytes(32).toString("base64url");
      const { result: issued } = await runTransactionalCommand({
        ...dependencies,
        command: command(account.id, `issue-${purpose}`),
        work: async ({ client: db }) => {
          const issued = await issueAccountEmailChallenge(db, {
            accountId: account.id,
            purpose,
            email: account.loginEmail!,
            digest: digest(token),
            ttlSeconds: purpose === "activate" ? 60 * 60 : 30 * 60
          });
          return {
            result: issued,
            audit: { outcome: issued ? "committed" : "noop", safeDetails: { purpose } }
          };
        }
      });
      if (!issued) return;
      // Never call a sender in a DB transaction or log the address/token.
      // The same neutral response is retained even if delivery fails.
      try {
        await send(account.loginEmail, purpose, token);
      } catch {
        console.warn("NelyoHealth account email could not be delivered.");
      }
    },
    async complete(
      token: string,
      password: string,
      purpose: AccountEmailPurpose
    ): Promise<boolean> {
      if (
        typeof token !== "string" ||
        !OTP_PATTERN.test(token) ||
        typeof password !== "string" ||
        password.length < 12 ||
        password.length > 128
      )
        return false;
      const hashed = digest(token);
      const client = await pool.connect();
      let accountId;
      try {
        accountId = await findAccountEmailChallenge(client, purpose, hashed);
      } finally {
        client.release();
      }
      if (!accountId) return false;
      const credential = await hashPassword(password);
      const { result } = await runTransactionalCommand({
        ...dependencies,
        command: command(accountId, `complete-${purpose}`),
        work: async ({ client: db }) => {
          const completed = await completeAccountEmailChallenge(db, {
            accountId,
            purpose,
            digest: hashed,
            passwordHash: credential.hash,
            algorithm: credential.algorithm
          });
          return {
            result: completed,
            audit: { outcome: completed ? "committed" : "noop", safeDetails: { purpose } }
          };
        }
      });
      return result;
    },
    async isRestricted(accountId: string): Promise<boolean> {
      const client = await pool.connect();
      try {
        return await requiresPatientIdentityReview(client, accountId);
      } finally {
        client.release();
      }
    }
  };
}
export type AccountOnboarding = ReturnType<typeof createPgAccountOnboarding>;
