-- Local fixture operations, never clinical records or patient data.
CREATE TABLE nelyo_foundation.synthetic_operator_exception (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  kind TEXT NOT NULL CHECK (kind IN ('booking-handoff','notification-delivery','identity-review-routing')),
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','acknowledged','resolved')),
  version INT NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX synthetic_operator_exception_queue_idx ON nelyo_foundation.synthetic_operator_exception(tenant_id,state,updated_at);
CREATE TABLE nelyo_foundation.synthetic_operator_exception_history (
  exception_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_operator_exception(id),
  version INT NOT NULL CHECK (version>1),
  actor_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  action TEXT NOT NULL CHECK (action IN ('acknowledge','resolve')),
  reason TEXT NOT NULL CHECK (reason IN ('investigation-started','fixture-verified','escalated-to-owner')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(exception_id,version)
);
