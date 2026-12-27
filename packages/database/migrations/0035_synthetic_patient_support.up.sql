-- Synthetic-only patient support intake and consent to a limited support handoff.
-- No clinical records, identity evidence, authentication secrets or free text are stored here.
-- Patient identity review, credential/session/factor changes and clinical consent remain separate.
CREATE TABLE nelyo_foundation.synthetic_patient_support_case (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  review_tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  person_id UUID NOT NULL REFERENCES nelyo_identity.person(id),
  kind TEXT NOT NULL CHECK (kind IN ('account-help','identity-review-help','lost-authenticator')),
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','triaged','awaiting-patient','handoff-ready','closed','cancelled')),
  version INT NOT NULL DEFAULT 1 CHECK (version>0),
  identity_review_id UUID REFERENCES nelyo_identity.synthetic_id_review(review_id),
  acknowledged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (operator_tenant_id<>review_tenant_id),
  CHECK (identity_review_id IS NULL OR kind='lost-authenticator'),
  CHECK (state NOT IN ('handoff-ready','closed') OR acknowledged_at IS NOT NULL),
  CHECK (kind<>'lost-authenticator' OR state NOT IN ('awaiting-patient','handoff-ready','closed') OR identity_review_id IS NOT NULL)
);
CREATE UNIQUE INDEX synthetic_patient_support_one_active_kind_idx
  ON nelyo_foundation.synthetic_patient_support_case(operator_tenant_id,review_tenant_id,account_id,kind)
  WHERE state NOT IN ('closed','cancelled');
CREATE INDEX synthetic_patient_support_queue_idx
  ON nelyo_foundation.synthetic_patient_support_case(operator_tenant_id,review_tenant_id,state,updated_at);

CREATE TABLE nelyo_foundation.synthetic_patient_support_history (
  case_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_patient_support_case(id),
  version INT NOT NULL CHECK (version>0),
  actor_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  action TEXT NOT NULL CHECK (action IN ('request','triage','route','acknowledge','close','cancel')),
  from_state TEXT CHECK (from_state IN ('open','triaged','awaiting-patient','handoff-ready','closed','cancelled')),
  to_state TEXT NOT NULL CHECK (to_state IN ('open','triaged','awaiting-patient','handoff-ready','closed','cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(case_id,version),
  CHECK ((version=1 AND action='request' AND from_state IS NULL AND to_state='open') OR (version>1 AND action<>'request' AND from_state IS NOT NULL))
);
