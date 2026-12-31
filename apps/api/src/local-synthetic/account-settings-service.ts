import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand
} from "@nelyohealth/database";
import { personaIdForRoleCode } from "../acting-context-resolver.js";
import { isKnownPersona } from "@nelyohealth/platform-registry";
import { localUuid } from "./synthetic-identity-rules.js";

const languages = ["English", "Yoruba", "Igbo", "Hausa", "Other"] as const;
type Preferences = {
  version: number;
  displayName: string;
  language: (typeof languages)[number];
  largeText: boolean;
  reducedMotion: boolean;
};
type Scope = { accountId: string; sessionId: string; staff?: { tenantId: string; role: string } };
type Current = { person_id: string; login_email: string; display_name: string };
type Contact = { kind: "email" | "phone"; value: string; verified: boolean };
type Row = {
  display_name: string;
  language: Preferences["language"];
  large_text: boolean;
  reduced_motion: boolean;
  version: number;
};
type DB = Pick<Pool | PoolClient, "query">;
export function validAccountPreferences(value: unknown): value is Preferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    Object.keys(v).length === 5 &&
    Number.isSafeInteger(v.version) &&
    Number(v.version) >= 0 &&
    typeof v.displayName === "string" &&
    v.displayName.length <= 80 &&
    !/[\x00-\x1f\x7f]/.test(v.displayName) &&
    languages.includes(v.language as Preferences["language"]) &&
    typeof v.largeText === "boolean" &&
    typeof v.reducedMotion === "boolean"
  );
}
export async function currentAccountSettings(db: DB, s: Scope, lock = false) {
  if (s.staff) {
    if (
      !localUuid.test(s.staff.tenantId) ||
      (!isKnownPersona(s.staff.role) && s.staff.role !== "platform-admin") ||
      s.staff.role === "patient"
    )
      return null;
    const account = await db.query<Current>(
      `SELECT a.person_id,a.login_email,p.display_name FROM nelyo_identity.user_account a
      JOIN nelyo_identity.person p ON p.id=a.person_id JOIN nelyo_identity.session s ON s.user_account_id=a.id
      WHERE a.id=$1 AND s.id=$2 AND s.active_tenant_id=$3 AND s.auth_level='elevated' AND s.status='active' AND s.expires_at>NOW()
      AND a.status='active' AND (a.login_email LIKE '%@example.invalid' OR a.login_email LIKE '%@example.test') ${lock ? "FOR UPDATE OF a,s" : ""}`,
      [s.accountId, s.sessionId, s.staff.tenantId]
    );
    const row = account.rows[0];
    if (!row) return null;
    const roles = await db.query<{ role_code: string }>(
      `SELECT r.role_code FROM nelyo_tenancy.role_assignment r
      JOIN nelyo_tenancy.organization_membership m ON m.id=r.membership_id AND m.organization_id=r.organization_id
      JOIN nelyo_tenancy.organization o ON o.id=m.organization_id
      WHERE m.person_id=$1 AND o.id=$2 AND m.status='active' AND o.status='active' AND r.status='active' ${lock ? "FOR SHARE OF r,m,o" : ""}`,
      [row.person_id, s.staff.tenantId]
    );
    return roles.rows.some((r) => personaIdForRoleCode(r.role_code) === s.staff!.role) ? row : null;
  }
  const q = await db.query<Current>(
    `SELECT a.person_id,a.login_email,p.display_name FROM nelyo_identity.user_account a
 JOIN nelyo_identity.person p ON p.id=a.person_id JOIN nelyo_identity.session s ON s.user_account_id=a.id
 WHERE a.id=$1 AND s.id=$2 AND s.status='active' AND s.expires_at>NOW() AND s.active_tenant_id IS NULL
 AND a.status='active' AND a.patient_self_service AND a.email_activated_at IS NOT NULL
 AND (a.login_email LIKE '%@example.invalid' OR a.login_email LIKE '%@example.test') ${lock ? "FOR UPDATE OF a,s" : ""}`,
    [s.accountId, s.sessionId]
  );
  return q.rows[0] ?? null;
}
const defaults: Preferences = {
  version: 0,
  displayName: "",
  language: "English",
  largeText: false,
  reducedMotion: false
};
export function createLocalAccountSettingsService(
  pool: Pool,
  env: Readonly<Record<string, string | undefined>> = process.env
) {
  const enabled = () =>
    env.NELYO_DEPLOYMENT_ENV === "local" &&
    env.NELYO_LOCAL_ACCOUNT_SETTINGS === "1" &&
    !env.RENDER &&
    pool.options.host === "127.0.0.1" &&
    !pool.options.ssl &&
    /^nelyohealth_synthetic_[a-z0-9_]+$/.test(pool.options.database ?? "");
  const valid = (s: Scope) => localUuid.test(s.accountId) && localUuid.test(s.sessionId);
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  return {
    async read(s: Scope) {
      if (!enabled() || !valid(s)) return null;
      const account = await currentAccountSettings(pool, s);
      if (!account) return null;
      const [contacts, q] = await Promise.all([
        pool.query<Contact>(
          "SELECT kind,value,verified FROM nelyo_identity.contact_point WHERE person_id=$1 ORDER BY created_at",
          [account.person_id]
        ),
        pool.query<Row>(
          "SELECT display_name,language,large_text,reduced_motion,version FROM nelyo_identity.local_account_preferences WHERE account_id=$1",
          [s.accountId]
        )
      ]);
      const row = q.rows[0];
      return {
        identityName: account.display_name,
        loginEmail: account.login_email,
        contacts: contacts.rows,
        canRequestPasswordReset:
          !s.staff && !!env.NELYO_SYNTHETIC_AUTH_MAIL_FILE && !!env.NELYO_PATIENT_EMAIL_ORIGIN,
        preferences: row
          ? {
              version: row.version,
              displayName: row.display_name,
              language: row.language,
              largeText: row.large_text,
              reducedMotion: row.reduced_motion
            }
          : { ...defaults }
      };
    },
    async save(
      s: Scope,
      request: unknown
    ): Promise<{ status: "saved" | "denied" | "conflict" } | null> {
      if (!enabled()) return null;
      if (!valid(s) || !validAccountPreferences(request)) return { status: "denied" };
      const requestId = randomUUID();
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        { status: "saved" | "denied" | "conflict" }
      >({
        ...deps,
        command: {
          name: "identity.local-account-preferences.save",
          aggregateId: s.accountId,
          action: "save",
          actor: {
            accountRef: s.accountId,
            personaKind: s.staff ? "staff" : "personal",
            actorRole: s.staff?.role ?? "patient",
            tenantRef: s.staff?.tenantId ?? null
          },
          safeContext: {
            requestId,
            correlationId: requestId,
            idempotencyKey: requestId,
            operationTag: "identity.local-account-preferences.save"
          }
        },
        work: async ({ client }) => {
          const deny = (reasonCode: string, status: "denied" | "conflict" = "denied") => ({
            result: { status },
            audit: { outcome: "denied" as const, safeDetails: { reasonCode } }
          });
          // Serialize with sign-in/revocation and optimistic preference changes.
          const account = await currentAccountSettings(client, s, true);
          if (!account) return deny("account-unavailable");
          const v = await client.query<{ version: number }>(
            "SELECT version FROM nelyo_identity.local_account_preferences WHERE account_id=$1 FOR UPDATE",
            [s.accountId]
          );
          if ((v.rows[0]?.version ?? 0) !== request.version)
            return deny("version-conflict", "conflict");
          await client.query(
            `INSERT INTO nelyo_identity.local_account_preferences(account_id,display_name,language,large_text,reduced_motion,version) VALUES($1,$2,$3,$4,$5,1)
       ON CONFLICT (account_id) DO UPDATE SET display_name=EXCLUDED.display_name,language=EXCLUDED.language,large_text=EXCLUDED.large_text,reduced_motion=EXCLUDED.reduced_motion,version=nelyo_identity.local_account_preferences.version+1,updated_at=NOW()`,
            [
              s.accountId,
              request.displayName.trim(),
              request.language,
              request.largeText,
              request.reducedMotion
            ]
          );
          return {
            result: { status: "saved" },
            audit: { outcome: "committed", safeDetails: { changed: "presentation-preferences" } }
          };
        }
      });
      return result;
    }
  };
}
