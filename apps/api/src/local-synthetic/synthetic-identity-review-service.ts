import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  assignedSyntheticReview,
  listSyntheticReviews,
  readSyntheticReview,
  saveSyntheticReview,
  syntheticAccount
} from "@nelyohealth/database";
import type { ActingContext } from "../acting-context-resolver.js";
import {
  isAssignedReviewer,
  isPatient,
  localReviewScope,
  localUuid,
  nextIdentityTransition,
  validFixtureReference,
  type IdentityDecision
} from "./synthetic-identity-rules.js";

export function createSyntheticIdentityReviewService(pool: Pool) {
  const scope = localReviewScope(process.env, pool.options);
  const digest = (evidence: string) =>
    createHash("sha256")
      .update("synthetic-id:" + evidence)
      .digest("hex");
  async function duplicateReference(client: PoolClient, evidence: string, accountId: string) {
    const r = await client.query<{ duplicate: boolean }>(
      `SELECT (
      EXISTS(SELECT 1 FROM nelyo_identity.synthetic_id_review WHERE evidence_ref=$1 AND account_id<>$2 AND state='submitted')
      OR EXISTS(SELECT 1 FROM nelyo_identity.synthetic_identity_claim WHERE evidence_digest=$3 AND account_id<>$2)
    ) AS duplicate`,
      [evidence, accountId, digest(evidence)]
    );
    return r.rows[0]?.duplicate === true;
  }

  async function transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }
  return {
    async status(ctx: ActingContext) {
      if (!scope || !isPatient(ctx)) return null;
      const { accountId, personId } = ctx.identity;
      return transaction(async (client) => {
        const eligible = await syntheticAccount(client, accountId, personId);
        if (!eligible) return null;
        const review = await readSyntheticReview(client, scope.tenant, accountId);
        return {
          state: review?.state ?? (eligible.verified ? "approved" : "not-submitted"),
          version: review?.version ?? 0
        };
      });
    },
    async submit(ctx: ActingContext, evidence: unknown, expected: number) {
      if (!scope || !isPatient(ctx) || ctx.identity.accountId === scope.reviewer) return null;
      if (!validFixtureReference(evidence)) return "invalid" as const;
      const { accountId, personId } = ctx.identity;
      return transaction(async (client) => {
        const account = await syntheticAccount(client, accountId, personId, true);
        if (!account) return null;
        const current = await readSyntheticReview(client, scope.tenant, accountId);
        const next = nextIdentityTransition(current, expected, "submit");
        if (account.verified || !next) return "conflict" as const;
        await saveSyntheticReview(client, {
          ...scope,
          account: accountId,
          person: personId,
          ...next,
          evidence,
          actor: accountId
        });
        return next;
      });
    },
    async queue(ctx: ActingContext) {
      if (!scope || !isAssignedReviewer(ctx, scope)) return null;
      return transaction(async (client) =>
        Promise.all(
          (await listSyntheticReviews(client, scope.tenant, scope.reviewer)).map(async (row) => ({
            reviewId: row.review_id,
            version: row.version,
            evidenceRef: row.evidence_ref,
            duplicateReference: row.evidence_ref
              ? await duplicateReference(client, row.evidence_ref, row.account_id)
              : false
          }))
        )
      );
    },
    async decide(
      ctx: ActingContext,
      reviewId: string,
      expected: number,
      decision: IdentityDecision
    ) {
      if (!scope || !isAssignedReviewer(ctx, scope) || !localUuid.test(reviewId)) return null;
      return transaction(async (client) => {
        const review = await assignedSyntheticReview(
          client,
          scope.tenant,
          scope.reviewer,
          reviewId
        );
        if (!review || ctx.identity.personId === review.person_id) return null;
        const account = await syntheticAccount(client, review.account_id, review.person_id, true);
        if (!account) return null;
        const locked = await assignedSyntheticReview(
          client,
          scope.tenant,
          scope.reviewer,
          reviewId
        );
        const next = nextIdentityTransition(locked, expected, decision);
        if (!locked || !next || account.verified) return "conflict" as const;
        if (decision === "approved") {
          if (
            !locked.evidence_ref ||
            (await duplicateReference(client, locked.evidence_ref, locked.account_id))
          )
            return "conflict" as const;
          // The unique claim is inserted atomically with approval; concurrent reviews cannot verify two accounts.
          const claim = await client.query(
            "INSERT INTO nelyo_identity.synthetic_identity_claim(evidence_digest,account_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
            [digest(locked.evidence_ref), locked.account_id]
          );
          if (claim.rowCount !== 1) return "conflict" as const;
        }
        await saveSyntheticReview(client, {
          ...scope,
          account: locked.account_id,
          person: locked.person_id,
          ...next,
          evidence: decision === "approved" ? null : locked.evidence_ref,
          actor: ctx.identity.accountId
        });
        return next;
      });
    }
  };
}
export type SyntheticIdentityReviewService = ReturnType<
  typeof createSyntheticIdentityReviewService
>;
