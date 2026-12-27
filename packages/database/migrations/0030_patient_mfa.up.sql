-- Optional personal-account MFA. Do not share a tenant-scoped clinician factor.
-- Enrollment is pending until an authenticator code is proved using the
-- requesting session and the current password credential.
CREATE TABLE nelyo_identity.patient_totp (
  user_account_id UUID PRIMARY KEY REFERENCES nelyo_identity.user_account(id) ON DELETE CASCADE,
  secret_box TEXT NOT NULL,
  enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  last_accepted_step BIGINT NOT NULL CHECK (last_accepted_step >= 0),
  failures INT NOT NULL DEFAULT 0 CHECK (failures >= 0),
  window_started_at TIMESTAMPTZ
);

CREATE TABLE nelyo_identity.patient_totp_enrollment (
  user_account_id UUID PRIMARY KEY REFERENCES nelyo_identity.user_account(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES nelyo_identity.session(id) ON DELETE CASCADE,
  secret_box TEXT NOT NULL,
  password_binding TEXT NOT NULL CHECK (length(password_binding) = 64),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  failures INT NOT NULL DEFAULT 0 CHECK (failures >= 0)
);
