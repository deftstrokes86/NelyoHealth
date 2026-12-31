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
  fixtureDigest,
  nextPartnerState,
  verifyFixtureEnvelope,
  type PartnerEnvelope,
  type PartnerState
} from "./partner-envelope.js";
type Scope = Pick<PartnerEnvelope, "partnerId" | "tenantId" | "resourceRef">;
type Result =
  | { status: "accepted" | "replay"; sequence: number; state: PartnerState }
  | { status: "conflict" };
/** Internal test-only receiver. Fixture keys are ephemeral inputs, never persisted, logged or exposed. */
export function createPartnerRehearsalService(pool: Pool, env: NodeJS.ProcessEnv = process.env) {
  const enabled = () =>
    env.NELYO_LOCAL_PARTNER_REHEARSAL === "1" &&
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
    async receive(
      value: unknown,
      signature: unknown,
      ephemeralFixtureKey: Buffer,
      scope: Scope,
      asOf: string
    ): Promise<Result | null> {
      if (!enabled()) return null;
      const event = verifyFixtureEnvelope(value, signature, ephemeralFixtureKey, scope, asOf);
      if (!event) return null;
      const digest = fixtureDigest(event),
        requestId = randomUUID();
      const { result } = await runTransactionalCommand<
        PoolClient,
        Record<string, unknown>,
        Result | null
      >({
        ...deps,
        command: {
          name: "partner.synthetic.receive",
          aggregateId: event.resourceRef,
          action: "receive",
          actor: {
            accountRef: event.partnerId,
            personaKind: "service",
            actorRole: "fixture-partner",
            tenantRef: event.tenantId
          },
          safeContext: {
            requestId,
            correlationId: requestId,
            idempotencyKey: event.eventId,
            operationTag: "synthetic-partner-receive"
          }
        },
        work: async ({ client }) => {
          const stream = (
            await client.query<{ sequence: number; state: PartnerState | null }>(
              "SELECT sequence,state FROM nelyo_foundation.synthetic_partner_stream WHERE partner_id=$1 AND tenant_id=$2 AND resource_ref=$3 AND approved_fixture FOR UPDATE",
              [event.partnerId, event.tenantId, event.resourceRef]
            )
          ).rows[0];
          if (!stream)
            return {
              result: null,
              audit: { outcome: "noop", safeDetails: { reasonCode: "fixture-binding-unavailable" } }
            };
          await client.query(
            "SELECT pg_advisory_xact_lock(hashtext('synthetic-partner-event'),hashtext($1))",
            [event.eventId]
          );
          const receipt = (
            await client.query<{ digest: string; sequence: number; state: PartnerState }>(
              "SELECT digest,sequence,state FROM nelyo_foundation.synthetic_partner_receipt WHERE event_id=$1",
              [event.eventId]
            )
          ).rows[0];
          if (receipt) {
            if (receipt.digest !== digest)
              return {
                result: { status: "conflict" },
                audit: { outcome: "noop", safeDetails: { reasonCode: "event-binding-conflict" } }
              };
            return {
              result: { status: "replay", sequence: receipt.sequence, state: receipt.state },
              audit: { outcome: "noop", safeDetails: { reasonCode: "exact-fixture-replay" } }
            };
          }
          const state = nextPartnerState(stream.state, stream.sequence, event);
          if (!state)
            return {
              result: { status: "conflict" },
              audit: { outcome: "noop", safeDetails: { reasonCode: "sequence-or-state-conflict" } }
            };
          await client.query(
            "INSERT INTO nelyo_foundation.synthetic_partner_receipt(event_id,partner_id,tenant_id,resource_ref,sequence,digest,state,issued_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
            [
              event.eventId,
              event.partnerId,
              event.tenantId,
              event.resourceRef,
              event.sequence,
              digest,
              state,
              event.issuedAt
            ]
          );
          const updated = await client.query(
            "UPDATE nelyo_foundation.synthetic_partner_stream SET sequence=$4,state=$5 WHERE partner_id=$1 AND tenant_id=$2 AND resource_ref=$3 AND sequence=$6",
            [
              event.partnerId,
              event.tenantId,
              event.resourceRef,
              event.sequence,
              state,
              stream.sequence
            ]
          );
          if (updated.rowCount !== 1) throw Error("fixture-partner-sequence-conflict");
          return {
            result: { status: "accepted", sequence: event.sequence, state },
            audit: { outcome: "committed", safeDetails: { sequence: event.sequence, state } }
          };
        }
      });
      return result;
    }
  };
}
