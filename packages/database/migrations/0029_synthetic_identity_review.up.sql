CREATE TABLE nelyo_identity.synthetic_id_review (
  review_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  person_id UUID NOT NULL REFERENCES nelyo_identity.person(id),
  tenant_id UUID NOT NULL,
  reviewer_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  state TEXT NOT NULL CHECK (state IN ('submitted','needs-information','approved')),
  version INTEGER NOT NULL CHECK (version > 0),
  evidence_ref TEXT CHECK (evidence_ref ~ '^SYN-ID-[A-Z0-9]{8}$'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, account_id),
  CHECK (reviewer_id <> account_id),
  CHECK ((state = 'approved') = (evidence_ref IS NULL))
);
CREATE TABLE nelyo_identity.synthetic_id_review_history (
  review_id UUID NOT NULL REFERENCES nelyo_identity.synthetic_id_review(review_id),
  version INTEGER NOT NULL,
  actor_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  state TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (review_id, version)
);
