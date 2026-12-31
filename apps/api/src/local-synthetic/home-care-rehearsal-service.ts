import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  ExternalCallPolicy,
  PgAuditSink,
  PgOutboxStore,
  PgTransactionAdapter,
  runTransactionalCommand
} from "@nelyohealth/database";
import {
  applyFixtureVisitCommand,
  type Authority,
  type Visit,
  type State
} from "./home-care-rules.js";
import { localUuid } from "./synthetic-identity-rules.js";
type Command = Parameters<typeof applyFixtureVisitCommand>[2];
type Result = ReturnType<typeof applyFixtureVisitCommand>;
const actions = new Set([
  "schedule",
  "request-assignment",
  "assign",
  "en-route",
  "check-in",
  "start",
  "complete",
  "request-review",
  "close",
  "missed",
  "cancel",
  "incident"
]);
type Row = {
  visit_id: string;
  tenant_ref: string;
  patient_ref: string;
  state: State;
  version: number;
  assigned_worker_ref: string | null;
};
type HistoryRow = {
  version: number;
  command_key: string;
  action: string;
  actor_ref: string;
  state: State;
  binding: unknown;
};
/**
 * Internal test rehearsal only: authority facts are injected by a synthetic test runner.
 * No HTTP controller, scheduled task, live worker, clinical scope approval, or credential
 * verification path calls this service. The fixture database boundary is checked independently.
 */
export function createHomeCareRehearsalService(pool: Pool, env: NodeJS.ProcessEnv = process.env) {
  const enabled = () =>
    env.NELYO_LOCAL_HOME_CARE_REHEARSAL === "1" &&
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
    async execute(visitId: string, authority: Authority, command: Command): Promise<Result | null> {
      if (
        !enabled() ||
        ![
          visitId,
          authority.actor,
          authority.patient,
          authority.tenant,
          command.idempotencyKey
        ].every((x) => localUuid.test(x)) ||
        !actions.has(command.action) ||
        (command.workerRef !== undefined && !localUuid.test(command.workerRef)) ||
        (command.workerTenant !== undefined && !localUuid.test(command.workerTenant))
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
          name: "home-care.synthetic-rehearsal." + command.action,
          aggregateId: visitId,
          action: command.action,
          actor: {
            accountRef: authority.actor,
            personaKind: "staff",
            actorRole: authority.role,
            tenantRef: authority.tenant
          },
          safeContext: {
            requestId,
            correlationId: requestId,
            idempotencyKey: command.idempotencyKey,
            operationTag: "synthetic-home-visit-" + command.action
          }
        },
        work: async ({ client }) => {
          const current = await client.query<Row>(
            "SELECT visit_id,tenant_ref,patient_ref,state,version,assigned_worker_ref FROM nelyo_foundation.synthetic_home_visit WHERE visit_id=$1 AND tenant_ref=$2 AND patient_ref=$3 FOR UPDATE",
            [visitId, authority.tenant, authority.patient]
          );
          if (!current.rowCount)
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "not-found" } }
            };
          const row = current.rows[0]!;
          const history = await client.query<HistoryRow>(
            "SELECT h.version,h.command_key,h.action,h.actor_ref,h.state,h.binding FROM nelyo_foundation.synthetic_home_visit_history h JOIN nelyo_foundation.synthetic_home_visit v ON v.visit_id=h.visit_id WHERE v.visit_id=$1 AND v.tenant_ref=$2 AND v.patient_ref=$3 ORDER BY h.version",
            [visitId, authority.tenant, authority.patient]
          );
          const visit: Visit = {
            id: row.visit_id,
            tenant: row.tenant_ref,
            patient: row.patient_ref,
            state: row.state,
            version: row.version,
            assignedWorker: row.assigned_worker_ref,
            history: history.rows.map((h) => ({
              key: h.command_key,
              action: h.action,
              actor: h.actor_ref,
              version: h.version,
              state: h.state,
              binding: JSON.stringify(h.binding)
            }))
          };
          const next = applyFixtureVisitCommand(visit, authority, command);
          if (next.status !== "applied")
            return {
              result: next,
              audit: { outcome: "noop", safeDetails: { reasonCode: next.status } }
            };
          const changed = await client.query(
            "UPDATE nelyo_foundation.synthetic_home_visit SET state=$1,version=$2,assigned_worker_ref=$3,updated_at=NOW() WHERE visit_id=$4 AND tenant_ref=$5 AND patient_ref=$6 AND version=$7",
            [
              next.visit.state,
              next.visit.version,
              next.visit.assignedWorker,
              visitId,
              authority.tenant,
              authority.patient,
              visit.version
            ]
          );
          if (changed.rowCount !== 1) throw Error("fixture-version-conflict");
          const h = next.visit.history.at(-1)!;
          await client.query(
            "INSERT INTO nelyo_foundation.synthetic_home_visit_history(visit_id,version,command_key,action,actor_ref,state,binding) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)",
            [visitId, h.version, h.key, h.action, h.actor, h.state, h.binding]
          );
          return {
            result: next,
            audit: {
              outcome: "committed",
              safeDetails: { state: next.visit.state, version: next.visit.version }
            }
          };
        }
      });
      return result;
    }
  };
}
