DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM nelyo_foundation.synthetic_partner_stream) THEN RAISE EXCEPTION 'synthetic partner evidence must be preserved'; END IF;
END $$;
DROP TABLE nelyo_foundation.synthetic_partner_receipt;
DROP FUNCTION nelyo_foundation.reject_synthetic_partner_receipt_mutation();
DROP TABLE nelyo_foundation.synthetic_partner_stream;
