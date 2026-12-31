-- Local adult funding rehearsal: no clinical access, charges or payment settlement.
CREATE TABLE nelyo_foundation.synthetic_family_plan (
  plan_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  sponsor_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  kind TEXT NOT NULL CHECK(kind IN ('family','diaspora')),
  budget_minor BIGINT NOT NULL CHECK(budget_minor BETWEEN 1 AND 1000000000000),
  auto_approve_up_to_minor BIGINT NOT NULL CHECK(auto_approve_up_to_minor BETWEEN 0 AND budget_minor),
  period_days INTEGER NOT NULL CHECK(period_days IN (30,365)),
  currency TEXT NOT NULL DEFAULT 'NGN' CHECK(currency='NGN'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ,
  CHECK(expires_at > created_at)
);
CREATE INDEX synthetic_family_plan_scope_idx ON nelyo_foundation.synthetic_family_plan(tenant_id,sponsor_account_id);

CREATE TABLE nelyo_foundation.synthetic_family_member (
  member_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_family_plan(plan_id),
  beneficiary_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  status TEXT NOT NULL CHECK(status IN ('invited','accepted','declined','revoked')),
  invited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  funding_only_accepted_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  CHECK(status <> 'accepted' OR funding_only_accepted_at IS NOT NULL),
  CHECK((status IN ('declined','revoked'))=(ended_at IS NOT NULL)),
  UNIQUE(member_id,plan_id)
);
CREATE UNIQUE INDEX synthetic_family_member_current_idx ON nelyo_foundation.synthetic_family_member(plan_id,beneficiary_account_id) WHERE status IN ('invited','accepted');
CREATE INDEX synthetic_family_member_beneficiary_idx ON nelyo_foundation.synthetic_family_member(beneficiary_account_id,plan_id);

CREATE TABLE nelyo_foundation.synthetic_family_allocation (
  allocation_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_family_plan(plan_id),
  member_id UUID NOT NULL,
  payment_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_finance_payment(payment_id),
  amount_minor BIGINT NOT NULL CHECK(amount_minor BETWEEN 1 AND 1000000000000),
  status TEXT NOT NULL CHECK(status IN ('pending-review','approved-fixture','rejected','withdrawn')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY(member_id,plan_id) REFERENCES nelyo_foundation.synthetic_family_member(member_id,plan_id)
);
-- No duplicate reservations for one exact quote, including competing plans.
CREATE UNIQUE INDEX synthetic_family_allocation_live_quote_idx ON nelyo_foundation.synthetic_family_allocation(payment_id) WHERE status IN ('pending-review','approved-fixture');
CREATE INDEX synthetic_family_allocation_plan_idx ON nelyo_foundation.synthetic_family_allocation(plan_id,status);

CREATE TABLE nelyo_foundation.synthetic_family_command (
  tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  actor_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  idempotency_key UUID NOT NULL,
  fingerprint TEXT NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(tenant_id,actor_account_id,idempotency_key)
);
