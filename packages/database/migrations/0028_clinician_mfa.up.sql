CREATE TABLE nelyo_identity.clinician_totp (
  user_account_id UUID PRIMARY KEY REFERENCES nelyo_identity.user_account(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL,
  secret_box TEXT NOT NULL,
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  last_accepted_step BIGINT NOT NULL DEFAULT -1,
  failures INT NOT NULL DEFAULT 0 CHECK (failures >= 0),
  window_started_at TIMESTAMPTZ
);

CREATE TABLE nelyo_identity.clinician_mfa_challenge (
  digest TEXT PRIMARY KEY CHECK (length(digest)=64),
  user_account_id UUID NOT NULL REFERENCES nelyo_identity.clinician_totp(user_account_id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL,
  password_binding TEXT NOT NULL CHECK (length(password_binding)=64),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  failures INT NOT NULL DEFAULT 0 CHECK (failures >= 0),
  consumed_at TIMESTAMPTZ
);

CREATE INDEX clinician_mfa_challenge_account_idx
ON nelyo_identity.clinician_mfa_challenge(user_account_id, expires_at);
