import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  createSession,
  revokeOwnedSession,
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand
} from "@nelyohealth/database";
import { localUuid } from "./synthetic-identity-rules.js";

export type WorkspaceActor = {
  accountId: string;
  sessionId: string;
  actorRole: string;
  workspace: string;
  activeTenantId: string | null;
};
export type WorkspaceOption = {
  tenantRef: string | null;
  label: string;
  roles: string[];
  current: boolean;
  available: boolean;
  reason: "step-up-required" | null;
};
type StateRow = {
  user_account_id: string;
  person_id: string;
  patient_self_service: boolean;
  active_tenant_id: string | null;
  auth_level: "primary" | "elevated";
  expires_at: string | Date;
  trusted_device_id: string | null;
};
type OrgRow = { tenant_ref: string; label: string; role_code: string };
type SwitchCommand = { targetTenantId: string | null; idempotencyKey: string };
export type WorkspaceSwitchResult =
  | { status: "switched"; sessionId: string; expiresAt: string }
  | { status: "denied" | "unchanged" };

type Queryable = Pick<Pool | PoolClient, "query">;
async function activeState(
  db: Queryable,
  actor: WorkspaceActor,
  lock = false
): Promise<StateRow | null> {
  const result = await db.query<StateRow>(
    `SELECT s.user_account_id,a.person_id,a.patient_self_service,s.active_tenant_id,s.auth_level,s.expires_at,s.trusted_device_id
     FROM nelyo_identity.session s
     JOIN nelyo_identity.user_account a ON a.id=s.user_account_id
     WHERE s.id=$1 AND s.user_account_id=$2 AND s.status='active' AND s.expires_at>NOW() AND a.status='active'
     ${lock ? "FOR UPDATE OF s,a" : ""}`,
    [actor.sessionId, actor.accountId]
  );
  return result.rows[0] ?? null;
}
async function organizations(
  db: Queryable,
  personId: string,
  target: string | null = null,
  lock = false
): Promise<OrgRow[]> {
  const result = await db.query<OrgRow>(
    `SELECT o.id AS tenant_ref,o.display_name AS label,r.role_code
     FROM nelyo_tenancy.organization_membership m
     JOIN nelyo_tenancy.organization o ON o.id=m.organization_id
     JOIN nelyo_tenancy.role_assignment r ON r.membership_id=m.id AND r.organization_id=o.id
     WHERE m.person_id=$1 AND m.status='active' AND o.status='active' AND r.status='active'
       AND ($2::uuid IS NULL OR o.id=$2)
       AND (r.facility_id IS NULL OR EXISTS (SELECT 1 FROM nelyo_tenancy.facility f
           WHERE f.id=r.facility_id AND f.organization_id=o.id AND f.status='active'))
     ORDER BY o.display_name,o.id,r.role_code ${lock ? "FOR SHARE OF m,o,r" : ""}`,
    [personId, target]
  );
  return result.rows;
}

export function createLocalWorkspaceSwitchService(
  pool: Pool,
  env: NodeJS.ProcessEnv = process.env
) {
  const enabled = () =>
    env.NELYO_LOCAL_WORKSPACE_SWITCH === "1" &&
    env.NELYO_DEPLOYMENT_ENV === "local" &&
    !env.RENDER &&
    pool.options.host === "127.0.0.1" &&
    !pool.options.ssl &&
    /^nelyohealth_synthetic_[a-z0-9_]+$/.test(pool.options.database ?? "");
  const valid = (actor: WorkspaceActor) =>
    localUuid.test(actor.accountId) && localUuid.test(actor.sessionId);
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  return {
    async options(actor: WorkspaceActor): Promise<{ options: WorkspaceOption[] } | null> {
      if (!enabled() || !valid(actor)) return null;
      const state = await activeState(pool, actor);
      if (!state) return null;
      const options: WorkspaceOption[] = [];
      if (state.patient_self_service)
        options.push({
          tenantRef: null,
          label: "Personal care",
          roles: ["patient"],
          current: state.active_tenant_id === null,
          available: true,
          reason: null
        });
      const orgs = new Map<string, WorkspaceOption>();
      for (const row of await organizations(pool, state.person_id)) {
        const existing = orgs.get(row.tenant_ref);
        if (existing) {
          if (!existing.roles.includes(row.role_code)) existing.roles.push(row.role_code);
          continue;
        }
        const available = state.auth_level === "elevated";
        orgs.set(row.tenant_ref, {
          tenantRef: row.tenant_ref,
          label: row.label,
          roles: [row.role_code],
          current: state.active_tenant_id === row.tenant_ref,
          available,
          reason: available ? null : "step-up-required"
        });
      }
      return { options: [...options, ...orgs.values()] };
    },
    async switchWorkspace(
      actor: WorkspaceActor,
      input: SwitchCommand
    ): Promise<WorkspaceSwitchResult | null> {
      if (!enabled()) return null;
      if (
        !valid(actor) ||
        !localUuid.test(input.idempotencyKey) ||
        (input.targetTenantId !== null && !localUuid.test(input.targetTenantId))
      )
        return { status: "denied" };
      const requestId = randomUUID();
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        WorkspaceSwitchResult
      >({
        ...deps,
        command: {
          name: "identity.synthetic-workspace.switch",
          aggregateId: actor.accountId,
          action: "switch",
          actor: {
            accountRef: actor.accountId,
            personaKind: actor.workspace === "organization" ? "staff" : "personal",
            actorRole: actor.actorRole,
            tenantRef: actor.activeTenantId
          },
          safeContext: {
            requestId,
            correlationId: requestId,
            idempotencyKey: input.idempotencyKey,
            operationTag: "identity.synthetic-workspace.switch"
          }
        },
        work: async ({ client }) => {
          const state = await activeState(client, actor, true);
          const deny = (reasonCode: string) => ({
            result: { status: "denied" as const },
            audit: { outcome: "denied", safeDetails: { reasonCode } }
          });
          if (!state) return deny("invalid-context");
          if (input.targetTenantId === null && !state.patient_self_service)
            return deny("personal-unavailable");
          if (input.targetTenantId !== null) {
            if (state.auth_level !== "elevated") return deny("step-up-required");
            if (!(await organizations(client, state.person_id, input.targetTenantId, true)).length)
              return deny("workspace-unavailable");
          }
          if (state.active_tenant_id === input.targetTenantId)
            return {
              result: { status: "unchanged" as const },
              audit: { outcome: "noop", safeDetails: { reasonCode: "already-current" } }
            };
          const expiresAt =
            state.expires_at instanceof Date
              ? state.expires_at.toISOString()
              : new Date(state.expires_at).toISOString();
          const next = await createSession(client, {
            userAccountId: actor.accountId,
            expiresAtIso: expiresAt,
            authLevel: state.auth_level,
            activeTenantId: input.targetTenantId ?? undefined,
            trustedDeviceId: state.trusted_device_id ?? undefined
          });
          if (!(await revokeOwnedSession(client, actor.accountId, actor.sessionId)))
            throw Error("workspace-rotation-conflict");
          // Session tokens are authentication secrets, never audit details or event payloads.
          return {
            result: { status: "switched" as const, sessionId: next.id, expiresAt },
            audit: {
              outcome: "committed",
              safeDetails: {
                fromWorkspace: state.active_tenant_id ? "organization" : "personal",
                toWorkspace: input.targetTenantId ? "organization" : "personal"
              }
            }
          };
        }
      });
      return result;
    }
  };
}
