-- Single immutable journal pair per exact synthetic capture or completed refund.
-- Both sides are derived from the same positive integer NGN minor amount.
CREATE TABLE nelyo_foundation.synthetic_finance_journal (
  event_id UUID PRIMARY KEY,
  payment_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_finance_payment(payment_id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('capture','refund')),
  source_ref UUID NOT NULL,
  amount_minor BIGINT NOT NULL CHECK(amount_minor BETWEEN 1 AND 1000000000000),
  currency TEXT NOT NULL DEFAULT 'NGN' CHECK(currency='NGN'),
  posted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(kind, source_ref),
  CHECK(kind <> 'capture' OR source_ref=payment_id)
);
CREATE INDEX synthetic_finance_journal_payment_idx ON nelyo_foundation.synthetic_finance_journal(payment_id);
CREATE UNIQUE INDEX synthetic_finance_journal_capture_idx ON nelyo_foundation.synthetic_finance_journal(payment_id) WHERE kind='capture';
CREATE VIEW nelyo_foundation.synthetic_finance_ledger_entry AS
SELECT event_id,payment_id,kind,source_ref,currency,amount_minor,'debit'::text AS side,
       CASE kind WHEN 'capture' THEN 'payment-clearing' ELSE 'provider-payable' END AS account,posted_at
FROM nelyo_foundation.synthetic_finance_journal
UNION ALL
SELECT event_id,payment_id,kind,source_ref,currency,amount_minor,'credit'::text AS side,
       CASE kind WHEN 'capture' THEN 'provider-payable' ELSE 'payment-clearing' END AS account,posted_at
FROM nelyo_foundation.synthetic_finance_journal;
-- Preserve prior local fixture balances; no external money movement is inferred.
INSERT INTO nelyo_foundation.synthetic_finance_journal(event_id,payment_id,kind,source_ref,amount_minor,posted_at)
SELECT payment_id,payment_id,'capture',payment_id,amount_minor,settled_at
FROM nelyo_foundation.synthetic_finance_payment WHERE state='settled';
INSERT INTO nelyo_foundation.synthetic_finance_journal(event_id,payment_id,kind,source_ref,amount_minor,posted_at)
SELECT r.refund_id,r.payment_id,'refund',r.refund_id,r.amount_minor,r.completed_at
FROM nelyo_foundation.synthetic_finance_refund r JOIN nelyo_foundation.synthetic_finance_payment p USING(payment_id)
WHERE r.state='completed' AND p.state='settled';
CREATE FUNCTION nelyo_foundation.reject_synthetic_finance_journal_update() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN
  RAISE EXCEPTION 'Synthetic journal entries cannot be rewritten';
END; $$;
CREATE TRIGGER synthetic_finance_journal_no_update BEFORE UPDATE ON nelyo_foundation.synthetic_finance_journal
FOR EACH ROW EXECUTE FUNCTION nelyo_foundation.reject_synthetic_finance_journal_update();
-- Fixture callback inbox. Rejected exact event IDs cannot be corrected/replayed as success.
CREATE TABLE nelyo_foundation.synthetic_finance_capture_receipt (
  event_id UUID PRIMARY KEY,
  payment_id UUID NOT NULL REFERENCES nelyo_foundation.synthetic_finance_payment(payment_id) ON DELETE CASCADE,
  order_id UUID NOT NULL,
  amount_minor BIGINT NOT NULL CHECK(amount_minor BETWEEN 1 AND 1000000000000),
  currency TEXT NOT NULL CHECK(currency='NGN'),
  accepted BOOLEAN NOT NULL DEFAULT FALSE,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Reject a pair that is not bound to the exact source fact.
CREATE FUNCTION nelyo_foundation.validate_synthetic_finance_pair() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN
  IF NEW.kind='capture' THEN
    IF NOT EXISTS (SELECT 1 FROM nelyo_foundation.synthetic_finance_payment p
      WHERE p.payment_id=NEW.payment_id AND p.amount_minor=NEW.amount_minor
      AND p.currency=NEW.currency AND p.state IN ('authorized','settled')) THEN
      RAISE EXCEPTION 'Journal capture source does not match payment';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM nelyo_foundation.synthetic_finance_refund r
      JOIN nelyo_foundation.synthetic_finance_payment p USING(payment_id)
      WHERE r.refund_id=NEW.source_ref AND r.payment_id=NEW.payment_id
      AND r.amount_minor=NEW.amount_minor AND r.state IN ('processing','completed')
      AND p.state='settled' AND p.currency=NEW.currency) THEN
      RAISE EXCEPTION 'Journal refund source does not match original payment';
    END IF;
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER synthetic_finance_journal_validate_pair BEFORE INSERT ON nelyo_foundation.synthetic_finance_journal
FOR EACH ROW EXECUTE FUNCTION nelyo_foundation.validate_synthetic_finance_pair();
