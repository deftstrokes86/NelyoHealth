import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand
} from "@nelyohealth/database";
import { applyCoverageCommand, type CoverageActor, type CoverageCase } from "./coverage-rules.js";
import { localUuid } from "./synthetic-identity-rules.js";
type Command = Parameters<typeof applyCoverageCommand>[2];
type Result = ReturnType<typeof applyCoverageCommand>;
const actions = new Set([
  "verify-eligibility",
  "deny-eligibility",
  "request-authorization",
  "approve-authorization",
  "deny-authorization",
  "submit-claim",
  "adjudicate",
  "deny-claim",
  "record-remittance"
]);
type Row = {
  case_id: string;
  tenant_ref: string;
  payer_ref: string;
  patient_ref: string;
  service_ref: string;
  version: number;
  eligibility: CoverageCase["eligibility"];
  eligibility_until: Date | null;
  prior_auth: CoverageCase["priorAuth"];
  claim: CoverageCase["claim"];
  claim_amount_minor: number | null;
  approved_amount_minor: number | null;
  requested_by: string | null;
  claim_submitted_by: string | null;
  remittance_ref: string | null;
};
type HistoryRow = {
  version: number;
  command_key: string;
  actor_ref: string;
  action: string;
  binding: unknown;
};
/** Unwired internal test runner only; no HMO provider, customer data, clinical access or money movement. */
export function createHmoRehearsalService(pool: Pool, env: NodeJS.ProcessEnv = process.env) {
  const enabled = () =>
    env.NELYO_LOCAL_HMO_REHEARSAL === "1" &&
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
    async execute(
      caseId: string,
      actor: CoverageActor,
      command: Command,
      asOf: string
    ): Promise<Result | null> {
      if (
        !enabled() ||
        ![
          caseId,
          actor.actor,
          actor.tenant,
          actor.payer,
          actor.patient,
          command.idempotencyKey
        ].every((x) => localUuid.test(x)) ||
        !actions.has(command.action)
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
          name: "coverage.synthetic-hmo." + command.action,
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
            operationTag: "synthetic-hmo-" + command.action
          }
        },
        work: async ({ client }) => {
          // Deliberately serialize remittance reference checks for this payer, never a transfer.
          if (command.action === "record-remittance")
            await client.query(
              "SELECT pg_advisory_xact_lock(hashtext('synthetic-hmo-remittance'),hashtext($1))",
              [actor.payer]
            );
          const row = (
            await client.query<Row>(
              "SELECT * FROM nelyo_foundation.synthetic_hmo_case WHERE case_id=$1 AND tenant_ref=$2 AND payer_ref=$3 AND patient_ref=$4 FOR UPDATE",
              [caseId, actor.tenant, actor.payer, actor.patient]
            )
          ).rows[0];
          if (!row)
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "not-found" } }
            };
          const history = (
            await client.query<HistoryRow>(
              "SELECT h.version,h.command_key,h.actor_ref,h.action,h.binding FROM nelyo_foundation.synthetic_hmo_history h JOIN nelyo_foundation.synthetic_hmo_case c ON c.case_id=h.case_id WHERE c.case_id=$1 AND c.tenant_ref=$2 AND c.payer_ref=$3 AND c.patient_ref=$4 ORDER BY h.version",
              [caseId, actor.tenant, actor.payer, actor.patient]
            )
          ).rows;
          const c: CoverageCase = {
            caseId: row.case_id,
            tenant: row.tenant_ref,
            payer: row.payer_ref,
            patient: row.patient_ref,
            service: row.service_ref,
            version: row.version,
            eligibility: row.eligibility,
            eligibilityUntil: row.eligibility_until?.toISOString() ?? null,
            priorAuth: row.prior_auth,
            claim: row.claim,
            claimAmountMinor: row.claim_amount_minor,
            approvedAmountMinor: row.approved_amount_minor,
            requestedBy: row.requested_by,
            claimSubmittedBy: row.claim_submitted_by,
            remittanceRef: row.remittance_ref,
            history: history.map((h) => ({
              key: h.command_key,
              actor: h.actor_ref,
              action: h.action,
              version: h.version,
              binding: JSON.stringify(h.binding)
            }))
          };
          const next = applyCoverageCommand(c, actor, command, asOf);
          if (next.status !== "applied")
            return {
              result: next,
              audit: { outcome: "noop", safeDetails: { reasonCode: next.status } }
            };
          const n = next.case;
          if (
            n.remittanceRef &&
            (
              await client.query(
                "SELECT 1 FROM nelyo_foundation.synthetic_hmo_case WHERE payer_ref=$1 AND remittance_ref=$2 AND case_id<>$3",
                [actor.payer, n.remittanceRef, caseId]
              )
            ).rowCount
          )
            return {
              result: {
                status: "conflict",
                clinicalAccess: false,
                fundingSecured: false,
                livePayment: false
              },
              audit: {
                outcome: "noop",
                safeDetails: { reasonCode: "duplicate-remittance-reference" }
              }
            };
          const changed = await client.query(
            "UPDATE nelyo_foundation.synthetic_hmo_case SET version=$1,eligibility=$2,eligibility_until=$3,prior_auth=$4,claim=$5,claim_amount_minor=$6,approved_amount_minor=$7,requested_by=$8,claim_submitted_by=$9,remittance_ref=$10 WHERE case_id=$11 AND tenant_ref=$12 AND payer_ref=$13 AND patient_ref=$14 AND version=$15",
            [
              n.version,
              n.eligibility,
              n.eligibilityUntil,
              n.priorAuth,
              n.claim,
              n.claimAmountMinor,
              n.approvedAmountMinor,
              n.requestedBy,
              n.claimSubmittedBy,
              n.remittanceRef,
              caseId,
              actor.tenant,
              actor.payer,
              actor.patient,
              c.version
            ]
          );
          if (changed.rowCount !== 1) throw Error("fixture-coverage-version-conflict");
          const h = n.history.at(-1)!;
          await client.query(
            "INSERT INTO nelyo_foundation.synthetic_hmo_history(case_id,version,command_key,actor_ref,action,binding) VALUES($1,$2,$3,$4,$5,$6::jsonb)",
            [caseId, h.version, h.key, h.actor, h.action, h.binding]
          );
          return {
            result: next,
            audit: {
              outcome: "committed",
              safeDetails: {
                eligibility: n.eligibility,
                priorAuth: n.priorAuth,
                claim: n.claim,
                version: n.version
              }
            }
          };
        }
      });
      return result;
    }
  };
}
