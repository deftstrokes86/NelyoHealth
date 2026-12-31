-- Reported fictional dispute evidence, not a chargeback or money movement.
CREATE TABLE nelyo_foundation.synthetic_finance_dispute(
  event_id UUID PRIMARY KEY,payment_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_finance_payment(payment_id) ON DELETE CASCADE,
  order_id UUID NOT NULL,amount_minor BIGINT NOT NULL CHECK(amount_minor BETWEEN 1 AND 1000000000000),
  reason TEXT NOT NULL CHECK(reason IN ('processor-dispute','suspected-duplicate')),
  state TEXT NOT NULL DEFAULT 'review-required' CHECK(state='review-required'),
  recorded_by UUID NOT NULL REFERENCES nelyo_identity.user_account(id),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX synthetic_finance_dispute_payment_idx ON nelyo_foundation.synthetic_finance_dispute(payment_id);
CREATE FUNCTION nelyo_foundation.reject_synthetic_finance_dispute_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'synthetic dispute evidence cannot be rewritten'; END; $$;
CREATE TRIGGER synthetic_finance_dispute_immutable BEFORE UPDATE ON nelyo_foundation.synthetic_finance_dispute
FOR EACH ROW EXECUTE FUNCTION nelyo_foundation.reject_synthetic_finance_dispute_update();
