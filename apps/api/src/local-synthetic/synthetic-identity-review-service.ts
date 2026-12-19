import type { Pool, PoolClient } from "pg";
import {
  assignedSyntheticReview, listSyntheticReviews, readSyntheticReview, saveSyntheticReview,
  syntheticAccount
} from "@nelyohealth/database";
import type { ActingContext } from "../acting-context-resolver.js";
import {
  isAssignedReviewer, isPatient, localReviewScope, localUuid, nextIdentityTransition,
  validFixtureReference, type IdentityDecision
} from "./synthetic-identity-rules.js";

export function createSyntheticIdentityReviewService(pool: Pool) {
  const scope = localReviewScope(process.env, pool.options);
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
          ...scope, account: accountId, person: personId, ...next, evidence, actor: accountId
        });
        return next;
      });
    },
    async queue(ctx: ActingContext) {
      if (!scope || !isAssignedReviewer(ctx, scope)) return null;
      return transaction(async (client) =>
        (await listSyntheticReviews(client, scope.tenant, scope.reviewer)).map((row) => ({
          reviewId: row.review_id, version: row.version, evidenceRef: row.evidence_ref
        }))
      );
    },
    async decide(ctx: ActingContext, reviewId: string, expected: number, decision: IdentityDecision) {
      if (!scope || !isAssignedReviewer(ctx, scope) || !localUuid.test(reviewId)) return null;
      return transaction(async (client) => {
        const review = await assignedSyntheticReview(client, scope.tenant, scope.reviewer, reviewId);
        if (!review || ctx.identity.personId === review.person_id) return null;
        const account = await syntheticAccount(client, review.account_id, review.person_id, true);
        if (!account) return null;
        const locked = await assignedSyntheticReview(client, scope.tenant, scope.reviewer, reviewId);
        const next = nextIdentityTransition(locked, expected, decision);
        if (!locked || !next || account.verified) return "conflict" as const;
        await saveSyntheticReview(client, {
          ...scope, account: locked.account_id, person: locked.person_id,
          ...next, evidence: decision === "approved" ? null : locked.evidence_ref,
          actor: ctx.identity.accountId
        });
        return next;
      });
    }
  };
}
export type SyntheticIdentityReviewService = ReturnType<typeof createSyntheticIdentityReviewService>;
