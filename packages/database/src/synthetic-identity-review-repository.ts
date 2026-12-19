import type { ClientBase } from "pg";

export type ReviewRow = {
  review_id: string;
  account_id: string;
  person_id: string;
  state: "submitted" | "needs-information" | "approved";
  version: number;
  evidence_ref: string | null;
};

export async function syntheticAccount(
  client: ClientBase, accountId: string, personId: string, lock = false
) {
  const { rows } = await client.query<{ verified: boolean }>(
    `SELECT identity_verified_at IS NOT NULL AS verified FROM nelyo_identity.user_account
     WHERE id=$1 AND person_id=$2 AND status='active' AND patient_self_service
       AND email_activated_at IS NOT NULL AND login_email LIKE '%@example.invalid'
     ${lock ? "FOR UPDATE" : ""}`, [accountId, personId]
  );
  return rows[0] ?? null;
}

export async function readSyntheticReview(client: ClientBase, tenant: string, account: string) {
  const { rows } = await client.query<ReviewRow>(
    `SELECT review_id,account_id,person_id,state,version,evidence_ref
     FROM nelyo_identity.synthetic_id_review WHERE tenant_id=$1 AND account_id=$2`,
    [tenant, account]
  );
  return rows[0] ?? null;
}

export async function listSyntheticReviews(client: ClientBase, tenant: string, reviewer: string) {
  const { rows } = await client.query<ReviewRow>(
    `SELECT review_id,account_id,person_id,state,version,evidence_ref
     FROM nelyo_identity.synthetic_id_review WHERE tenant_id=$1 AND reviewer_id=$2
       AND state='submitted' ORDER BY updated_at,review_id LIMIT 50`, [tenant, reviewer]
  );
  return rows;
}

export async function assignedSyntheticReview(
  client: ClientBase, tenant: string, reviewer: string, id: string
) {
  const { rows } = await client.query<ReviewRow>(
    `SELECT review_id,account_id,person_id,state,version,evidence_ref
     FROM nelyo_identity.synthetic_id_review WHERE tenant_id=$1 AND reviewer_id=$2
       AND review_id=$3`, [tenant, reviewer, id]
  );
  return rows[0] ?? null;
}

export async function saveSyntheticReview(
  client: ClientBase,
  x: { tenant: string; reviewer: string; account: string; person: string; version: number;
       state: ReviewRow["state"]; evidence: string | null; actor: string }
) {
  const result = await client.query<{ review_id: string }>(
    `INSERT INTO nelyo_identity.synthetic_id_review
       (tenant_id,reviewer_id,account_id,person_id,state,version,evidence_ref)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (tenant_id,account_id) DO UPDATE
       SET state=EXCLUDED.state,version=EXCLUDED.version,evidence_ref=EXCLUDED.evidence_ref,
           updated_at=NOW()
     WHERE synthetic_id_review.version=EXCLUDED.version-1
       AND synthetic_id_review.reviewer_id=EXCLUDED.reviewer_id
       AND synthetic_id_review.person_id=EXCLUDED.person_id
     RETURNING review_id`, [x.tenant,x.reviewer,x.account,x.person,x.state,x.version,x.evidence]
  );
  const id = result.rows[0]?.review_id;
  if (!id) throw new Error("Review version conflict");
  if (x.state === "approved") {
    const account = await client.query(
      `UPDATE nelyo_identity.user_account SET identity_verified_at=NOW(),updated_at=NOW()
       WHERE id=$1 AND person_id=$2 AND identity_verified_at IS NULL`, [x.account,x.person]
    );
    if (account.rowCount !== 1) throw new Error("Review account no longer eligible");
  }
  await client.query(
    `INSERT INTO nelyo_identity.synthetic_id_review_history(review_id,version,actor_id,state)
     VALUES ($1,$2,$3,$4)`, [id,x.version,x.actor,x.state]
  );
}
