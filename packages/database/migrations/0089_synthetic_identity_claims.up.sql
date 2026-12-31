-- Local fixture claim; a reference cannot independently verify two accounts.
CREATE TABLE nelyo_identity.synthetic_identity_claim (
 evidence_digest TEXT PRIMARY KEY CHECK(evidence_digest ~ '^[0-9a-f]{64}$'),
 account_id UUID NOT NULL UNIQUE REFERENCES nelyo_identity.user_account(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
