-- Explicitly synthetic finance adapter; no card, bank, processor or payout credentials.
CREATE TABLE nelyo_foundation.synthetic_finance_payment (
  payment_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  order_id UUID NOT NULL REFERENCES nelyo_appointment.appointment(appointment_id),
  amount_minor BIGINT NOT NULL CHECK (amount_minor BETWEEN 1 AND 1000000000000),
  currency TEXT NOT NULL DEFAULT 'NGN' CHECK (currency='NGN'),
  state TEXT NOT NULL CHECK (state IN ('quoted','initiated','authorized','settled','failed')),
  authorized_at TIMESTAMPTZ,
  settled_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id,order_id),
  CHECK (state NOT IN ('authorized','settled') OR authorized_at IS NOT NULL),
  CHECK (state <> 'settled' OR settled_at IS NOT NULL)
);
CREATE INDEX synthetic_finance_payment_tenant_idx ON nelyo_foundation.synthetic_finance_payment(tenant_id,updated_at);
CREATE TABLE nelyo_foundation.synthetic_finance_refund (
  refund_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_finance_payment(payment_id),
  amount_minor BIGINT NOT NULL CHECK (amount_minor BETWEEN 1 AND 1000000000000),
  state TEXT NOT NULL CHECK (state IN ('requested','eligibility-review','approved','processing','completed','failed')),
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (state <> 'completed' OR completed_at IS NOT NULL)
);
CREATE INDEX synthetic_finance_refund_payment_idx ON nelyo_foundation.synthetic_finance_refund(payment_id);
CREATE TABLE nelyo_foundation.synthetic_finance_reconciliation (
  payment_id UUID PRIMARY KEY REFERENCES nelyo_foundation.synthetic_finance_payment(payment_id),
  revision INTEGER NOT NULL CHECK (revision>0),
  expected_minor BIGINT NOT NULL CHECK (expected_minor BETWEEN 0 AND 1000000000000),
  observed_minor BIGINT NOT NULL CHECK (observed_minor BETWEEN 0 AND 1000000000000),
  state TEXT NOT NULL CHECK (state IN ('matched','discrepancy')),
  actor_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((state='matched')=(expected_minor=observed_minor))
);
CREATE TABLE nelyo_foundation.synthetic_finance_payout_tracking (
  payment_id UUID PRIMARY KEY REFERENCES nelyo_foundation.synthetic_finance_payment(payment_id),
  clinician_ref UUID NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor BETWEEN 1 AND 1000000000000),
  state TEXT NOT NULL CHECK (state IN ('recorded-fixture','reviewed-fixture')),
  recorded_by UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  reviewed_by UUID REFERENCES nelyo_identity.user_account(id),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  CHECK ((state='reviewed-fixture')=(reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
-- Durable request/response replay. Payload is only a fingerprint of a validated
-- reference/status command; response contains no clinical narrative or real PII.
CREATE TABLE nelyo_foundation.synthetic_finance_command (
  tenant_id UUID NOT NULL REFERENCES nelyo_tenancy.organization(id),
  idempotency_key UUID NOT NULL,
  actor_account_id UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  fingerprint TEXT NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id,idempotency_key)
);
