-- Local synthetic patient authenticator recovery; never stores raw recovery codes.
CREATE TABLE nelyo_identity.patient_recovery_code(
 user_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id) ON DELETE CASCADE,
 digest TEXT NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 used_at TIMESTAMPTZ,
 PRIMARY KEY(user_account_id,digest)
);
CREATE TABLE nelyo_identity.patient_recovery_session(
 session_id UUID PRIMARY KEY REFERENCES nelyo_identity.session(id) ON DELETE CASCADE,
 user_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id) ON DELETE CASCADE,
 expires_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE nelyo_identity.patient_totp_enrollment ADD COLUMN replacing BOOLEAN NOT NULL DEFAULT FALSE;
