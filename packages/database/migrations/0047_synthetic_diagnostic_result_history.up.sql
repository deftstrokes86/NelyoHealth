-- Released values are immutable; a correction creates another independently
-- reviewed release, preserving the original release and its actor references.
CREATE TABLE nelyo_marketplace.synthetic_lab_result_release (
  release_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES nelyo_marketplace.synthetic_diagnostic_request(request_id),
  request_version INTEGER NOT NULL CHECK(request_version > 0),
  result_value TEXT NOT NULL CHECK(result_value ~ '^SYN-[A-Z0-9-]{1,60}$'),
  author_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  reviewer_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  released_by UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  released_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK(author_account_id<>reviewer_account_id),
  UNIQUE(request_id,request_version)
);
CREATE FUNCTION nelyo_marketplace.protect_synthetic_lab_release() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Released synthetic results are immutable'; END $$;
CREATE TRIGGER synthetic_lab_release_immutable BEFORE UPDATE OR DELETE ON nelyo_marketplace.synthetic_lab_result_release
FOR EACH ROW EXECUTE FUNCTION nelyo_marketplace.protect_synthetic_lab_release();
