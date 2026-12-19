import type { ClientBase } from "pg";

export interface MfaFactor {
  user_account_id: string;
  tenant_id: string;
  secret_box: string;
  last_accepted_step: string;
  recent_failures: number;
}
export interface MfaChallenge {
  user_account_id: string;
  tenant_id: string;
  password_binding: string;
  failures: number;
  factor_predates_challenge: boolean;
}

export async function loadClinicianFactor(
  client: ClientBase,
  accountId: string,
  tenantId: string,
  lock = false
) {
  const { rows } = await client.query<MfaFactor>(
    `SELECT user_account_id,tenant_id,secret_box,last_accepted_step,
    CASE WHEN window_started_at > NOW() - INTERVAL '15 minutes' THEN failures ELSE 0 END AS recent_failures
   FROM nelyo_identity.clinician_totp
   WHERE user_account_id=$1 AND tenant_id=$2 AND revoked_at IS NULL ${lock ? "FOR UPDATE" : ""}`,
    [accountId, tenantId]
  );
  return rows[0] ?? null;
}

export async function storeClinicianChallenge(
  client: ClientBase,
  input: { accountId: string; tenantId: string; digest: string; passwordBinding: string }
) {
  await client.query(
    `DELETE FROM nelyo_identity.clinician_mfa_challenge
  WHERE user_account_id=$1 AND (expires_at<=NOW() OR consumed_at IS NOT NULL)`,
    [input.accountId]
  );
  const result = await client.query(
    `INSERT INTO nelyo_identity.clinician_mfa_challenge
  (digest,user_account_id,tenant_id,password_binding,expires_at)
  SELECT $1,$2,$3,$4,NOW()+INTERVAL '5 minutes'
  WHERE (SELECT count(*) FROM nelyo_identity.clinician_mfa_challenge
    WHERE user_account_id=$2 AND expires_at>NOW() AND consumed_at IS NULL) < 3`,
    [input.digest, input.accountId, input.tenantId, input.passwordBinding]
  );
  return result.rowCount === 1;
}

export async function loadClinicianChallenge(
  client: ClientBase,
  digest: string,
  tenantId: string,
  lock = false
) {
  const { rows } = await client.query<MfaChallenge>(
    `SELECT c.user_account_id,c.tenant_id,c.password_binding,c.failures,
    f.enrolled_at<=c.issued_at AS factor_predates_challenge
   FROM nelyo_identity.clinician_mfa_challenge c
   JOIN nelyo_identity.clinician_totp f ON f.user_account_id=c.user_account_id AND f.tenant_id=c.tenant_id
   WHERE c.digest=$1 AND c.tenant_id=$2 AND c.expires_at>NOW() AND c.consumed_at IS NULL
   ${lock ? "FOR UPDATE OF c" : ""}`,
    [digest, tenantId]
  );
  return rows[0] ?? null;
}

export async function recordClinicianCodeFailure(
  client: ClientBase,
  input: { accountId: string; tenantId: string; digest: string }
) {
  await client.query(
    `UPDATE nelyo_identity.clinician_totp
    SET failures=CASE WHEN window_started_at>NOW()-INTERVAL '15 minutes' THEN failures+1 ELSE 1 END,
    window_started_at=CASE WHEN window_started_at>NOW()-INTERVAL '15 minutes' THEN window_started_at ELSE NOW() END
    WHERE user_account_id=$1 AND tenant_id=$2`,
    [input.accountId, input.tenantId]
  );
  await client.query(
    `UPDATE nelyo_identity.clinician_mfa_challenge SET failures=failures+1,
   consumed_at=CASE WHEN failures+1>=5 THEN NOW() ELSE NULL END
   WHERE digest=$1 AND user_account_id=$2 AND tenant_id=$3 AND consumed_at IS NULL`,
    [input.digest, input.accountId, input.tenantId]
  );
}

export async function consumeClinicianChallenge(
  client: ClientBase,
  input: { accountId: string; tenantId: string; digest: string; step: number }
) {
  const challenge = await client.query(
    `UPDATE nelyo_identity.clinician_mfa_challenge SET consumed_at=NOW()
   WHERE digest=$1 AND user_account_id=$2 AND tenant_id=$3 AND consumed_at IS NULL AND expires_at>NOW()`,
    [input.digest, input.accountId, input.tenantId]
  );
  if (challenge.rowCount !== 1) return false;
  const factor = await client.query(
    `UPDATE nelyo_identity.clinician_totp SET last_accepted_step=$3,failures=0,window_started_at=NULL
   WHERE user_account_id=$1 AND tenant_id=$2 AND revoked_at IS NULL AND last_accepted_step<$3`,
    [input.accountId, input.tenantId, input.step]
  );
  return factor.rowCount === 1;
}

export async function cancelClinicianChallenge(
  client: ClientBase,
  input: { accountId: string; tenantId: string; digest: string }
) {
  const result = await client.query(
    `UPDATE nelyo_identity.clinician_mfa_challenge SET consumed_at=NOW()
   WHERE digest=$1 AND user_account_id=$2 AND tenant_id=$3 AND consumed_at IS NULL`,
    [input.digest, input.accountId, input.tenantId]
  );
  return result.rowCount === 1;
}
