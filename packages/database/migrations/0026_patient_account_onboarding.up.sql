ALTER TABLE nelyo_identity.user_account
  ADD COLUMN patient_self_service BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN email_activated_at TIMESTAMPTZ,
  ADD COLUMN identity_verified_at TIMESTAMPTZ;

CREATE TABLE nelyo_identity.account_email_challenge (
  user_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('activate', 'password-reset')),
  email TEXT NOT NULL,
  digest TEXT NOT NULL UNIQUE CHECK (length(digest) = 64),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  PRIMARY KEY (user_account_id, purpose)
);

-- Backfill only patient self-registrations written by the public registration command.
UPDATE nelyo_identity.user_account a
SET patient_self_service = TRUE
WHERE EXISTS (
  SELECT 1 FROM nelyo_foundation.audit_event e
  WHERE e.aggregate_id = a.id::text
    AND e.command_name = 'identity.registrations.create'
    AND e.actor_account_ref = 'public:registration' AND e.outcome = 'committed'
);
