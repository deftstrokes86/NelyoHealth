import type { ClientBase } from "pg";

export type AccountEmailPurpose = "activate" | "password-reset";

export async function issueAccountEmailChallenge(
  client: ClientBase,
  input: {
    accountId: string;
    purpose: AccountEmailPurpose;
    email: string;
    digest: string;
    ttlSeconds: number;
  }
): Promise<boolean> {
  const result = await client.query(
    `INSERT INTO nelyo_identity.account_email_challenge AS current
       (user_account_id, purpose, email, digest, expires_at)
     SELECT id, $2, login_email, $4, NOW() + ($5 * INTERVAL '1 second')
       FROM nelyo_identity.user_account
       WHERE id = $1 AND login_email = $3 AND patient_self_service
         AND status = CASE WHEN $2 = 'activate' THEN 'pending' ELSE 'active' END
     ON CONFLICT (user_account_id, purpose) DO UPDATE SET
       email=EXCLUDED.email, digest=EXCLUDED.digest, issued_at=NOW(),
       expires_at=EXCLUDED.expires_at, consumed_at=NULL
     WHERE current.issued_at < NOW() - INTERVAL '2 minutes'`,
    [input.accountId, input.purpose, input.email, input.digest, input.ttlSeconds]
  );
  return result.rowCount === 1;
}

export async function findAccountEmailChallenge(
  client: ClientBase,
  purpose: AccountEmailPurpose,
  digest: string
): Promise<string | null> {
  const result = await client.query<{ user_account_id: string }>(
    `SELECT user_account_id FROM nelyo_identity.account_email_challenge
      WHERE purpose=$1 AND digest=$2 AND consumed_at IS NULL AND expires_at>NOW()`,
    [purpose, digest]
  );
  return result.rows[0]?.user_account_id ?? null;
}

export async function completeAccountEmailChallenge(
  client: ClientBase,
  input: {
    accountId: string;
    purpose: AccountEmailPurpose;
    digest: string;
    passwordHash: string;
    algorithm: string;
  }
): Promise<boolean> {
  // This account lock is also taken before creating password-backed sessions.
  const account = await client.query<{ login_email: string }>(
    `SELECT login_email FROM nelyo_identity.user_account WHERE id=$1
      AND patient_self_service AND status = CASE WHEN $2='activate' THEN 'pending' ELSE 'active' END FOR UPDATE`,
    [input.accountId, input.purpose]
  );
  if (!account.rows[0]?.login_email) return false;
  const consumed = await client.query(
    `UPDATE nelyo_identity.account_email_challenge SET consumed_at=NOW()
       WHERE user_account_id=$1 AND purpose=$2 AND digest=$3 AND email=$4
         AND consumed_at IS NULL AND expires_at>NOW()`,
    [input.accountId, input.purpose, input.digest, account.rows[0].login_email]
  );
  if (consumed.rowCount !== 1) return false;
  await client.query(
    `INSERT INTO nelyo_identity.password_credential (user_account_id,password_hash,algorithm)
     VALUES ($1,$2,$3) ON CONFLICT (user_account_id)
     DO UPDATE SET password_hash=EXCLUDED.password_hash, algorithm=EXCLUDED.algorithm, updated_at=NOW()`,
    [input.accountId, input.passwordHash, input.algorithm]
  );
  if (input.purpose === "activate") {
    await client.query(
      `UPDATE nelyo_identity.user_account SET status='active', email_activated_at=NOW(), updated_at=NOW()
        WHERE id=$1 AND status='pending'`,
      [input.accountId]
    );
    await client.query(
      `UPDATE nelyo_identity.contact_point c SET verified=TRUE, updated_at=NOW()
       FROM nelyo_identity.user_account a
       WHERE a.id=$1 AND c.person_id=a.person_id AND c.kind='email' AND c.value=a.login_email`,
      [input.accountId]
    );
  }
  await client.query(
    `UPDATE nelyo_identity.session SET status='revoked', revoked_at=NOW(), updated_at=NOW()
      WHERE user_account_id=$1 AND status='active'`,
    [input.accountId]
  );
  return true;
}

export async function requiresPatientIdentityReview(
  client: ClientBase,
  accountId: string
): Promise<boolean> {
  const result = await client.query<{ restricted: boolean }>(
    `SELECT email_activated_at IS NOT NULL AND identity_verified_at IS NULL AS restricted
       FROM nelyo_identity.user_account WHERE id::text=$1`,
    [accountId]
  );
  return result.rows[0]?.restricted ?? false;
}

/** Serialize password-backed session issuance with credential replacement. */
export async function lockAccountForPasswordSession(
  client: ClientBase,
  accountId: string,
  hash: string
): Promise<boolean> {
  const account = await client.query(
    "SELECT id FROM nelyo_identity.user_account WHERE id=$1 AND status='active' FOR UPDATE",
    [accountId]
  );
  if (account.rowCount !== 1) return false;
  const credential = await client.query(
    "SELECT id FROM nelyo_identity.password_credential WHERE user_account_id=$1 AND password_hash=$2",
    [accountId, hash]
  );
  return credential.rowCount === 1;
}

/** Set only inside the public patient-registration transaction. */
export async function markPatientSelfService(client: ClientBase, accountId: string): Promise<void> {
  await client.query(
    "UPDATE nelyo_identity.user_account SET patient_self_service=TRUE WHERE id=$1 AND status='pending'",
    [accountId]
  );
}
