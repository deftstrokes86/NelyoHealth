import { createHmac, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand,
  revokeOwnedSession
} from "@nelyohealth/database";
import { currentAccountSettings } from "./account-settings-service.js";
import { localUuid } from "./synthetic-identity-rules.js";

type Scope = { accountId: string; sessionId: string; staff?: { tenantId: string; role: string } };
type Command = { kind: "session" | "device"; ref: string; idempotencyKey: string };
type SessionRow = {
  id: string;
  auth_level: "primary" | "elevated";
  expires_at: Date;
  trusted_device_id: string | null;
  device_label: string | null;
  trusted: boolean | null;
};
type Current = { auth_level: "primary" | "elevated"; trusted_device_id: string | null };
type DeviceRow = { id: string; display_name: string; trusted: boolean; last_seen_at: Date };
type DB = Pick<Pool | PoolClient, "query">;
const opaque = /^[0-9a-f]{64}$/;
async function current(db: DB, scope: Scope, lock = false) {
  if (scope.staff) {
    if (!(await currentAccountSettings(db, scope, lock))) return null;
    const state = await db.query<Current>(
      "SELECT auth_level,trusted_device_id FROM nelyo_identity.session WHERE id=$1 AND user_account_id=$2 AND active_tenant_id=$3 AND auth_level='elevated' AND status='active' AND expires_at>NOW()",
      [scope.sessionId, scope.accountId, scope.staff.tenantId]
    );
    return state.rows[0] ?? null;
  }
  const result = await db.query<Current>(
    `SELECT s.auth_level,s.trusted_device_id FROM nelyo_identity.session s JOIN nelyo_identity.user_account a ON a.id=s.user_account_id
   WHERE s.id=$1 AND s.user_account_id=$2 AND s.status='active' AND s.expires_at>NOW()
   AND s.active_tenant_id IS NULL AND a.status='active' AND a.patient_self_service=TRUE ${lock ? "FOR UPDATE OF s" : ""}`,
    [scope.sessionId, scope.accountId]
  );
  return result.rows[0] ?? null;
}
async function sessions(db: DB, accountId: string, lock = false) {
  const result = await db.query<SessionRow>(
    `SELECT s.id,s.auth_level,s.expires_at,s.trusted_device_id,d.display_name AS device_label,d.trusted FROM nelyo_identity.session s
   LEFT JOIN nelyo_identity.device d ON d.id=s.trusted_device_id AND d.user_account_id=s.user_account_id
   WHERE s.user_account_id=$1 AND s.status='active' AND s.expires_at>NOW() ORDER BY s.created_at,s.id ${lock ? "FOR UPDATE OF s" : ""}`,
    [accountId]
  );
  return result.rows;
}
async function devices(db: DB, accountId: string, lock = false) {
  const result = await db.query<DeviceRow>(
    `SELECT id,display_name,trusted,last_seen_at FROM nelyo_identity.device WHERE user_account_id=$1 ORDER BY last_seen_at DESC,id ${lock ? "FOR UPDATE" : ""}`,
    [accountId]
  );
  return result.rows;
}
export function createLocalSessionReviewService(
  pool: Pool,
  env: Readonly<Record<string, string | undefined>> = process.env
) {
  const enabled = () =>
    env.NELYO_DEPLOYMENT_ENV === "local" &&
    env.NELYO_LOCAL_SESSION_REVIEW === "1" &&
    !env.RENDER &&
    pool.options.host === "127.0.0.1" &&
    !pool.options.ssl &&
    /^nelyohealth_synthetic_[a-z0-9_]+$/.test(pool.options.database ?? "") &&
    /^[0-9a-fA-F]{64}$/.test(env.NELYO_SESSION_REVIEW_KEY ?? "") &&
    env.NELYO_SESSION_REVIEW_KEY?.toLowerCase() !== env.NELYO_PATIENT_MFA_KEY?.toLowerCase() &&
    ![
      "NELYO_CLINICIAN_MFA_KEY",
      "NELYO_LOCAL_OPERATOR_MFA_KEY",
      "NELYO_LOCAL_PHARMACY_MFA_KEY",
      "NELYO_LOCAL_LABORATORY_MFA_KEY"
    ].some((k) => env.NELYO_SESSION_REVIEW_KEY?.toLowerCase() === env[k]?.toLowerCase());
  const valid = (s: Scope) => localUuid.test(s.accountId) && localUuid.test(s.sessionId);
  const ref = (kind: "session" | "device", accountId: string, id: string) =>
    createHmac("sha256", Buffer.from(env.NELYO_SESSION_REVIEW_KEY!, "hex"))
      .update(kind + ":" + accountId + ":" + id)
      .digest("hex");
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  return {
    async list(scope: Scope) {
      if (!enabled() || !valid(scope)) return null;
      const state = await current(pool, scope);
      if (!state) return null;
      const sessionRows = await sessions(pool, scope.accountId),
        deviceRows = await devices(pool, scope.accountId);
      return {
        canRemove: state.auth_level === "elevated",
        sessions: sessionRows.map((s) => ({
          ref: ref("session", scope.accountId, s.id),
          current: s.id === scope.sessionId,
          authLevel: s.auth_level,
          expiresAt: s.expires_at.toISOString(),
          deviceLabel: s.device_label,
          deviceTrusted: s.trusted ?? false
        })),
        devices: deviceRows.map((d) => ({
          ref: ref("device", scope.accountId, d.id),
          label: d.display_name,
          trusted: d.trusted,
          current: d.id === state.trusted_device_id,
          lastSeenAt: d.last_seen_at.toISOString()
        }))
      };
    },
    async remove(scope: Scope, command: Command): Promise<{ status: "removed" | "denied" } | null> {
      if (!enabled()) return null;
      if (
        !valid(scope) ||
        !opaque.test(command.ref) ||
        !localUuid.test(command.idempotencyKey) ||
        !["session", "device"].includes(command.kind)
      )
        return { status: "denied" };
      const requestId = randomUUID();
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        { status: "removed" | "denied" }
      >({
        ...deps,
        command: {
          name: "identity.synthetic-session-review.remove",
          aggregateId: scope.accountId,
          action: "remove",
          actor: {
            accountRef: scope.accountId,
            personaKind: scope.staff ? "staff" : "personal",
            actorRole: scope.staff?.role ?? "patient",
            tenantRef: scope.staff?.tenantId ?? null
          },
          safeContext: {
            requestId,
            correlationId: requestId,
            idempotencyKey: command.idempotencyKey,
            operationTag: "identity.synthetic-session-review.remove"
          }
        },
        work: async ({ client }) => {
          const deny = (reasonCode: string) => ({
            result: { status: "denied" as const },
            audit: { outcome: "denied", safeDetails: { reasonCode } }
          });
          // Account lock serializes with authentication/session data changes before session/device locks.
          const owned = await client.query(
            "SELECT id FROM nelyo_identity.user_account WHERE id=$1 AND status='active' AND ($2::boolean OR patient_self_service=TRUE) FOR UPDATE",
            [scope.accountId, !!scope.staff]
          );
          if (!owned.rowCount) return deny("account-unavailable");
          const state = await current(client, scope, true);
          if (!state || state.auth_level !== "elevated") return deny("verification-required");
          if (command.kind === "session") {
            const selected = (await sessions(client, scope.accountId, true)).find(
              (s) => ref("session", scope.accountId, s.id) === command.ref
            );
            if (!selected || selected.id === scope.sessionId) return deny("session-unavailable");
            if (!(await revokeOwnedSession(client, scope.accountId, selected.id)))
              return deny("session-unavailable");
          } else {
            const device = (await devices(client, scope.accountId, true)).find(
              (d) => ref("device", scope.accountId, d.id) === command.ref
            );
            if (!device || !device.trusted || device.id === state.trusted_device_id)
              return deny("device-unavailable");
            await client.query(
              "UPDATE nelyo_identity.device SET trusted=false WHERE id=$1 AND user_account_id=$2 AND trusted=true",
              [device.id, scope.accountId]
            );
            await client.query(
              "UPDATE nelyo_identity.session SET status='revoked',revoked_at=NOW(),updated_at=NOW() WHERE user_account_id=$1 AND trusted_device_id=$2 AND status='active'",
              [scope.accountId, device.id]
            );
          }
          return {
            result: { status: "removed" as const },
            audit: { outcome: "committed", safeDetails: { kind: command.kind } }
          };
        }
      });
      return result;
    }
  };
}
