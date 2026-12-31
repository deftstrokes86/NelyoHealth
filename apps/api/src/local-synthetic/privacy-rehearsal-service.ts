import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand
} from "@nelyohealth/database";
import { advancePrivacyCase, type PrivacyCase, type Reviewer } from "./privacy-review.js";
import { localUuid } from "./synthetic-identity-rules.js";
type Command = Parameters<typeof advancePrivacyCase>[2];
type Result = ReturnType<typeof advancePrivacyCase>;
type Row = {
  case_id: string;
  tenant_ref: string;
  subject_ref: string;
  requester_ref: string;
  kind: PrivacyCase["kind"];
  state: PrivacyCase["state"];
  version: number;
  legal_hold: boolean;
  identity_reviewer: string | null;
  reviewed_by: string | null;
};
type HistoryRow = {
  version: number;
  command_key: string;
  actor_ref: string;
  action: string;
  state: PrivacyCase["state"];
  binding: unknown;
};
/** Internal test-runner only. No data rights fulfilment, real identification or deletion route. */
export function createPrivacyRehearsalService(pool: Pool, env: NodeJS.ProcessEnv = process.env) {
  const enabled = () =>
    env.NELYO_LOCAL_PRIVACY_REHEARSAL === "1" &&
    env.NELYO_DEPLOYMENT_ENV === "local" &&
    !env.RENDER &&
    pool.options.host === "127.0.0.1" &&
    !pool.options.ssl &&
    /^nelyohealth_synthetic_[a-z0-9_]+$/.test(pool.options.database ?? "");
  const deps = {
    transaction: new PgTransactionAdapter(pool),
    outbox: new PgOutboxStore<Record<string, unknown>>(pool),
    auditSink: new PgAuditSink(),
    externalCallPolicy: new ExternalCallPolicy()
  };
  return {
    async execute(caseId: string, actor: Reviewer, command: Command): Promise<Result | null> {
      if (
        !enabled() ||
        ![caseId, actor.actor, actor.tenant, actor.subject, command.idempotencyKey].every((x) =>
          localUuid.test(x)
        ) ||
        !["verify-identity", "review"].includes(command.action) ||
        (command.evidenceRef !== undefined && !localUuid.test(command.evidenceRef))
      )
        return null;
      const requestId = randomUUID();
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        Result | null
      >({
        ...deps,
        command: {
          name: "privacy.synthetic-review." + command.action,
          aggregateId: caseId,
          action: command.action,
          actor: {
            accountRef: actor.actor,
            personaKind: "staff",
            actorRole: actor.role,
            tenantRef: actor.tenant
          },
          safeContext: {
            requestId,
            correlationId: requestId,
            idempotencyKey: command.idempotencyKey,
            operationTag: "synthetic-privacy-" + command.action
          }
        },
        work: async ({ client }) => {
          const row = (
            await client.query<Row>(
              "SELECT * FROM nelyo_foundation.synthetic_privacy_case WHERE case_id=$1 AND tenant_ref=$2 AND subject_ref=$3 FOR UPDATE",
              [caseId, actor.tenant, actor.subject]
            )
          ).rows[0];
          if (!row)
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "not-found" } }
            };
          const history = (
            await client.query<HistoryRow>(
              "SELECT h.version,h.command_key,h.actor_ref,h.action,h.state,h.binding FROM nelyo_foundation.synthetic_privacy_history h JOIN nelyo_foundation.synthetic_privacy_case c ON c.case_id=h.case_id WHERE c.case_id=$1 AND c.tenant_ref=$2 AND c.subject_ref=$3 ORDER BY h.version",
              [caseId, actor.tenant, actor.subject]
            )
          ).rows;
          const c: PrivacyCase = {
            id: row.case_id,
            tenant: row.tenant_ref,
            subject: row.subject_ref,
            requester: row.requester_ref,
            kind: row.kind,
            state: row.state,
            version: row.version,
            legalHold: row.legal_hold,
            identityReviewer: row.identity_reviewer,
            reviewedBy: row.reviewed_by,
            history: history.map((h) => ({
              key: h.command_key,
              actor: h.actor_ref,
              action: h.action,
              version: h.version,
              state: h.state,
              binding: JSON.stringify(h.binding)
            }))
          };
          const next = advancePrivacyCase(c, actor, command);
          if (next.status !== "applied")
            return {
              result: next,
              audit: { outcome: "noop", safeDetails: { reasonCode: next.status } }
            };
          const n = next.case;
          const changed = await client.query(
            "UPDATE nelyo_foundation.synthetic_privacy_case SET version=$1,state=$2,identity_reviewer=$3,reviewed_by=$4 WHERE case_id=$5 AND tenant_ref=$6 AND subject_ref=$7 AND version=$8",
            [
              n.version,
              n.state,
              n.identityReviewer,
              n.reviewedBy,
              caseId,
              actor.tenant,
              actor.subject,
              c.version
            ]
          );
          if (changed.rowCount !== 1) throw Error("fixture-privacy-version-conflict");
          const h = n.history.at(-1)!;
          await client.query(
            "INSERT INTO nelyo_foundation.synthetic_privacy_history(case_id,version,command_key,actor_ref,action,state,binding) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)",
            [caseId, h.version, h.key, h.actor, h.action, h.state, h.binding]
          );
          return {
            result: next,
            audit: { outcome: "committed", safeDetails: { state: n.state, version: n.version } }
          };
        }
      });
      return result;
    }
  };
}
