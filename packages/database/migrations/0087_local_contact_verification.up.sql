-- Isolated secondary contact challenge, not account-login or identity review.
CREATE TABLE nelyo_identity.local_contact_verification (
 account_id UUID PRIMARY KEY REFERENCES nelyo_identity.user_account(id) ON DELETE CASCADE,
 email TEXT NOT NULL CHECK(char_length(email)<=254),
 digest TEXT NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
 issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 expires_at TIMESTAMPTZ NOT NULL,
 consumed_at TIMESTAMPTZ,
 CHECK(expires_at > issued_at)
);
